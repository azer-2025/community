"""设备与资产运营：设备台账、激活绑定、运维监控、资产方对接。查之前先跑 run_tick（核对、心跳、超时升级、设备上报模拟补到昨天）。"""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import device, growth, rules
from ..db import get_db
from ..deps import audit, module
from ..fulfil import FlowError, current_period
from ..models import (
    AssetProject,
    Community,
    Device,
    DeviceAlarm,
    DeviceBinding,
    ProfitBill,
    Resident,
    User,
)
from ..timeutil import cn_date, cn_day_start, iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/devices", tags=["devices"])
M = "devices"


def _names(db: Session) -> dict[int, str]:
    return {c.id: c.name for c in db.scalars(select(Community))}


def last_period() -> str:
    y, m = map(int, current_period().split("-"))
    return f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"


@router.get("/options")
def options(_: User = Depends(module(M)), db: Session = Depends(get_db)):
    return {
        "types": rules.DEVICE_TYPES,
        "owners": rules.ASSET_OWNERS,
        "device_status": rules.DEVICE_STATUS,
        "device_stages": rules.DEVICE_STAGES,
        "heartbeat_min": rules.DEVICE_HEARTBEAT_MIN,
        "batch_max": rules.DEVICE_BATCH_MAX,
        "warranty_soon_days": rules.WARRANTY_SOON_DAYS,
        "binding_status": rules.BINDING_STATUS,
        "binding_stages": rules.BINDING_STAGES,
        "binding_stage_names": rules.BINDING_STAGE_NAMES,
        "binding_check_min": rules.BINDING_CHECK_MIN,
        "relations": rules.BINDING_RELATIONS,
        "living": rules.LIVING,
        "elder_living": list(rules.ELDER_TERMINAL_LIVING),
        "elder_age": rules.ELDER_TERMINAL_AGE,
        "household_limit": rules.HOUSEHOLD_LIMIT,
        "visit_days": rules.BINDING_VISIT_DAYS,
        "visit_tries": rules.BINDING_VISIT_TRIES,
        "alarm_kinds": rules.ALARM_KINDS,
        "alarm_status": rules.ALARM_STATUS,
        "alarm_stages": rules.ALARM_STAGES,
        "alarm_levels": rules.ALARM_LEVELS,
        "alarm_sources": rules.ALARM_SOURCES,
        "alarm_limit": rules.ALARM_LIMIT,
        "alarm_false_kinds": list(rules.ALARM_FALSE_KINDS),
        "alarm_false_repeat": rules.ALARM_FALSE_REPEAT,
        "alarm_auto_close_h": rules.ALARM_AUTO_CLOSE_H,
        "alarm_close_kinds": rules.ALARM_CLOSE_KINDS,
        "handlers": rules.ALARM_HANDLERS,
        "asset_stages": rules.ASSET_STAGES,
        "asset_flow_status": rules.ASSET_FLOW_STATUS,
        "asset_api": rules.ASSET_API,
        "api_cases": rules.ASSET_API_CASES,
        "share_range": rules.ASSET_SHARE_RANGE,
        "fee_basis": rules.ASSET_FEE_BASIS,
        "bill_status": rules.BILL_STATUS,
        "communities": [{"id": c.id, "name": c.name} for c in db.scalars(select(Community).where(Community.active))],
        "today": cn_date(utcnow()).isoformat(),
    }


# ======================= 设备台账 =======================


