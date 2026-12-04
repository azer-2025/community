"""个人健康档案读写。"""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.health_archive import ResidentHealthArchive
from ..models.houses import Resident
from ..rules import health_archive as rules
from ..timeutil import cn_today, utcnow


def archive_of(db: Session, me: Resident) -> ResidentHealthArchive | None:
    return db.scalar(select(ResidentHealthArchive).where(ResidentHealthArchive.resident_id == me.id))


def save(
    db: Session,
    me: Resident,
    *,
    birth_date,
    sex: str,
    height_cm: float | None,
    weight_kg: float | None,
    blood_type: str,
    allergies: str,
    conditions: str,
    medications: str,
    emergency_contact: str,
    note: str,
) -> ResidentHealthArchive:
    if sex not in ("", *rules.SEXES):
        raise HTTPException(400, "性别选择不正确")
    if blood_type not in rules.BLOOD_TYPES:
        raise HTTPException(400, "血型选择不正确")
    if birth_date and (birth_date > cn_today() or birth_date.year < 1900):
        raise HTTPException(400, "请填写正确的出生日期")
    if height_cm is not None and not rules.HEIGHT_MIN <= height_cm <= rules.HEIGHT_MAX:
        raise HTTPException(400, f"身高需在 {rules.HEIGHT_MIN}～{rules.HEIGHT_MAX} 厘米之间")
    if weight_kg is not None and not rules.WEIGHT_MIN <= weight_kg <= rules.WEIGHT_MAX:
        raise HTTPException(400, f"体重需在 {rules.WEIGHT_MIN}～{rules.WEIGHT_MAX} 公斤之间")
    fields = {
        "birth_date": birth_date,
        "sex": sex,
        "height_cm": round(height_cm, 1) if height_cm is not None else None,
        "weight_kg": round(weight_kg, 1) if weight_kg is not None else None,
        "blood_type": blood_type,
        "allergies": allergies.strip()[: rules.SHORT_MAX],
        "conditions": conditions.strip()[: rules.TEXT_MAX],
        "medications": medications.strip()[: rules.TEXT_MAX],
        "emergency_contact": emergency_contact.strip()[:80],
        "note": note.strip()[:2_000],
        "updated_at": utcnow(),
    }
    row = archive_of(db, me)
    if row is None:
        row = ResidentHealthArchive(resident_id=me.id, **fields)
        db.add(row)
    else:
        for key, value in fields.items():
            setattr(row, key, value)
    db.commit()
    return row
