"""AI 用药提醒（A，D-108）：居民端接口，用居民会话令牌。第一次使用本人同意；拍药盒识别 → 对配伍 → 核对确认 → 建药和提醒计划
（A2-49～A2-51、A3-36、A3-39）；改提醒时间、停用；今天的安排和服药记录（A3-40）。
给同户成员或授权家属（D-109、D-208）看、加药时带 resident_id，不带是自己。规则见 docs/rules/medication.md。
到点提醒的状态、点「已经吃了」、电话里的称呼、续上药了（A4-36～A4-38、A5-37、A5-38）。
内部接口 `internal`（/api/internal/medication，只认服务令牌）：用药 MCP（mcp/hys_medication/，A4-39）和外呼服务商回调按键。
"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..agent import medication as interactions
from ..ai.client import new_http
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.medication import MedicationScan
from ..rules import medication as rules
from ..serial.medication import dose_out, medication_out, scan_out
from ..services import medication as medication_service
from ..services.storage import start_upload
from ..timeutil import cn_iso

router = APIRouter(prefix="/api/medication", tags=["AI 用药提醒"])
internal = APIRouter(prefix="/medication", tags=["内部：用药提醒"])


def med_out(db: Session, med) -> dict:
    return medication_out(med, medication_service.plans_of(db, med), medication_service.supply_out(med))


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
    return med_out(db, med)


@router.get("/meds")
def list_medications(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """在吃的药和每天的提醒时间。"""
    patient = medication_service.patient_of(db, me, resident_id)
    return [
        medication_out(m, plans, medication_service.supply_out(m))
        for m, plans in medication_service.medications(db, patient)
    ]


@router.get("/today")
def today(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """今天的服药安排：按提醒时刻分组，每个药吃没吃。"""
    return medication_service.today(db, medication_service.patient_of(db, me, resident_id))


@router.get("/month")
def month(
    year: int = Query(..., ge=2020, le=2100),
    month: int = Query(..., ge=1, le=12),
    resident_id: int | None = Query(None),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """按月汇总每日服药进度与关键节点（用于活页台历视图）。"""
    return medication_service.month_calendar(db, medication_service.patient_of(db, me, resident_id), year, month)


@router.get("/meds/{med_id}")
def medication_detail(med_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一种药的用法、提醒时间和最近 7 天的服药记录。"""
    med = medication_service.medication_of(db, me, med_id)
    return {**med_out(db, med), "history": [dose_out(d) for d in medication_service.history(db, med)]}


class TimesIn(BaseModel):
    times: list[str] = Field(description="每天几点提醒（北京时间 HH:MM），个数和一天几次一样")