def device_out(d: Device, names: dict[int, str], today, alarm: DeviceAlarm | None, b: DeviceBinding | None) -> dict:
    ty = rules.DEVICE_TYPES[d.type]
    return {
        "id": d.id,
        "sn": d.sn,
        "type": d.type,
        "type_name": ty["name"],
        "model": d.model,
        "owner": d.owner,
        "owner_name": device.owner_name(d.owner),
        "project_id": d.project_id,
        "project_no": d.project.no if d.project else None,
        "project_name": d.project.name if d.project else None,
        "community_id": d.community_id,
        "community": names.get(d.community_id) if d.community_id else None,
        "place": d.place,
        "household": d.household,
        "mount": ty["mount"],
        "status": d.status,
        "installer": d.installer,
        "stock_at": iso(d.stock_at),
        "out_at": iso(d.out_at),
        "installed_at": iso(d.installed_at),
        "activated_at": iso(d.activated_at),
        "used_at": iso(d.used_at),
        "scrapped_at": iso(d.scrapped_at),
        "warranty_to": d.warranty_to.isoformat(),
        "in_warranty": d.warranty_to >= today,
        "warranty_soon": d.status != "scrap" and d.warranty_to < today + timedelta(days=rules.WARRANTY_SOON_DAYS),
        "alarm": {"id": alarm.id, "no": alarm.no, "kind": alarm.kind, "status": alarm.status} if alarm else None,
        "binding": (
            {"id": b.id, "no": b.no, "status": b.status, "resident": b.resident.name, "house": b.house} if b else None
        ),
    }


def _open_alarm_map(db: Session) -> dict[int, DeviceAlarm]:
    out: dict[int, DeviceAlarm] = {}
    for a in db.scalars(
        select(DeviceAlarm).where(DeviceAlarm.status.in_(rules.ALARM_OPEN)).order_by(DeviceAlarm.at.desc())
    ):
        out.setdefault(a.device_id, a)
    return out


def _binding_map(db: Session) -> dict[int, DeviceBinding]:
    out: dict[int, DeviceBinding] = {}
    for b in db.scalars(
        select(DeviceBinding).where(DeviceBinding.status.in_(device.BINDING_OPEN)).order_by(DeviceBinding.id)
    ):
        out[b.device_id] = b
    return out


@router.get("/ledger")
def ledger(_: User = Depends(module(M)), db: Session = Depends(get_db)):
    run_tick(db)
    names, today = _names(db), cn_date(utcnow())
    alarms, binds = _open_alarm_map(db), _binding_map(db)
    rows = db.scalars(select(Device).order_by(Device.id.desc()))
    return [device_out(d, names, today, alarms.get(d.id), binds.get(d.id)) for d in rows]


def _device(db: Session, did: int) -> Device:
    d = db.get(Device, did)
    if not d:
        raise HTTPException(404, "没有这台设备")
    return d


@router.get("/ledger/{did}")
def ledger_detail(did: int, _: User = Depends(module(M)), db: Session = Depends(get_db)):
    run_tick(db)
    d = _device(db, did)
    now = utcnow()
    names = _names(db)
    b = device.current_binding(db, d)
    alarms = list(db.scalars(select(DeviceAlarm).where(DeviceAlarm.device_id == d.id).order_by(DeviceAlarm.at.desc())))
    opened = next((a for a in alarms if a.status in rules.ALARM_OPEN), None)
    projects = [
        {
            "id": p.id,
            "no": p.no,
            "name": p.name,
            "communities": [{"id": c, "name": names[c]} for c in p.communities],
            "left": p.planned - device.deployed(db, p),
        }
        for p in db.scalars(select(AssetProject).where(AssetProject.owner == d.owner, AssetProject.stage == "deploy"))
        if d.type in p.types
    ]
    return {
        **device_out(d, names, cn_date(now), opened, b),
        "events": events(db, "device", d.id),
        "alarms": [
            {"id": a.id, "no": a.no, "kind": a.kind, "status": a.status, "at": iso(a.at), "close_kind": a.close_kind}
            for a in alarms[:8]
        ],
        "false_hint": device.false_hint(db, d, now),
        "projects": projects,
    }


class StockIn(BaseModel):
    type: str
    owner: str
    count: int = 1
    sn: str = Field("", max_length=20)


@router.post("/ledger")
def stock_in(body: StockIn, user: User = Depends(module(M, write=True)), db: Session = Depends(get_db)):
    got = device.stock_in(db, body.type, body.owner, body.count, body.sn, user.name, utcnow())
    span = got[0].sn if len(got) == 1 else f"{got[0].sn}～{got[-1].sn}"
    audit(db, user, M, "设备入库", span, f"{device.type_name(body.type)} {len(got)} 台")
    db.commit()
    return {"ok": True, "ids": [d.id for d in got], "sns": span}


