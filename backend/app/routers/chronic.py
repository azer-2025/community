"""慢病管理（A，D-133）：居民端接口，用居民会话令牌。记血压、血糖、心率、体重（手动填、拍血压计屏幕识别），
异常分级并提醒本人和授权家属，趋势（7 天 / 30 天），家庭医生随访记录，绑定测量设备。规则见 docs/rules/chronic.md。
看家人的带 resident_id（同户成员、我是授权家属的老人），不带是自己。

内部接口 `internal`（/api/internal/chronic，只认服务令牌）：测量设备厂商推送读数。
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai.client import new_http
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import chronic as rules
from ..serial.chronic import DISCLAIMER, SCAN_LABEL, device_out, followup_out, point_out, reading_out
from ..services import chronic as svc
from ..services import scan_photos
from ..services.storage import start_upload
from ..timeutil import cn_today

router = APIRouter(prefix="/api/chronic", tags=["慢病管理"])
internal = APIRouter(prefix="/chronic", tags=["内部：慢病管理"])


def _utc(value: datetime | None) -> datetime | None:
    """带时区的转成库里存的不带时区 UTC；不带时区的按 UTC。"""
    if value is None or value.tzinfo is None:
        return value
    return value.astimezone(UTC).replace(tzinfo=None)


@router.get("/rules")
def chronic_rules():
    """页面上显示的分级标准、能填的范围、血糖什么时候测的。"""
    return {
        "kinds": {k: {"name": n, "unit": u} for k, (n, u) in rules.KINDS.items()},
        "ranges": {k: list(v) for k, v in rules.RANGES.items()},
        "contexts": rules.GLUCOSE_CONTEXTS,
        "levels": rules.LEVELS,
        "bp_high": [{"name": n, "level": lv, "systolic": s, "diastolic": d} for n, lv, s, d in rules.BP_HIGH],
        "bp_low": dict(zip(("name", "level", "systolic", "diastolic"), rules.BP_LOW, strict=True)),
        "glucose_low": [{"name": n, "level": lv, "below": b} for n, lv, b in rules.GLUCOSE_LOW],
        "glucose_high": {
            c: [{"name": n, "level": lv, "at": a} for n, lv, a in rows] for c, rows in rules.GLUCOSE_HIGH.items()
        },
        "device_kinds": rules.DEVICE_KINDS,
        "trend_days": list(rules.TREND_DAYS),
        "disclaimer": DISCLAIMER,
    }


@router.get("/people")
def people(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """能看、能帮着记的人：自己、同户成员、我是授权家属的老人（kind：me / household / authorized）。"""
    return [{"id": r.id, "name": r.name, "me": kind == "me", "kind": kind} for r, kind in svc.people(db, me)]


@router.get("/overview")
def overview(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """首页：每项最近一次、今天记了几次、最近 7 天的异常、下次随访。"""
    patient = svc.patient_of(db, me, resident_id)
    recent = svc.readings(db, patient, None, 7)
    nxt = svc.next_followup(db, patient)
    return {
        "person": {"id": patient.id, "name": patient.name, "me": patient.id == me.id},
        "today": cn_today().isoformat(),
        "latest": {k: reading_out(r) for k, r in svc.latest(db, patient).items()},
        "measured_today": svc.measured_today(db, patient),
        "alerts": [reading_out(r) for r in recent if r.level in rules.NOTIFY_LEVELS][:5],
        "next_followup": followup_out(nxt) if nxt else None,
        "devices": len(svc.devices(db, patient)),
        "disclaimer": DISCLAIMER,
    }


@router.get("/readings")
def list_readings(
    resident_id: int | None = Query(None),
    kind: str | None = Query(None),
    days: int = Query(30, ge=1, le=30),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """最近几天的记录，新的在前。"""
    patient = svc.patient_of(db, me, resident_id)
    return [reading_out(r) for r in svc.readings(db, patient, kind, days)]


class ReadingIn(BaseModel):
    resident_id: int | None = Field(None, description="给谁记，不填是自己")
    kind: str = Field(description="bp 血压、glucose 血糖、hr 心率、weight 体重（rules.KINDS）")
    value: float = Field(description="血压填高压（收缩压）；其他填数值")
    value2: float | None = Field(None, description="血压的低压（舒张压）")
    pulse: int | None = Field(None, description="血压计顺带测的脉搏，没有不填")
    context: str = Field("", description="血糖：fasting 空腹、after_meal 餐后 2 小时、random 随机")
    measured_at: datetime | None = Field(None, description="什么时候测的（带时区），不填是现在")
    source: str = Field("manual", description="manual 手动填、photo 拍屏幕识别后核对的")
    note: str = Field("", max_length=100)


@router.post("/readings", status_code=201)
def add_reading(body: ReadingIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """记一条：按规则分级，异常的提醒本人和授权家属。"""
    patient = svc.patient_of(db, me, body.resident_id)
    if body.source == "device":
        body.source = "manual"  # 设备上报只走内部接口
    r = svc.Reading(body.kind, body.value, body.value2, body.pulse, body.context)
    row = svc.add(db, patient, r, by=me, source=body.source, measured_at=_utc(body.measured_at), note=body.note)
    return reading_out(row)


@router.get("/readings/{reading_id}")
def reading_detail(reading_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return reading_out(svc.reading_of(db, me, reading_id))


@router.delete("/readings/{reading_id}", status_code=204)
def delete_reading(reading_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """删一条记错的：只有记的人能删。"""
    svc.remove(db, me, reading_id)


@router.get("/trend")
def trend(
    kind: str,
    days: int = 7,
    resident_id: int | None = Query(None),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """趋势图的点（旧的在前）和平均、最高、最低、异常几次。"""
    patient = svc.patient_of(db, me, resident_id)
    t = svc.trend(db, patient, kind, days)
    rows = t.pop("rows")
    return {**t, "points": [point_out(r) for r in rows]}


class UploadIn(BaseModel):
    resident_id: int | None = None
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张血压计 / 血糖仪屏幕照片（docs/storage.md「前端直传」）。"""
    svc.patient_of(db, me, body.resident_id)
    return start_upload(db, svc.SERVICE, body.filename, body.content_type, body.size, scan_photos.uploader_of(me.id))


