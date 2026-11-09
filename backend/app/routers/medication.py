"""AI 用药提醒（A，D-108）：居民端接口，用居民会话令牌。第一次使用本人同意；拍药盒识别 → 核对确认 → 建药和提醒计划
（A2-49～A2-51）。给同户成员加药时带 resident_id（D-109），不带是给自己。规则见 docs/rules/medication.md。
"""

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai.client import new_http
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import medication as rules
from ..serial.medication import medication_out, scan_out
from ..services import household
from ..services import medication as medication_service
from ..services.storage import start_upload

router = APIRouter(prefix="/api/medication", tags=["AI 用药提醒"])


@router.get("/consent")
def consent(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """第一次使用要本人同意的内容和是否已同意。"""
    return {
        "agreed": medication_service.consented(db, me),
        "version": rules.CONSENT_VERSION,
        "items": list(rules.CONSENT_ITEMS),
    }


@router.post("/consent")
def agree(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """本人同意。只认令牌里的本人，家属替不了。"""
    medication_service.agree(db, me)
    return {"agreed": True, "version": rules.CONSENT_VERSION}


@router.get("/people")
def people(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """能帮着加药的人：自己和同户成员，各自同意过没有。"""
    return [
        {"id": r.id, "name": r.name, "me": r.id == me.id, "agreed": medication_service.consented(db, r)}
        for r in household.members(db, me)
    ]


class UploadIn(BaseModel):
    resident_id: int | None = Field(None, description="给谁加药，不填是自己")
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张药盒照片（用法同 docs/storage.md「前端直传」）。吃药的人没同意过就拒绝。"""
    medication_service.patient_of(db, me, body.resident_id)
    uploader = medication_service.uploader_of(me)
    return start_upload(db, "medication", body.filename, body.content_type, body.size, uploader)


class ScanIn(BaseModel):
    resident_id: int | None = None
    file_ids: list[int] = Field(description="传完的照片，1～2 张：药盒正面、写着用法用量的那面")


@router.post("/scan")
def scan(body: ScanIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """识别药盒照片（十几秒）。返回识别结果给居民核对；照片识别完就删。识别结果不建药，确认后才建。"""
    patient = medication_service.patient_of(db, me, body.resident_id)
    with new_http() as http:
        row = medication_service.scan(http, db, me, patient, body.file_ids)
    return scan_out(row)


class MedicationIn(BaseModel):
    resident_id: int | None = None
    scan_id: int | None = Field(None, description="从哪次识别来的；手动填的不传")
    name: str = Field(max_length=200)
    spec: str = Field("", max_length=60)
    route: str = Field("", max_length=20)
    dose: float | None = None
    dose_unit: str = ""
    times_per_day: int | None = None
    timing: str = ""
    as_needed: bool = False
    note: str = Field("", max_length=200)
    times: list[str] | None = Field(None, description="每天几点提醒（北京时间 HH:MM），不传按一天几次排默认时间")


@router.post("/meds")
def add_medication(body: MedicationIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """居民核对确认后加药：建药和提醒计划（A2-51）。"""
    patient = medication_service.patient_of(db, me, body.resident_id)
    fields = body.model_dump(exclude={"resident_id", "scan_id"})
    med = medication_service.confirm(db, me, patient, medication_service.Confirmed(**fields), body.scan_id)
    return medication_out(med, medication_service.plans_of(db, med))


@router.get("/meds")
def list_medications(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """在吃的药和每天的提醒时间。"""
    patient = medication_service.patient_of(db, me, resident_id)
    return [medication_out(m, plans) for m, plans in medication_service.medications(db, patient)]