class DeviceAct(BaseModel):
    project_id: int | None = None
    community_id: int | None = None
    place: str = Field("", max_length=60)
    household: bool = False
    installer: str = Field("", max_length=40)
    note: str = Field("", max_length=200)


DEVICE_ACTS = {"ship": "出库", "install": "登记安装", "activate": "激活", "fault": "报修", "scrap": "报废"}


@router.post("/ledger/{did}/{act}")
def device_act(
    did: int, act: str, body: DeviceAct, user: User = Depends(module(M, write=True)), db: Session = Depends(get_db)
):
    if act not in DEVICE_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    d = _device(db, did)
    now, out = utcnow(), {"ok": True}
    if act == "ship":
        p = db.get(AssetProject, body.project_id) if body.project_id else None
        if not p:
            raise FlowError("选投到哪个资产方项目")
        device.ship(db, d, p, body.community_id or 0, user.name, now)
    elif act == "install":
        device.install(db, d, body.place, body.household, body.installer, user.name, now)
    elif act == "activate":
        device.activate(db, d, user.name, now)
    elif act == "fault":
        out["alarm_id"] = device.report_fault(db, d, body.note, user.name, now).id
    else:
        device.scrap(db, d, body.note, user.name, now)
    audit(db, user, M, DEVICE_ACTS[act], d.sn, body.note[:60])
    db.commit()
    return out


@router.get("/houses")
def houses(community_id: int, q: str = "", _: User = Depends(module(M)), db: Session = Depends(get_db)):
    """装入户设备时找房屋：这个小区已绑房的居民（按房屋 / 称呼搜，最多 12 户）"""
    stmt = select(Resident).where(Resident.community_id == community_id, Resident.bound_at.is_not(None))
    if q.strip():
        stmt = stmt.where(Resident.house.contains(q.strip()) | Resident.name.contains(q.strip()))
    today = cn_date(utcnow())
    return [
        {"house": r.house, "name": r.name, "age": growth.age(r, today), "hub": r.hub_id is not None}
        for r in db.scalars(stmt.order_by(Resident.house).limit(12))
    ]


@router.get("/lookup")
def lookup(community_id: int, q: str = "", _: User = Depends(module("users")), db: Session = Depends(get_db)):
    """客服把设备投诉转运维监控时找设备：这个小区在网的设备（按 SN / 位置搜，最多 12 台）"""
    stmt = select(Device).where(Device.community_id == community_id, Device.status.in_(rules.DEVICE_IN_SERVICE))
    if q.strip():
        stmt = stmt.where(Device.sn.contains(q.strip().upper()) | Device.place.contains(q.strip()))
    return [
        {"id": d.id, "sn": d.sn, "type_name": device.type_name(d.type), "place": d.place, "status": d.status}
        for d in db.scalars(stmt.order_by(Device.place, Device.id).limit(12))
    ]


# ======================= 激活绑定 =======================


def binding_out(b: DeviceBinding, names: dict[int, str], now) -> dict:
    d, r = b.device, b.resident
    return {
        "id": b.id,
        "no": b.no,
        "device_id": d.id,
        "sn": d.sn,
        "type": d.type,
        "type_name": device.type_name(d.type),
        "device_status": d.status,
        "place": d.place,
        "community": names.get(d.community_id, ""),
        "resident_id": r.id,
        "resident": r.name,
        "phone": r.phone,
        "age": growth.age(r, cn_date(now)),
        "from_hub": r.hub_id is not None,
        "house": b.house,
        "relation": b.relation,
        "applicant": b.applicant,
        "living": b.living,
        "contact": b.contact,
        "status": b.status,
        "reasons": b.reasons,
        "check_note": b.check_note,
        "reviewer": b.reviewer,
        "review_note": b.review_note,
        "created_at": iso(b.created_at),
        "check_due": iso(b.created_at + timedelta(minutes=rules.BINDING_CHECK_MIN)),
        "checked_at": iso(b.checked_at),
        "activated_at": iso(b.activated_at),
        "visit_due": iso(b.visit_due),
        "visit_late": device.visit_late(b, now),
        "visit_tries": b.visit_tries,
        "visited_at": iso(b.visited_at),
        "visit_note": b.visit_note,
        "ended_at": iso(b.ended_at),
        "end_reason": b.end_reason,
    }