class ScanIn(BaseModel):
    file_ids: list[int] = Field(description="传完的照片，1 张")


@router.post("/scan")
def scan(body: ScanIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """认屏幕上的读数，回给页面预填，居民核对后再点保存；照片认完就删。"""
    with new_http() as http:
        got = svc.scan(http, db, me, body.file_ids)
    return {**got.__dict__, "label": SCAN_LABEL, "hint": "请对照屏幕核对数字，改好再保存"}


@router.get("/followups")
def list_followups(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """家庭医生随访记录，新的在前。"""
    patient = svc.patient_of(db, me, resident_id)
    return [followup_out(f) for f in svc.followups(db, patient)]


@router.get("/followups/{followup_id}")
def followup_detail(followup_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return followup_out(svc.followup_of(db, me, followup_id), full=True)


@router.get("/devices")
def list_devices(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    patient = svc.patient_of(db, me, resident_id)
    return [device_out(d) for d in svc.devices(db, patient)]


class DeviceIn(BaseModel):
    resident_id: int | None = None
    kind: str = Field(description="bp 血压计、glucose 血糖仪")
    sn: str = Field(min_length=1, max_length=60, description="设备序列号")
    name: str = Field("", max_length=40)


@router.post("/devices", status_code=201)
def bind_device(body: DeviceIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """绑定测量设备：之后设备测的数由厂商推过来，自动记上。"""
    patient = svc.patient_of(db, me, body.resident_id)
    return device_out(svc.bind(db, me, patient, body.kind, body.sn, body.name))


@router.delete("/devices/{device_id}", status_code=204)
def unbind_device(device_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.unbind(db, me, device_id)


# ---- 内部接口：设备厂商推送 ----


class PushIn(BaseModel):
    sn: str = Field(min_length=1, max_length=60, description="设备序列号")
    kind: str = Field(description="bp 血压、glucose 血糖")
    systolic: float | None = None
    diastolic: float | None = None
    pulse: int | None = None
    glucose: float | None = None
    context: str = Field("random", description="血糖什么时候测的，设备不知道的填 random")
    measured_at: datetime | None = Field(None, description="设备记的测量时间（带时区）")


@internal.post("/readings", status_code=201)
def device_push(body: PushIn, db: Session = Depends(get_db)):
    """测量设备厂商推送一次读数（服务令牌）：按序列号找绑定的居民，分级、异常提醒，和居民自己记的一样。"""
    if body.kind == "bp":
        r = svc.Reading("bp", body.systolic or 0, body.diastolic, body.pulse)
    else:
        r = svc.Reading(body.kind, body.glucose or 0, context=body.context)
    row = svc.device_push(db, body.sn, r, _utc(body.measured_at))
    return {"id": row.id, "resident_id": row.resident_id, "level": row.level, "level_name": row.level_name}
