"""居民健康档案。"""

from datetime import date

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.health_archive import ResidentHealthArchive
from ..models.houses import Resident
from ..rules import health_archive as rules
from ..services import health_archive as svc
from ..timeutil import iso

router = APIRouter(prefix="/api/health-archive", tags=["健康档案"])


def archive_out(row: ResidentHealthArchive | None) -> dict:
    if row is None:
        return {"archive": None, "sexes": rules.SEXES, "blood_types": rules.BLOOD_TYPES}
    bmi = None
    if row.height_cm and row.weight_kg:
        bmi = round(row.weight_kg / ((row.height_cm / 100) ** 2), 1)
    return {
        "archive": {
            "birth_date": row.birth_date.isoformat() if row.birth_date else None,
            "sex": row.sex,
            "sex_name": rules.SEXES.get(row.sex, "未填写"),
            "height_cm": row.height_cm,
            "weight_kg": row.weight_kg,
            "bmi": bmi,
            "blood_type": row.blood_type,
            "blood_type_name": rules.BLOOD_TYPES[row.blood_type],
            "allergies": row.allergies,
            "conditions": row.conditions,
            "medications": row.medications,
            "emergency_contact": row.emergency_contact,
            "note": row.note,
            "updated_at": iso(row.updated_at),
        },
        "sexes": rules.SEXES,
        "blood_types": rules.BLOOD_TYPES,
    }


class ArchiveIn(BaseModel):
    birth_date: date | None = None
    sex: str = ""
    height_cm: float | None = Field(None, ge=0)
    weight_kg: float | None = Field(None, ge=0)
    blood_type: str = "unknown"
    allergies: str = Field("", max_length=rules.SHORT_MAX)
    conditions: str = Field("", max_length=rules.TEXT_MAX)
    medications: str = Field("", max_length=rules.TEXT_MAX)
    emergency_contact: str = Field("", max_length=80)
    note: str = Field("", max_length=2_000)


@router.get("")
def get_archive(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return archive_out(svc.archive_of(db, me))


@router.put("")
def save_archive(
    body: ArchiveIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    return archive_out(svc.save(db, me, **body.model_dump()))