@router.get("/bindings")
def bindings(_: User = Depends(module(M)), db: Session = Depends(get_db)):
    run_tick(db)
    names, now = _names(db), utcnow()
    rows = db.scalars(select(DeviceBinding).order_by(DeviceBinding.created_at.desc()))
    return [binding_out(b, names, now) for b in rows]


def _binding(db: Session, bid: int) -> DeviceBinding:
    b = db.get(DeviceBinding, bid)
    if not b:
        raise HTTPException(404, "没有这条绑定申请")
    return b


@router.get("/bindings/{bid}")
def binding_detail(bid: int, _: User = Depends(module(M)), db: Session = Depends(get_db)):
    run_tick(db)
    b = _binding(db, bid)
    return {**binding_out(b, _names(db), utcnow()), "events": events(db, "binding", b.id)}


@router.get("/bindable")
def bindable(_: User = Depends(module(M)), db: Session = Depends(get_db)):
    """能模拟扫码的设备：入户、已安装、没有在办的绑定申请"""
    names = _names(db)
    busy = set(_binding_map(db))
    rows = db.scalars(select(Device).where(Device.status == "install", Device.household).order_by(Device.id))
    return [
        {
            "id": d.id,
            "sn": d.sn,
            "type": d.type,
            "type_name": device.type_name(d.type),
            "community": names.get(d.community_id, ""),
            "place": d.place,
        }
        for d in rows
        if d.id not in busy
    ]


class SimApply(BaseModel):
    device_id: int
    relation: str
    living: str = ""
    contact: str = Field("", max_length=20)


@router.post("/bindings/simulate")
def sim_apply(body: SimApply, user: User = Depends(module(M, write=True)), db: Session = Depends(get_db)):
    """（模拟居民）扫设备上的码申请绑定：申请人是装机那户的模拟居民（居民端真实居民要本人在居民端扫码）"""
    d = _device(db, body.device_id)
    rows = list(
        db.scalars(
            select(Resident)
            .where(Resident.community_id == d.community_id, Resident.house == d.place)
            .order_by(Resident.bound_at.is_(None), Resident.id)
        )
    )
    sim = [r for r in rows if r.hub_id is None]
    if not sim:
        raise FlowError(
            "这户是居民端真实居民，要本人在居民端扫码，不能模拟"
            if rows
            else "这户还没有居民账户，居民注册绑房后才能扫码"
        )
    r = sim[0]
    who = {"self": r.name, "tenant": r.name, "child": f"子女 {r.name[0]}先生", "grid": "网格员", "kin": "亲属"}
    b = device.apply_binding(
        db,
        d,
        r,
        body.relation,
        who.get(body.relation, ""),
        utcnow(),
        living=body.living,
        contact=body.contact,
    )
    audit(db, user, M, "模拟居民扫码申请绑定", b.no, f"{d.sn} → {r.name}")
    db.commit()
    return {"ok": True, "id": b.id}


class BindingAct(BaseModel):
    note: str = Field("", max_length=200)
    reached: bool = True
    recycle: bool = False


BINDING_ACTS = {"approve": "审核通过", "reject": "审核驳回", "visit": "回访", "unbind": "解绑"}


@router.post("/bindings/{bid}/{act}")
def binding_act(
    bid: int, act: str, body: BindingAct, user: User = Depends(module(M, write=True)), db: Session = Depends(get_db)
):
    if act not in BINDING_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    b = _binding(db, bid)
    now = utcnow()
    if act == "approve":
        device.approve(db, b, body.note, user.name, now)
    elif act == "reject":
        device.reject(db, b, body.note, user.name, now)
    elif act == "visit":
        device.visit(db, b, body.reached, body.note, user.name, now)
    else:
        device.unbind(db, b, body.note, body.recycle, user.name, now)
    audit(db, user, M, BINDING_ACTS[act], b.no, body.note[:60])
    db.commit()
    return {"ok": True, "status": b.status}