@router.put("/meds/{med_id}/times")
def set_times(med_id: int, body: TimesIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """改提醒时间。"""
    med = medication_service.set_times(db, me, med_id, body.times)
    return med_out(db, med)


@router.post("/meds/{med_id}/stop")
def stop(med_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """停用：不再提醒，以前的记录还在。"""
    med = medication_service.stop(db, me, med_id)
    return medication_out(med, [])


@router.get("/scans/{scan_id}")
def scan_detail(scan_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一条待核对的识别结果或管家记下的药（D-121），确认页拿它预填。"""
    return scan_out(medication_service.scan_of(db, me, scan_id))


class TakeIn(BaseModel):
    resident_id: int | None = None
    at: str = Field(description="今天哪个提醒时间（北京时间 HH:MM）")


@router.post("/take")
def take(body: TakeIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """点「已经吃了」（A4-37）：今天这个时间的几样药一起记上；家人帮着点的记「家人帮着记」并告诉本人。"""
    patient = medication_service.patient_of(db, me, body.resident_id)
    marked = medication_service.take(db, me, patient, body.at)
    return {"marked": marked, "today": medication_service.today(db, patient)}


@router.get("/voice")
def voice(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """电话提醒（A5-37）：电话里怎么称呼、示例话术、语速。"""
    return medication_service.voice_out(db, medication_service.patient_of(db, me, resident_id))


class VoiceIn(BaseModel):
    resident_id: int | None = None
    gender: str = Field("", description="female 女、male 男、空 不说（rules.GENDERS）")
    custom: str = Field("", max_length=20, description="自己填的称呼，不填按年龄性别叫")


@router.put("/voice")
def set_voice(body: VoiceIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    patient = medication_service.patient_of(db, me, body.resident_id)
    medication_service.set_voice(db, me, patient, body.gender, body.custom)
    return medication_service.voice_out(db, patient)


class StockIn(BaseModel):
    boxes: int | None = Field(None, description="又买了几盒，加在现在估的余量上")
    left: float | None = Field(None, description="或者直接填现在还剩多少（单位同每次用量）")


@router.put("/meds/{med_id}/stock")
def restock(med_id: int, body: StockIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """续上药了（A5-38）：从今天重新算还能吃几天。"""
    return med_out(db, medication_service.restock(db, me, med_id, body.boxes, body.left))


# ---- 内部接口：用药 MCP（A4-39）、外呼回调（A4-37）----


def resident_of(db: Session, resident_id: int) -> Resident:
    """MCP 从网关注入的身份里取的居民；没有、没绑定的和不存在一样。"""
    me = db.get(Resident, resident_id)
    if me is None or not me.activated:
        raise HTTPException(404, "没有这位居民")
    return me


def people_of(db: Session, me: Resident) -> list[dict]:
    return [
        {"person_id": r.id, "name": r.name, "me": kind == "me", "agreed": medication_service.consented(db, r)}
        for r, kind in medication_service.people(db, me)
    ]


@internal.get("/meds")
def internal_meds(resident_id: int, person_id: int | None = None, db: Session = Depends(get_db)):
    """list_medications：在吃的药和每天几点吃。person_id 是家人（同户成员、我是授权家属的老人），不填是自己。"""
    me = resident_of(db, resident_id)
    patient = medication_service.patient_of(db, me, person_id)
    meds = [
        {
            "name": m.name,
            "dose": m.dose,
            "dose_unit": m.dose_unit,
            "times_per_day": m.times_per_day,
            "timing": rules.TIMINGS[m.timing],
            "as_needed": m.as_needed,
            "times": [p.at for p in plans],
            "end_date": m.end_date.isoformat() if m.end_date else None,
            "days_left": (medication_service.supply_out(m) or {}).get("days_left"),
        }
        for m, plans in medication_service.medications(db, patient)
    ]
    return {"person": patient.name, "medications": meds, "people": people_of(db, me)}


@internal.get("/today")
def internal_today(resident_id: int, person_id: int | None = None, db: Session = Depends(get_db)):
    """today_doses：今天每个时间吃没吃、提醒到哪一步，最近连着几次没吃。"""
    me = resident_of(db, resident_id)
    patient = medication_service.patient_of(db, me, person_id)
    t = medication_service.today(db, patient)
    return {
        "person": patient.name,
        "date": t["date"],
        "slots": [
            {
                "at": s["at"],
                "state": s["state"],
                "calls": s["calls"],
                "medications": [
                    f"{i['name']} {medication_service.dose_text(i['dose'], i['dose_unit'])}" for i in s["items"]
                ],
            }
            for s in t["slots"]
        ],
        "missed_streak": t["missed_streak"],
        "refills": t["refills"],
    }


class DraftIn(BaseModel):
    resident_id: int
    person_id: int | None = None
    name: str = Field(min_length=1, max_length=200)
    dose: float | None = None
    dose_unit: str = ""
    times_per_day: int | None = None
    timing: str = ""
    as_needed: bool = False
    note: str = Field("", max_length=200)


@internal.post("/drafts", status_code=201)
def internal_draft(body: DraftIn, db: Session = Depends(get_db)):
    """add_medication：管家听居民说的药记成草稿，回一张服务卡让本人到页面核对确认（D-108、D-121），这里不建药不建提醒。"""
    me = resident_of(db, body.resident_id)
    patient = medication_service.patient_of(db, me, body.person_id)
    fields = body.model_dump(exclude={"resident_id", "person_id"})
    row: MedicationScan = medication_service.draft(db, me, patient, medication_service.Draft(**fields))
    qs = f"&p={patient.id}" if patient.id != me.id else ""
    link = f"/s/medication/add?draft={row.id}{qs}"
    return {
        "draft_id": row.id,
        "person": patient.name,
        "confirmed": False,
        "card": {
            "type": "service",
            "service": "medication",
            "title": f"核对{'' if patient.id == me.id else patient.name + '的'}新药：{row.result['name']}",
            "desc": "管家只记了个草稿，请对照药盒核对用量和时间，点确认后才开始提醒",
            "button": "去核对",
            "link": link,
        },
    }


class KeyIn(BaseModel):
    key: str = Field(description="1 已经吃了、2 等一会儿再吃、none 没接")


@internal.post("/calls/{call_id}/key")
def call_key(call_id: int, body: KeyIn, db: Session = Depends(get_db)):
    """外呼服务商回调电话按键（A4-37）。"""
    call = medication_service.call_key(db, call_id, body.key)
    return {"id": call.id, "key": call.key, "answered_at": cn_iso(call.answered_at)}
