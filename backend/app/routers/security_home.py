"""AI 家庭安防（A3-61、A3-62，D-104、D-137）：居民端接口（/api/security，居民令牌）和设备事件内部接口。

居民端：设备列表与绑定解绑、布防撤防、事件时间线与详情（截图、标已处理 / 误报、看图说明）；演示环境（DEV_MODE=1）能「模拟一个事件」。
内部接口 `internal`（/api/internal/security_home，只认服务令牌）：厂商平台推事件——先传截图拿 file_id，再推统一事件。
只收事件和一张截图，不拉视频流（A3-62）。规则见 docs/rules/security_home.md。
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai import vision
from ..ai.client import new_http
from ..config import DASHSCOPE_API_KEY, DEV_MODE
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import security_home as rules
from ..serial.security_home import arm_out, device_out, event_out
from ..services import security_home as svc
from ..services.household import group_of
from ..timeutil import utcnow

router = APIRouter(prefix="/api/security", tags=["AI 家庭安防"])
internal = APIRouter(prefix="/security_home", tags=["内部：家庭安防"])


@router.get("/meta")
def meta(_: Resident = Depends(current_resident)):
    """设备类型、事件类型、级别、处理状态；simulate 为真时页面上显示「模拟一个事件」（只在演示环境）。"""
    return {
        "device_types": rules.DEVICE_TYPES,
        "event_types": {k: {"name": v[0], "device": v[1], "level": v[2]} for k, v in rules.EVENT_TYPES.items()},
        "levels": rules.LEVELS,
        "status": rules.EVENT_STATUS,
        "devices_max": rules.DEVICES_MAX,
        "snapshot_days": rules.SNAPSHOT_KEEP.days,
        "simulate": DEV_MODE,
    }


@router.get("/home")
def home(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """首页：布防状态、设备、待处理几条、最近几条事件。"""
    devices = svc.my_devices(db, me)
    recent = svc.my_events(db, me, limit=5)
    pending = svc.my_events(db, me, status="new", limit=100)
    return {
        "arm": arm_out(svc.arm_of(db, me.house_id, group_of(me))),
        "devices": [device_out(d) for d in devices],
        "pending": len(pending),
        "pending_danger": sum(e.level == "danger" for e in pending),
        "recent": [event_out(db, e) for e in recent],
        "simulate": DEV_MODE,
    }


@router.get("/devices")
def list_devices(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return [device_out(d) for d in svc.my_devices(db, me)]


class BindIn(BaseModel):
    no: str = Field(min_length=1, max_length=40, description="设备背面或包装盒上的编号")
    kind: str = Field(description="camera / gas / smoke / door")
    name: str = Field("", max_length=20, description="装在哪，如门口、厨房")


@router.post("/devices", status_code=201)
def bind(body: BindIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """绑定自家设备（A3-61）。"""
    return device_out(svc.bind(db, me, body.no, body.kind, body.name))


@router.delete("/devices/{device_id}", status_code=204)
def unbind(device_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.unbind(db, me, device_id)
    return Response(status_code=204)


class ArmIn(BaseModel):
    armed: bool


@router.post("/arm")
def arm(body: ArmIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """外出布防 / 在家撤防，全家一个开关。"""
    return arm_out(svc.set_armed(db, me, body.armed))


@router.get("/events")
def events(
    status: str = Query("", description="new / handled / false_alarm，不填全部"),
    before: int | None = Query(None, description="上一页最后一条的 id"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """事件时间线，新的在前，一页 30 条。"""
    rows = svc.my_events(db, me, status, before)
    return {"items": [event_out(db, e) for e in rows], "next": rows[-1].id if len(rows) == 30 else None}


@router.get("/events/{event_id}")
def event(event_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return event_out(db, svc.get_event(db, me, event_id))


class MarkIn(BaseModel):
    status: str = Field(description="handled 已处理 / false_alarm 误报")


@router.post("/events/{event_id}/mark")
def mark(event_id: int, body: MarkIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return event_out(db, svc.mark(db, me, event_id, body.status))


@router.post("/events/{event_id}/describe")
def describe(event_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """看图模型说一下截图里有什么（AI 看图说明，仅供参考）。没配看图模型时 503。"""
    if not (DASHSCOPE_API_KEY or vision.ictrek_available()):
        raise HTTPException(503, "看图服务还没开通")
    with new_http() as http:
        return event_out(db, svc.describe(http, db, me, event_id))


class SimulateIn(BaseModel):
    kind: str = Field(description="事件类型，取 meta.event_types 里这种设备能报的")


@router.post("/devices/{device_id}/simulate", status_code=201)
def simulate(device_id: int, body: SimulateIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """演示环境的模拟器：这台设备报一条事件，配一张示意截图，和真设备走同一条 ingest。正式环境 404。"""
    if not DEV_MODE:
        raise HTTPException(404, "模拟事件只在演示环境能用")
    device = svc.get_device(db, me, device_id)
    if body.kind not in rules.EVENT_TYPES or rules.EVENT_TYPES[body.kind][1] != device.kind:
        raise HTTPException(400, f"{rules.DEVICE_TYPES[device.kind]}不会报这种事件")
    now = utcnow()
    snap = svc.store_snapshot(db, svc.fake_frame(device, body.kind, now), device.no)
    detail = {"gas_leak": "甲烷浓度 18%LEL", "smoke": "烟雾浓度 0.12 dB/m"}.get(body.kind, "")
    e = svc.ingest(db, device_no=device.no, kind=body.kind, at=now, snapshot_id=snap.id, detail=detail, simulated=True)
    return event_out(db, e)


# ---- 内部接口：厂商平台推事件 ----


@internal.post("/snapshots", status_code=201)
async def snapshot(file: UploadFile, device_no: str = Form(max_length=40), db: Session = Depends(get_db)):
    """传一张事件截图，返回 file_id；推事件时带上。只收图片，不收视频流。"""
    data = await file.read(svc.SNAPSHOT_MAX_BYTES + 1)
    f = svc.store_snapshot(db, data, device_no)
    db.commit()
    return {"file_id": f.id}


class EventIn(BaseModel):
    device_no: str = Field(min_length=1, max_length=40)
    type: str = Field(description="事件类型：stranger / throw / gas_leak / smoke / door_open")
    level: str = Field("", description="info / warn / danger，不填按事件类型的默认级别")
    at: datetime | None = Field(None, description="设备上发生的时间，ISO 8601 带时区；不填用收到的时间")
    snapshot_file_id: int | None = None
    detail: str = Field("", max_length=200, description="说明，如燃气浓度")


@internal.post("/events", status_code=201)
def ingest(body: EventIn, db: Session = Depends(get_db)):
    """统一事件：写库、推本户、紧急的燃气烟感建特急工单。设备没绑定 404。"""
    at = body.at.astimezone(UTC).replace(tzinfo=None) if body.at and body.at.tzinfo else body.at
    e = svc.ingest(
        db,
        device_no=body.device_no,
        kind=body.type,
        level=body.level,
        at=at,
        snapshot_id=body.snapshot_file_id,
        detail=body.detail,
    )
    return {"id": e.id, "notified": e.notified, "ticket_id": e.ticket_id, "armed": e.armed}