# ======================= 运维监控 =======================


def alarm_out(a: DeviceAlarm, names: dict[int, str], now) -> dict:
    d = a.device
    return {
        "id": a.id,
        "no": a.no,
        "device_id": d.id,
        "sn": d.sn,
        "type": d.type,
        "type_name": device.type_name(d.type),
        "community": names.get(d.community_id, ""),
        "place": d.place,
        "kind": a.kind,
        "level": a.level,
        "source": a.source,
        "detail": a.detail,
        "repeats": a.repeats,
        "status": a.status,
        "at": iso(a.at),
        "ack_due": iso(a.ack_due),
        "acked_at": iso(a.acked_at),
        "handler": a.handler,
        "provider": a.provider.short if a.provider else None,
        "work_no": a.work_no,
        "dispatched_at": iso(a.dispatched_at),
        "arrive_due": iso(a.arrive_due),
        "arrived_at": iso(a.arrived_at),
        "recover_due": iso(a.recover_due),
        "recovered_at": iso(a.recovered_at),
        "recover_note": a.recover_note,
        "closed_at": iso(a.closed_at),
        "close_kind": a.close_kind,
        "close_note": a.close_note,
        "escalated": a.escalated,
        "escalate_reason": a.escalate_reason,
        "ticket_id": a.ticket_id,
        "ticket_no": a.ticket.no if a.ticket else None,
        **device.alarm_flags(a, now),
    }


@router.get("/alarms")
def alarms(_: User = Depends(module(M)), db: Session = Depends(get_db)):
    """近 60 天的告警和所有没关的"""
    run_tick(db)
    names, now = _names(db), utcnow()
    since = now - timedelta(days=60)
    rows = db.scalars(
        select(DeviceAlarm)
        .where((DeviceAlarm.at >= since) | DeviceAlarm.status.in_(rules.ALARM_OPEN))
        .order_by(DeviceAlarm.at.desc())
    )
    return [alarm_out(a, names, now) for a in rows]


@router.get("/monitor")
def monitor(_: User = Depends(module(M)), db: Session = Depends(get_db)):
    """在线率、近 7 天每天离线台数、今日告警、未关闭、平均恢复时长、告警类型，全部按库里的设备和告警现算"""
    run_tick(db)
    now = utcnow()
    today = cn_date(now)
    week = cn_day_start(today - timedelta(days=6))
    recent = list(db.scalars(select(DeviceAlarm).where(DeviceAlarm.at >= week)))
    opened = list(db.scalars(select(DeviceAlarm).where(DeviceAlarm.status.in_(rules.ALARM_OPEN))))
    fixed = list(
        db.scalars(select(DeviceAlarm).where(DeviceAlarm.recovered_at >= week, DeviceAlarm.recovered_at.is_not(None)))
    )
    hours = [(a.recovered_at - a.at).total_seconds() / 3600 for a in fixed]
    kinds = {k: sum(a.kind == k and a.close_kind != "false" for a in recent) for k in rules.ALARM_KINDS}
    return {
        "online": device.online_now(db),
        "daily": device.daily_offline(db, 7, now),
        "today": sum(a.at >= cn_day_start(today) for a in recent),
        "open": len(opened),
        "open_urgent": sum(a.level == "urgent" for a in opened),
        "escalated": sum(a.escalated for a in opened),
        "avg_recover_h": round(sum(hours) / len(hours), 1) if hours else None,
        "recovered": len(hours),
        "kinds": kinds,
        "false": sum(a.close_kind == "false" for a in recent),
    }


def _alarm(db: Session, aid: int) -> DeviceAlarm:
    a = db.get(DeviceAlarm, aid)
    if not a:
        raise HTTPException(404, "没有这条告警")
    return a


