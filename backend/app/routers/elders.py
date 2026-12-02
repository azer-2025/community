from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.alerts import Alert
from ..models.elders import Elder, FamilyContact
from ..models.houses import House, Resident
from ..models.staff import Staff
from ..serial.alerts import alert_out
from ..serial.elders import elder_out
from ..timeutil import cn_today, utcnow

router = APIRouter(prefix="/api/elders", tags=["老人与家属"])


class ContactIn(BaseModel):
    name: str = Field(min_length=1)
    phone: str = Field(pattern=r"^1\d{10}$")
    relation: str


class ElderIn(BaseModel):
    house_id: int
    resident_id: int | None = None  # 老人自己在居民档案里是哪一位（D-208），不在台账里的不填
    name: str = Field(min_length=1, max_length=40)
    age: int = Field(ge=50, le=120)
    phone: str = ""
    lives_alone: bool = False
    health_note: str = ""
    device_id: str = ""
    checkin_time: str = Field(default="09:00", pattern=r"^\d{2}:\d{2}$")
    consent_signed: bool = False
    health_consent: bool = False
    contacts: list[ContactIn] = Field(min_length=1)


def _check_resident(db: Session, elder: Elder, body: ElderIn) -> None:
    """关联的居民要在这套房里，且没有被别的老人档案关联过。"""
    if body.resident_id is None:
        return
    r = db.get(Resident, body.resident_id)
    if not r or r.house_id != body.house_id:
        raise HTTPException(400, "选的居民不在这套房屋的居民档案里")
    other = db.scalar(select(Elder).where(Elder.resident_id == body.resident_id, Elder.id != elder.id))
    if other:
        raise HTTPException(400, f"{r.name} 已经关联了另一份老人档案（{other.name}）")


def _apply(elder: Elder, body: ElderIn) -> None:
    elder.resident_id = body.resident_id
    elder.house_id, elder.name, elder.age, elder.phone = body.house_id, body.name, body.age, body.phone
    elder.lives_alone, elder.device_id, elder.checkin_time = body.lives_alone, body.device_id, body.checkin_time
    if body.consent_signed and not elder.consent_at:
        elder.consent_at = utcnow()
    if not body.consent_signed:
        elder.consent_at = None
    elder.health_consent = body.health_consent
    # 没有单独同意就不保存健康信息
    elder.health_note = body.health_note if body.health_consent else ""
    elder.contacts = [
        FamilyContact(name=c.name, phone=c.phone, relation=c.relation, priority=i + 1)
        for i, c in enumerate(body.contacts)
    ]


@router.get("")
def list_elders(db: Session = Depends(get_db), _: Staff = Depends(require("manager", "duty"))):
    today = cn_today()
    items = []
    for e in db.scalars(select(Elder).order_by(Elder.id)).all():
        data = elder_out(e)
        data["checked_in_today"] = e.last_checkin == today
        items.append(data)
    return items


@router.get("/{elder_id}")
def get_elder(elder_id: int, db: Session = Depends(get_db), staff: Staff = Depends(require("manager", "duty"))):
    elder = db.get(Elder, elder_id)
    if not elder:
        raise HTTPException(404, "档案不存在")
    # 个人健康备注仅向有档案管理权限的账号展示。
    data = elder_out(elder, detail=staff.role != "duty")
    data["alerts"] = [
        alert_out(a, include_health_note=staff.role != "duty")
        for a in db.scalars(select(Alert).where(Alert.elder_id == elder_id).order_by(Alert.id.desc()).limit(20)).all()
    ]
    return data


@router.post("")
def add_elder(body: ElderIn, db: Session = Depends(get_db), _: Staff = Depends(require("manager"))):
    if not db.get(House, body.house_id):
        raise HTTPException(400, "房屋不存在")
    elder = Elder()
    _check_resident(db, elder, body)
    _apply(elder, body)
    db.add(elder)
    db.commit()
    return elder_out(elder, detail=True)


@router.put("/{elder_id}")
def update_elder(elder_id: int, body: ElderIn, db: Session = Depends(get_db), _: Staff = Depends(require("manager"))):
    elder = db.get(Elder, elder_id)
    if not elder:
        raise HTTPException(404, "档案不存在")
    _check_resident(db, elder, body)
    _apply(elder, body)
    db.commit()
    return elder_out(elder, detail=True)
