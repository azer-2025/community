"""Token 与算力 · 算力利用率、闲时出租撮合。查之前先跑 run_tick（自动撮合、按晚执行补到昨天、自动验收、月底出账）。"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import compute, rules
from ..compute import Ctx
from ..db import get_db
from ..deps import audit, module
from ..fulfil import FlowError, current_period, period_range
from ..models import ComputeNode, ComputeRental, ComputeSurge, User
from ..timeutil import CN, cn_today, iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/compute", tags=["compute"])


@router.get("/options")
def options(_: User = Depends(module("compute"))):
    return {
        "status": rules.RENTAL_STATUS,
        "stages": rules.RENTAL_STAGES,
        "stage_of": rules.RENTAL_STAGE_OF,
        "cancelable": rules.RENTAL_CANCELABLE,
        "task_kinds": rules.COMPUTE_TASK_KINDS,
        "tenant_kinds": rules.COMPUTE_TENANT_KINDS,
        "gpus": rules.COMPUTE_GPUS,
        "node_kinds": rules.COMPUTE_NODE_KINDS,
        "workloads": rules.COMPUTE_WORKLOADS,
        "night": {"from": rules.COMPUTE_NIGHT_FROM, "to": rules.COMPUTE_NIGHT_TO},
        "max_nights": rules.COMPUTE_MAX_NIGHTS,
        "max_ahead": rules.COMPUTE_MAX_AHEAD_DAYS,
        "reserve_min": rules.COMPUTE_RESERVE_MIN,
        "headroom": rules.COMPUTE_RESERVE_HEADROOM,
        "preempt_comp": rules.COMPUTE_PREEMPT_COMP,
        "accept_hours": rules.COMPUTE_ACCEPT_HOURS,
        "hold_hours": rules.COMPUTE_MATCH_HOLD_HOURS,
        "auto_match_min": rules.COMPUTE_AUTO_MATCH_MIN,
        "max_rework": rules.COMPUTE_MAX_REWORK,
        "low_util": rules.COMPUTE_LOW_UTIL,
        "idle_util": rules.COMPUTE_IDLE_UTIL,
        "fill_cap": rules.COMPUTE_FILL_CAP,
        "edge_owner": rules.COMPUTE_EDGE_OWNER,
        "edge_model": rules.COMPUTE_EDGE_MODEL,
        "today": cn_today().isoformat(),
    }


def node_out(n: ComputeNode) -> dict:
    return {
        "id": n.id,
        "code": n.code,
        "name": n.name,
        "kind": n.kind,
        "zone": n.zone,
        "place": n.place,
        "community": n.community.name if n.community else None,
        "device_sn": n.device_sn,
        "model": rules.COMPUTE_EDGE_MODEL if n.kind == "edge" else "",
        "owner": compute.owner(n),
        "gpu": n.gpu,
        "cards": n.cards,
        "floor": compute.floor_price(n),
        "rentable": n.rentable,
    }


def _day(day: str, today: date) -> date:
    d = date.fromisoformat(day) if day else today - timedelta(days=1)
    if d >= today:
        raise FlowError("只能看到昨天为止（今天的对话统计还没出全）")
    return d


def _renting(db: Session) -> dict[int, list[ComputeRental]]:
    out: dict[int, list[ComputeRental]] = {}
    for r in db.scalars(select(ComputeRental).where(ComputeRental.status.in_(compute.ACTIVE))):
        out.setdefault(r.node_id, []).append(r)
    return out


@router.get("/usage")
def usage(day: str = "", _: User = Depends(module("compute")), db: Session = Depends(get_db)):
    """某天（默认昨天）各节点 24 小时利用率、算力用在哪；闲时窗口按最近 7 天预测"""
    run_tick(db)
    today = cn_today()
    d = _day(day, today)
    ctx = Ctx(db)
    renting = _renting(db)
    nodes = []
    hours_all = {}
    for n in ctx.nodes:
        hours = compute.node_hours(ctx, n, d)
        hours_all[n.id] = hours
        st = compute.util_stats(n, hours)
        avg7 = compute.community_avg(ctx, n, today)
        rs = renting.get(n.id, [])
        nodes.append(
            {
                **node_out(n),
                **{k: v for k, v in st.items() if k != "util"},
                "rented": round(sum(c.get("rental", 0) for c in hours), 1),
                "avg7": avg7,
                "suggest": not n.rentable and avg7 < rules.COMPUTE_LOW_UTIL,
                "window": compute.idle_window(ctx, n, today),
                "renting": {
                    "orders": len(rs),
                    "running": sum(r.status == "run" for r in rs),
                    "cards": max((r.cards for r in rs if r.status in ("lock", "run")), default=0),
                },
            }
        )
    trend = []
    for h in range(24):
        row = {"label": f"{h:02d}:00"}
        for kind in rules.COMPUTE_NODE_KINDS:
            ns = [n for n in ctx.nodes if n.kind == kind]
            busy = sum(min(n.cards, sum(hours_all[n.id][h].values())) for n in ns)
            row[kind] = round(busy / sum(n.cards for n in ns), 4) if ns else 0
        trend.append(row)
    uses = dict.fromkeys(rules.COMPUTE_WORKLOADS, 0.0)
    total = 0
    for n in ctx.nodes:
        total += n.cards * 24
        for cell in hours_all[n.id]:
            s = sum(cell.values())
            k = min(1.0, n.cards / s) if s else 0
            for wl, v in cell.items():
                uses[wl] += v * k
    busy = sum(uses.values())
    return {
        "day": d.isoformat(),
        "nodes": nodes,
        "trend": trend,
        "uses": [{"key": k, "name": rules.COMPUTE_WORKLOADS[k], "card_hours": round(v, 1)} for k, v in uses.items()]
        + [{"key": "idle", "name": "空闲", "card_hours": round(total - busy, 1)}],
        "card_hours": total,
    }


@router.get("/nodes/{nid}")
def node_detail(nid: int, day: str = "", _: User = Depends(module("compute")), db: Session = Depends(get_db)):
    run_tick(db)
    n = db.get(ComputeNode, nid)
    if not n:
        raise HTTPException(404, "没有这个节点")
    today = cn_today()
    d = _day(day, today)
    ctx = Ctx(db)
    hours = compute.node_hours(ctx, n, d)
    st = compute.util_stats(n, hours)
    days = []
    for k in range(7, 0, -1):
        x = today - timedelta(days=k)
        s = compute.util_stats(n, compute.node_hours(ctx, n, x))
        days.append({"day": x.isoformat(), "avg": s["avg"], "peak": s["peak"]})
    # 接下来这一晚：每个小时的预测负载、保底、已排的出租、还能租几卡
    night = compute.next_night(utcnow())
    fc = compute.forecast_load(ctx, today)[n.id]
    occ = compute._planned(ctx, n.id)
    plan = []
    for k in range(rules.COMPUTE_NIGHT_FROM, rules.COMPUTE_NIGHT_TO):
        t = compute.night_hours(night, k, 1)[0]
        busy = sum(fc[k % 24].values())
        res = compute.reserve(n, busy)
        plan.append(
            {
                "label": f"{k % 24:02d}:00",
                "busy": round(busy, 2),
                "reserve": res,
                "booked": occ.get(t, 0),
                "free": max(0, n.cards - res - occ.get(t, 0)),
                "surge": round(ctx.surge(n.id, t), 1),
            }
        )
    rentals = db.scalars(
        select(ComputeRental).where(ComputeRental.node_id == n.id).order_by(ComputeRental.created_at.desc()).limit(10)
    )
    surges = db.scalars(
        select(ComputeSurge).where(ComputeSurge.node_id == n.id).order_by(ComputeSurge.start_at.desc()).limit(6)
    )
    return {
        **node_out(n),
        **st,
        "day": d.isoformat(),
        "avg7": compute.community_avg(ctx, n, today),
        "window": compute.idle_window(ctx, n, today),
        "capacity": rules.COMPUTE_GPUS[n.gpu]["capacity"],
        "hours": [
            {
                "label": f"{h:02d}:00",
                **{k: round(v, 2) for k, v in hours[h].items()},
                "util": st["util"][h],
            }
            for h in range(24)
        ],
        "days": days,
        "night": night.isoformat(),
        "plan": plan,
        "rentals": [rental_out(r) for r in rentals],
        "surges": [{"start_at": iso(s.start_at), "hours": s.hours, "cards": s.cards, "note": s.note} for s in surges],
        "events": events(db, "cnode", n.id),
    }


class RentableIn(BaseModel):
    on: bool
    note: str = Field("", max_length=200)


@router.post("/nodes/{nid}/rentable")
def set_rentable(
    nid: int, body: RentableIn, user: User = Depends(module("compute", write=True)), db: Session = Depends(get_db)
):
    n = db.get(ComputeNode, nid)
    if not n:
        raise HTTPException(404, "没有这个节点")
    compute.set_rentable(db, n, body.on, body.note, user.name, utcnow())
    audit(db, user, "compute", "挂出闲时出租" if body.on else "撤下闲时出租", n.code, body.note)
    db.commit()
    return {"ok": True}


class SurgeIn(BaseModel):
    start: int = 0  # 相对那晚当天 0 点的小时，-2 = 前一天 22 点
    hours: int = 2
    cards: float = 2
    note: str = Field("", max_length=100)


@router.post("/nodes/{nid}/surge")
def surge(nid: int, body: SurgeIn, user: User = Depends(module("compute", write=True)), db: Session = Depends(get_db)):
    """模拟：接下来这一晚社区负载突增（执行那晚的出租任务时据此让路）"""
    n = db.get(ComputeNode, nid)
    if not n:
        raise HTTPException(404, "没有这个节点")
    if not rules.COMPUTE_NIGHT_FROM <= body.start < rules.COMPUTE_NIGHT_TO:
        raise FlowError("突增时段要在夜里 22 点到 8 点之间")
    now = utcnow()
    start = compute.night_hours(compute.next_night(now), body.start, 1)[0]
    if start + timedelta(hours=1) <= now:
        raise FlowError("这个时段已经过去了")
    compute.add_surge(
        db, n, start, body.hours, body.cards, body.note.strip() or "社区突发事件", f"{user.name}（模拟）", now
    )
    audit(
        db,
        user,
        "compute",
        "模拟社区负载突增",
        n.code,
        f"{start + CN:%m-%d %H:%M} 起 {body.hours} 小时 {body.cards:g} 卡",
    )
    db.commit()
    return {"ok": True}


# ---------------- 闲时出租 ----------------


def rental_out(r: ComputeRental) -> dict:
    n = r.node
    s = r.settlement
    return {
        "id": r.id,
        "no": r.no,
        "tenant": r.tenant,
        "tenant_kind": r.tenant_kind,
        "task": r.task,
        "kind": r.kind,
        "gpu": r.gpu,
        "cards": r.cards,
        "hours": r.hours,
        "price": r.price,
        "start_date": r.start_date.isoformat(),
        "nights": r.nights,
        "rework_nights": r.rework_nights,
        "status": r.status,
        "stage": rules.RENTAL_STAGE_OF.get(r.status, r.status),
        "node": {
            "id": n.id,
            "name": n.name,
            "code": n.code,
            "kind": n.kind,
            "device_sn": n.device_sn,
            "owner": compute.owner(n),
            "floor": compute.floor_price(n),
        }
        if n
        else None,
        "window": compute.span(r.window_start, r.hours) if r.window_start is not None else None,
        "first_start": iso(compute.first_start(r)),
        "planned": compute.planned_card_hours(r),
        "planned_amount": round(compute.planned_card_hours(r) * r.price, 2),
        "done_nights": len(r.runs),
        "card_hours": r.card_hours,
        "lost": r.lost,
        "comp": r.comp,
        "amount": r.amount,
        "period": current_period(r.accepted_at) if r.accepted_at else None,
        "settlement": {"id": s.id, "no": s.no, "status": s.status} if s else None,
        "created_at": iso(r.created_at),
        "match_tried_at": iso(r.match_tried_at),
        "matched_at": iso(r.matched_at),
        "hold_until": iso(r.matched_at + timedelta(hours=rules.COMPUTE_MATCH_HOLD_HOURS))
        if r.status == "match" and r.matched_at
        else None,
        "locked_at": iso(r.locked_at),
        "started_at": iso(r.started_at),
        "finished_at": iso(r.finished_at),
        "accept_until": iso(r.finished_at + timedelta(hours=rules.COMPUTE_ACCEPT_HOURS))
        if r.status == "accept" and r.finished_at
        else None,
        "accepted_at": iso(r.accepted_at),
        "cancelled_at": iso(r.cancelled_at),
        "cancel_reason": r.cancel_reason,
    }


@router.get("/rentals")
def rentals(_: User = Depends(module("compute")), db: Session = Depends(get_db)):
    run_tick(db)
    rows = db.scalars(select(ComputeRental).order_by(ComputeRental.created_at.desc()).limit(300))
    return [rental_out(r) for r in rows]


@router.get("/supply")
def supply(_: User = Depends(module("compute")), db: Session = Depends(get_db)):
    """供给：各节点的闲时窗口（按最近 7 天预测、留够保底后）、底价、接下来这一晚已排的出租"""
    run_tick(db)
    today = cn_today()
    ctx = Ctx(db)
    night = compute.next_night(utcnow())
    out = []
    for n in ctx.nodes:
        booked = [
            r
            for r in db.scalars(
                select(ComputeRental).where(ComputeRental.node_id == n.id, ComputeRental.status.in_(compute.ACTIVE))
            )
            if night.isoformat() in r.nights
        ]
        out.append(
            {
                **node_out(n),
                "window": compute.idle_window(ctx, n, today),
                "tonight": sum(r.cards for r in booked if r.status in ("lock", "run")),
                "tonight_match": sum(r.cards for r in booked if r.status == "match"),
            }
        )
    return {"night": night.isoformat(), "nodes": out}


@router.get("/rentals/{rid}")
def rental_detail(rid: int, _: User = Depends(module("compute")), db: Session = Depends(get_db)):
    run_tick(db)
    r = db.get(ComputeRental, rid)
    if not r:
        raise HTTPException(404, "没有这张出租单")
    runs = []
    for x in r.runs:
        got = x["got"]
        runs.append(
            {
                "night": x["night"],
                "window": compute.span(r.window_start, r.hours),
                "plan": r.cards * len(got),
                "got": sum(got),
                "hours": got,
                "rework": x["rework"],
            }
        )
    return {
        **rental_out(r),
        "runs": runs,
        "comp_rate": rules.COMPUTE_PREEMPT_COMP,
        "events": events(db, "rental", r.id),
    }


@router.get("/rentals/{rid}/candidates")
def rental_candidates(rid: int, _: User = Depends(module("compute")), db: Session = Depends(get_db)):
    r = db.get(ComputeRental, rid)
    if not r:
        raise HTTPException(404, "没有这张出租单")
    return compute.candidates(db, r, utcnow())


class RentalIn(BaseModel):
    tenant: str = Field(max_length=60)
    tenant_kind: str
    task: str = Field(max_length=60)
    kind: str
    gpu: str
    cards: int
    hours: int
    nights: int
    price: float
    start_date: date


@router.post("/rentals")
def create_rental(body: RentalIn, user: User = Depends(module("compute", write=True)), db: Session = Depends(get_db)):
    r = compute.create(db, **body.model_dump(), actor=user.name, at=utcnow())
    audit(db, user, "compute", "代录算力需求", r.no, f"{r.tenant} · {r.task}")
    db.commit()
    return {"ok": True, "id": r.id}


class ActIn(BaseModel):
    node_id: int | None = None
    reason: str = Field("", max_length=200)
    ok: bool = True


ACTS = {
    "match": "手动撮合",
    "lock": "锁定资源",
    "cancel": "取消出租单",
    "accept": "模拟需求方验收",
}


@router.post("/rentals/{rid}/{act}")
def rental_act(
    rid: int, act: str, body: ActIn, user: User = Depends(module("compute", write=True)), db: Session = Depends(get_db)
):
    r = db.get(ComputeRental, rid)
    if not r:
        raise HTTPException(404, "没有这张出租单")
    now = utcnow()
    if act == "match":
        if not body.node_id:
            raise FlowError("选一个节点")
        compute.match(db, r, body.node_id, user.name, now)
    elif act == "lock":
        compute.lock(db, r, user.name, now)
    elif act == "cancel":
        compute.cancel(db, r, body.reason, user.name, now)
    elif act == "accept":
        compute.accept(db, r, body.ok, body.reason, f"{r.tenant}（模拟）", now)
    else:
        raise HTTPException(404, "没有这个操作")
    audit(db, user, "compute", ACTS[act], r.no, body.reason)
    db.commit()
    return {"ok": True, "status": r.status}


# ---------------- 全局看板用的汇总 ----------------


def summary(db: Session) -> dict:
    """全局看板「Token 与算力」：昨天的平均利用率、建议挂出租的节点、本月闲时成交、上个月闲时出租应收、待办"""
    run_tick(db)
    now = utcnow()
    today = cn_today()
    ctx = Ctx(db)
    y = today - timedelta(days=1)
    cards = busy = 0.0
    suggest = []
    for n in ctx.nodes:
        st = compute.util_stats(n, compute.node_hours(ctx, n, y))
        cards += n.cards
        busy += st["avg"] * n.cards
        if not n.rentable and compute.community_avg(ctx, n, today) < rules.COMPUTE_LOW_UTIL:
            suggest.append(n.name)
    start, _ = period_range(current_period(now))
    rows = list(db.scalars(select(ComputeRental)))
    ym = current_period(now)
    last = f"{int(ym[:4]) - (ym[5:] == '01')}-{(int(ym[5:]) - 2) % 12 + 1:02d}"
    last_rows = [r for r in rows if r.accepted_at and current_period(r.accepted_at) == last]
    return {
        "util": round(busy / cards, 4) if cards else None,
        "suggest": suggest,
        "deals": sum(1 for r in rows if r.accepted_at and r.accepted_at >= start),
        "deal_amount": round(sum(r.amount for r in rows if r.accepted_at and r.accepted_at >= start), 2),
        "last_period": last,
        "last_income": round(sum(r.amount for r in last_rows), 2),
        "waiting": sum(r.status == "list" for r in rows),
        "to_lock": sum(r.status == "match" for r in rows),
        "to_accept": sum(r.status == "accept" for r in rows),
        "running": sum(r.status == "run" for r in rows),
        "day": y.isoformat(),
    }