@router.get("/alarms/{aid}")
def alarm_detail(aid: int, _: User = Depends(module(M)), db: Session = Depends(get_db)):
    run_tick(db)
    a = _alarm(db, aid)
    now = utcnow()
    d = a.device
    return {
        **alarm_out(a, _names(db), now),
        "events": events(db, "alarm", a.id),
        "fixers": device.fixers(db, d, now) if a.status == "ack" else [],
        "warranty_to": d.warranty_to.isoformat(),
        "in_warranty": d.warranty_to >= cn_date(now),
        "owner_name": device.owner_name(d.owner),
        "device_status": d.status,
        "false_hint": device.false_hint(db, d, now),
    }


class SimAlarm(BaseModel):
    sn: str = Field(max_length=20)
    kind: str


@router.post("/alarms/simulate")
def sim_alarm(body: SimAlarm, user: User = Depends(module(M, write=True)), db: Session = Depends(get_db)):
    """（模拟设备）按 SN 上报一条告警"""
    run_tick(db)
    d = db.scalar(select(Device).where(Device.sn == body.sn.strip().upper()))
    if not d:
        raise FlowError(f"台账里没有 SN {body.sn.strip()}")
    a = device.open_alarm(db, d, body.kind, utcnow())
    audit(db, user, M, "模拟设备上报告警", a.no, rules.ALARM_KINDS[a.kind])
    db.commit()
    return {"ok": True, "id": a.id}


class AlarmAct(BaseModel):
    note: str = Field("", max_length=200)
    handler: str = ""
    provider_id: int | None = None


ALARM_ACTS = {
    "ack": "确认告警",
    "false": "判为误报",
    "remote": "远程处理",
    "dispatch": "派运维单",
    "arrive": "模拟师傅到场",
    "repaired": "模拟修好恢复",
    "close": "关闭告警",
}


@router.post("/alarms/{aid}/{act}")
def alarm_act(
    aid: int, act: str, body: AlarmAct, user: User = Depends(module(M, write=True)), db: Session = Depends(get_db)
):
    if act not in ALARM_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    a = _alarm(db, aid)
    now, who = utcnow(), user.name
    if act == "ack":
        device.ack(db, a, who, now)
    elif act == "false":
        device.false_alarm(db, a, body.note, who, now)
    elif act == "remote":
        device.remote_fix(db, a, body.note, who, now)
    elif act == "dispatch":
        device.dispatch(db, a, body.handler, body.provider_id, who, now)
    elif act == "arrive":
        device.arrive(db, a, now)
    elif act == "repaired":
        device.repaired(db, a, body.note, now)
    else:
        device.close(db, a, body.note, who, now, user.role in rules.ALARM_ESCALATE_ROLES)
    audit(db, user, M, ALARM_ACTS[act], a.no, body.note[:60])
    db.commit()
    return {"ok": True, "status": a.status}


# ======================= 资产方对接 =======================


def _asset_bills(db: Session) -> dict[str, list[ProfitBill]]:
    """各资产方的分润单，新的在前"""
    out: dict[str, list[ProfitBill]] = {}
    for b in db.scalars(select(ProfitBill).where(ProfitBill.kind == "asset").order_by(ProfitBill.period.desc())):
        code = device.owner_of(b.party)
        if code:
            out.setdefault(code, []).append(b)
    return out


