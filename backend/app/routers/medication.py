"""AI 用药提醒（A，D-108）：居民端接口，用居民会话令牌。第一次使用本人同意；拍药盒识别 → 对配伍 → 核对确认 → 建药和提醒计划
（A2-49～A2-51、A3-36、A3-39）；改提醒时间、停用；今天的安排和服药记录（A3-40）。
给同户成员或授权家属（D-109、D-208）看、加药时带 resident_id，不带是自己。规则见 docs/rules/medication.md。
"""

from datetime import date

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..agent import medication as interactions
from ..ai.client import new_http
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import medication as rules
from ..serial.medication import dose_out, medication_out, scan_out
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
    """能看、能帮着加药的人：自己、同户成员、我是授权家属的老人（kind：me / household / authorized），各自同意过没有。"""
    return [
        {"id": r.id, "name": r.name, "me": kind == "me", "kind": kind, "agreed": medication_service.consented(db, r)}
        for r, kind in medication_service.people(db, me)
    ]


@router.get("/viewers")
def viewers(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """谁能看这位居民的用药：同户成员和老人档案里的授权家属（kind：household / authorized）。"""
    patient = medication_service.patient_of(db, me, resident_id)
    return medication_service.viewers(db, patient)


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
    course: str = Field("long", description="吃多久：long 一直吃、box 吃完这盒、date 吃到某一天（rules.COURSES）")
    end_date: date | None = Field(None, description="吃到哪一天（北京日期），course 是 date 时填")


class ClashIn(BaseModel):
    resident_id: int | None = None
    name: str = Field(min_length=1, max_length=200)
    route: str = Field("", max_length=20)


@router.post("/clashes")
def clashes(body: ClashIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """确认前对配伍（A3-39）：新药和在吃的药可能冲突的，只提示先问医生或药师，不拦着加。"""
    patient = medication_service.patient_of(db, me, body.resident_id)
    found = medication_service.clashes_for(db, patient, body.name, body.route)
    return {
        "items": [{"pair": c.pair, "with_name": c.with_name, "risk": c.risk} for c in found],
        "advice": interactions.ADVICE,
        "reviewed": bool(interactions.knowledge().reviewed),
    }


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


@router.get("/today")
def today(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """今天的服药安排：按提醒时刻分组，每个药吃没吃。"""
    return medication_service.today(db, medication_service.patient_of(db, me, resident_id))


@router.get("/meds/{med_id}")
def medication_detail(med_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一种药的用法、提醒时间和最近 7 天的服药记录。"""
    med = medication_service.medication_of(db, me, med_id)
    out = medication_out(med, medication_service.plans_of(db, med))
    return {**out, "history": [dose_out(d) for d in medication_service.history(db, med)]}


class TimesIn(BaseModel):
    times: list[str] = Field(description="每天几点提醒（北京时间 HH:MM），个数和一天几次一样")


@router.put("/meds/{med_id}/times")
def set_times(med_id: int, body: TimesIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """改提醒时间。"""
    med = medication_service.set_times(db, me, med_id, body.times)
    return medication_out(med, medication_service.plans_of(db, med))


@router.post("/meds/{med_id}/stop")
def stop(med_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """停用：不再提醒，以前的记录还在。"""
    med = medication_service.stop(db, me, med_id)
    return medication_out(med, [])
