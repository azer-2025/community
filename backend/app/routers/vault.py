"""居民端急救卡。"""

import re
from typing import Annotated, Literal, Self
from unicodedata import normalize

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import vault as rules
from ..services import vault as svc
from .family_care import private_response

router = APIRouter(prefix="/api/vault", tags=["家庭私档"], dependencies=[Depends(private_response)])
MemberId = Annotated[int, Field(gt=0)]
Allergy = Annotated[str, Field(min_length=1, max_length=rules.ALLERGY_MAX)]
Condition = Annotated[str, Field(min_length=1, max_length=rules.CONDITION_MAX)]


class VaultInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)


class ConsentIn(VaultInput):
    member_id: MemberId | None = None
    agreed: bool
    version: int = Field(ge=1)


class EmergencyContact(VaultInput):
    name: str = Field(default="", max_length=rules.CONTACT_NAME_MAX)
    relation: str = Field(default="", max_length=rules.CONTACT_RELATION_MAX)
    phone: str = Field(default="", max_length=rules.CONTACT_PHONE_MAX, pattern=r"^(?:\+?[0-9][0-9 ()-]*[0-9])?$")


class CapsuleIn(VaultInput):
    member_id: MemberId | None = None
    blood_type: str = ""
    allergies: list[Allergy] = Field(default_factory=list, max_length=rules.LIST_MAX)
    no_known_allergy: bool = False
    conditions: list[Condition] = Field(default_factory=list, max_length=rules.LIST_MAX)
    implants: list[Condition] = Field(default_factory=list, max_length=rules.LIST_MAX)
    emergency_med_location: str = Field(default="", max_length=rules.MED_LOCATION_MAX)
    include_active_medications: bool = False
    allow_auto_break_glass: bool = False
    entry_guide: str = Field(default="", max_length=rules.ENTRY_GUIDE_MAX)
    emergency_contact: EmergencyContact = Field(default_factory=EmergencyContact)
    source: Literal["manual", "ocr_confirmed"] = "manual"

    @field_validator("blood_type")
    @classmethod
    def blood_type_known(cls, value: str) -> str:
        if value not in rules.BLOOD_TYPES:
            raise ValueError("请选择支持的血型")
        return value

    @field_validator("entry_guide")
    @classmethod
    def entry_guide_without_code(cls, value: str) -> str:
        if re.search(r"密码|(?<!\d)\d{6}(?!\d)", normalize("NFKC", value)):
            raise ValueError("请勿在入户指引里填写门锁密码")
        return value

    @model_validator(mode="after")
    def consistent_allergies(self) -> Self:
        if self.no_known_allergy and self.allergies:
            raise ValueError("已标记无已知过敏时，请清空过敏原清单")
        return self


@router.get("/capsule")
def get_capsule(
    member_id: Annotated[int | None, Query(gt=0)] = None,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    return svc.get_capsule(db, me, member_id)


@router.post("/capsule/consent")
def agree(body: ConsentIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    if not body.agreed:
        raise HTTPException(400, "请阅读并勾选健康信息单独同意书")
    view = svc.agree(db, me, body.member_id, body.version)
    db.commit()
    return view


@router.put("/capsule")
def save(body: CapsuleIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    view = svc.save(db, me, body.member_id, body.model_dump(exclude={"member_id"}))
    db.commit()
    return view


@router.delete("/capsule/consent", status_code=204)
def revoke(
    member_id: Annotated[int | None, Query(gt=0)] = None,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
) -> None:
    svc.revoke(db, me, member_id)
    db.commit()