def project_out(db: Session, p: AssetProject, names: dict[int, str], bills: list[ProfitBill]) -> dict:
    devs = list(db.scalars(select(Device).where(Device.project_id == p.id, Device.status != "scrap")))
    live = [d for d in devs if d.status in rules.DEVICE_IN_SERVICE]
    down = sum(d.status == "fault" for d in live)
    # 每期分润单里这个项目的行（各收入来源各一行，ref = 项目编号）
    mine = [(b, [ln for ln in b.lines if ln.ref == p.no]) for b in bills]
    mine = [(b, lns) for b, lns in mine if lns]
    last = mine[0] if mine else None
    flow = p.stage
    if p.stage == "deploy" and last:
        flow = "settle" if last[0].status in ("settling", "paid") else "reconcile"
    return {
        "id": p.id,
        "no": p.no,
        "owner": p.owner,
        "owner_name": device.owner_name(p.owner),
        "owner_kind": rules.ASSET_OWNERS[p.owner]["kind"],
        "name": p.name,
        "types": p.types,
        "type_names": [device.type_name(t) for t in p.types],
        "communities": p.communities,
        "community_names": [names[c] for c in p.communities],
        "planned": p.planned,
        "deployed": len(devs),
        "in_service": len(live),
        "down": down,
        "online": round((len(live) - down) / len(live), 4) if live else None,
        "share": p.share,
        "cycle": p.cycle,
        "term_from": p.term_from.isoformat(),
        "term_to": p.term_to.isoformat(),
        "stage": p.stage,
        "flow": flow,
        "cases": p.cases,
        "api": p.api,
        "api_since": iso(p.api_since),
        "urged_at": iso(p.urged_at),
        "signed_at": iso(p.signed_at),
        "live_at": iso(p.live_at),
        "last": (
            {
                "bill_id": last[0].id,
                "bill_no": last[0].no,
                "period": last[0].period,
                "status": last[0].status,
                "amount": round(sum(ln.amount for ln in last[1]), 2),
            }
            if last
            else None
        ),
        "statements": [
            {
                "period": b.period,
                "bill_id": b.id,
                "bill_no": b.no,
                "status": b.status,
                "amount": round(sum(ln.amount for ln in lns), 2),
                "lines": [
                    {
                        "kind": ln.kind,
                        "name": rules.LINE_KINDS.get(ln.kind, ln.kind),
                        "amount": ln.amount,
                        "note": ln.note,
                    }
                    for ln in lns
                ],
            }
            for b, lns in mine[:3]
        ],
    }


@router.get("/projects")
def projects(_: User = Depends(module(M)), db: Session = Depends(get_db)):
    run_tick(db)
    names, bills = _names(db), _asset_bills(db)
    rows = [
        project_out(db, p, names, bills.get(p.owner, []))
        for p in db.scalars(select(AssetProject).order_by(AssetProject.id))
    ]
    owners = []
    for code, o in rules.ASSET_OWNERS.items():
        mine = [r for r in rows if r["owner"] == code]
        bs = bills.get(code, [])
        live = sum(r["in_service"] for r in mine)
        owners.append(
            {
                "code": code,
                "name": o["name"],
                "kind": o["kind"],
                "projects": len(mine),
                "deployed": sum(r["deployed"] for r in mine),
                "online": round(sum(r["in_service"] - r["down"] for r in mine) / live, 4) if live else None,
                "api": next((a for a in ("down", "slow", "ok") if any(r["api"] == a for r in mine)), "none"),
                "last": (
                    {"bill_id": bs[0].id, "period": bs[0].period, "amount": bs[0].amount, "status": bs[0].status}
                    if bs
                    else None
                ),
            }
        )
    return {"rows": rows, "owners": owners, "last_period": last_period()}


def _project(db: Session, pid: int) -> AssetProject:
    p = db.get(AssetProject, pid)
    if not p:
        raise HTTPException(404, "没有这个项目")
    return p


@router.get("/projects/{pid}")
def project_detail(pid: int, _: User = Depends(module(M)), db: Session = Depends(get_db)):
    run_tick(db)
    p = _project(db, pid)
    gap = device.api_gap(db, p.owner, last_period())
    return {
        **project_out(db, p, _names(db), _asset_bills(db).get(p.owner, [])),
        "events": events(db, "asset", p.id),
        "gap_blocks": any(x.id == p.id for x in gap),
        "pushes": _pushes(db, p),
    }


def _pushes(db: Session, p: AssetProject) -> list[dict]:
    """接口推送情况（投放后）：三类接口各推了什么，按库里的设备、告警现算；中断的从中断起没有数据"""
    if p.stage != "deploy":
        return []
    now = utcnow()
    today = cn_date(now)
    ids = list(db.scalars(select(Device.id).where(Device.project_id == p.id)))
    states = device.states_by_device(db, ids, cn_day_start(today))
    used = sum(device.status_at(ss, cn_day_start(today)) == "use" for ss in states.values())
    week = db.scalar(
        select(func.count(DeviceAlarm.id)).where(
            DeviceAlarm.device_id.in_(ids), DeviceAlarm.at >= cn_day_start(today - timedelta(days=6))
        )
    )
    live = sum(d.status in rules.DEVICE_IN_SERVICE for d in db.scalars(select(Device).where(Device.id.in_(ids))))
    what = {
        rules.ASSET_API_CASES[0]: f"在网 {live} 台设备的在线、电量、故障状态",
        rules.ASSET_API_CASES[1]: f"近 7 天 {week} 条告警",
        rules.ASSET_API_CASES[2]: f"昨天日终在用 {used} 台（按台·天计服务费）",
    }
    return [{"case": c, "api": p.api, "since": iso(p.api_since), "note": what[c]} for c in rules.ASSET_API_CASES]


class ProjectIn(BaseModel):
    owner: str
    name: str = Field(max_length=60)
    types: list[str]
    communities: list[int]
    planned: int
    share: float
    years: int = 3


@router.post("/projects")
def create_project(body: ProjectIn, user: User = Depends(module(M, write=True)), db: Session = Depends(get_db)):
    p = device.create_project(
        db,
        owner=body.owner,
        name=body.name,
        types=body.types,
        communities=body.communities,
        planned=body.planned,
        share=body.share,
        years=body.years,
        actor=user.name,
        at=utcnow(),
    )
    audit(db, user, M, "签订投放协议", p.no, f"{device.owner_name(p.owner)} · {p.name}")
    db.commit()
    return {"ok": True, "id": p.id}


class ProjectAct(BaseModel):
    case: str = ""


PROJECT_ACTS = {
    "debug": "开始接口联调",
    "case": "模拟资产方联调",
    "live": "联调通过开始投放",
    "urge": "催修接口",
    "fix": "模拟资产方修好接口",
}


@router.post("/projects/{pid}/{act}")
def project_act(
    pid: int, act: str, body: ProjectAct, user: User = Depends(module(M, write=True)), db: Session = Depends(get_db)
):
    if act not in PROJECT_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    p = _project(db, pid)
    now = utcnow()
    if act == "debug":
        device.start_debug(db, p, user.name, now)
    elif act == "case":
        device.pass_case(db, p, body.case, now)
    elif act == "live":
        device.go_live(db, p, user.name, now)
    elif act == "urge":
        device.urge_api(db, p, user.name, now)
    else:
        device.fix_api(db, p, now)
    audit(db, user, M, PROJECT_ACTS[act], p.no, body.case)
    db.commit()
    return {"ok": True, "stage": p.stage}


# ======================= 全局看板 =======================


def summary(db: Session) -> dict:
    """全局看板「设备与资产」块和待办"""
    now = utcnow()
    opened = list(db.scalars(select(DeviceAlarm).where(DeviceAlarm.status.in_(rules.ALARM_OPEN))))
    binds = list(db.scalars(select(DeviceBinding).where(DeviceBinding.status.in_(("review", "active")))))
    period = last_period()
    bills = list(db.scalars(select(ProfitBill).where(ProfitBill.kind == "asset", ProfitBill.period == period)))
    return {
        "online": device.online_now(db),
        "deployed": db.scalar(
            select(func.count(Device.id)).where(Device.project_id.is_not(None), Device.status != "scrap")
        ),
        "open": len(opened),
        "urgent": sum(a.level == "urgent" for a in opened),
        "escalated": sum(a.escalated for a in opened),
        "late": sum(any(device.alarm_flags(a, now).values()) for a in opened),
        "review": sum(b.status == "review" for b in binds),
        "visit_late": sum(device.visit_late(b, now) for b in binds),
        "api_down": [p.no for p in db.scalars(select(AssetProject).where(AssetProject.api == "down"))],
        "period": period,
        "share": round(sum(b.amount for b in bills), 2),
    }
