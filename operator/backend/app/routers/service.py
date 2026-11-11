"""派单履约、投诉处理、SLA 考核。查列表前先跑一遍 tick，把到点该自动处理的单子处理掉。"""

import threading

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import (
    care,
    compute,
    dataasset,
    datagov,
    dataprod,
    device,
    eco,
    fulfil,
    growth,
    market,
    message,
    modelrel,
    onboard,
    pricing,
    qualify,
    rules,
    sat,
)
from ..db import get_db
from ..deps import audit, module
from ..fulfil import FlowError, current_period, is_overdue
from ..models import BizEvent, Community, Complaint, Provider, ServiceOrder, SlaResult, User
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/service", tags=["service"])


# 一个页面同时发好几个请求，每个都会先跑一遍 run_tick：不排队的话两个请求会同时把同一张到点的单自动评价、
# 各记一条分润（order_split.order_id 唯一，后一个直接 500）。运营端是单进程，用进程内的锁排队，
# 锁里提交，后一个请求看到的是前一个处理完的结果。
_TICK_LOCK = threading.Lock()


def run_tick(db: Session) -> None:
    """查之前先把到点该自动处理的事处理掉（相当于定时任务，按需触发）：服务单超时、证照到期提醒、
    居民端模拟补到昨天（注册使用、领券报名、评价）、发券 / 活动开始结束 / 会员到期续费、回访跟着工单关闭；
    P3：算力出租执行与验收、设备上报与告警、模型与数据台账、消息触达"""
    with _TICK_LOCK:
        _tick(db)


def _tick(db: Session) -> None:
    now = utcnow()
    n = fulfil.tick(db, now) + onboard.tick(db, now) + care.tick(db, now) + eco.tick(db, now) + pricing.tick(db, now)
    n += growth.tick(db, now) + market.tick(db, now) + sat.sim_tick(db, now) + sat.tick(db, now)
    n += compute.sim_tick(db, now) + compute.tick(db, now)
    # 设备：上报模拟补到昨天；绑定核对、首次心跳、告警超时升级 / 自动关闭
    n += device.sim_tick(db, now) + device.tick(db, now)
    # 模型与数据：模型监控、数据访问日志模拟补到昨天；授权到期复审 / 回收、数据产品与资产的月底出账、后续计量
    n += modelrel.sim_tick(db, now) + datagov.sim_tick(db, now) + datagov.tick(db, now) + dataprod.tick(db, now)
    n += dataasset.tick(db, now)
    n += message.tick(db, now)  # 最后：发到点的触达任务，收录前面各模块刚发的系统消息
    if n:
        db.commit()


def events(db: Session, kind: str, ref_id: int) -> list[dict]:
    rows = db.scalars(
        select(BizEvent).where(BizEvent.kind == kind, BizEvent.ref_id == ref_id).order_by(BizEvent.at, BizEvent.id)
    )
    return [{"at": iso(e.at), "actor": e.actor, "action": e.action, "note": e.note} for e in rows]


def order_out(o: ServiceOrder, now) -> dict:
    return {
        "id": o.id,
        "no": o.no,
        "community": o.community.name,
        "community_id": o.community_id,
        "resident": o.resident,
        "from_hub": bool(o.account and o.account.hub_id),  # 居民在居民端真下的单（D-115、D-212），不是演示数据
        "address": o.address,
        "service": o.service,
        "category": o.category,
        "amount": o.amount,
        "mode": o.mode,
        "status": o.status,
        "need_manual": o.need_manual,
        "provider": o.provider.short if o.provider else None,
        "provider_id": o.provider_id,
        "appointment_at": iso(o.appointment_at),
        "deadline_at": iso(o.deadline_at),
        "overdue": is_overdue(o, now),
        "created_at": iso(o.created_at),
        "closed_at": iso(o.closed_at),
        "late_arrival": o.late_arrival,
        "late_finish": o.late_finish,
        "urges": o.urges,
        "rating": o.rating,
        "comment": o.comment,
        "cancel_reason": o.cancel_reason,
        "attempts": o.attempts,
    }


def complaint_out(c: Complaint) -> dict:
    return {
        "id": c.id,
        "order_id": c.order_id,
        "order_no": c.order.no,
        "service": c.order.service,
        "community": c.order.community.name,
        "resident": c.order.resident,
        "amount": c.order.amount,
        "provider": c.provider.short,
        "provider_id": c.provider_id,
        "source": c.source,
        "content": c.content,
        "status": c.status,
        "liability": c.liability,
        "compensation": c.compensation,
        "judge_note": c.judge_note,
        "created_at": iso(c.created_at),
        "judged_at": iso(c.judged_at),
        "bill_id": c.bill_id,
        "ticket_id": c.ticket_id,
        "ticket_no": c.ticket.no if c.ticket else None,
    }


def sla_out(r: SlaResult) -> dict:
    return {
        "id": r.id,
        "period": r.period,
        "provider": r.provider.short,
        "provider_name": r.provider.name,
        "provider_id": r.provider_id,
        "orders": r.orders,
        "metrics": r.metrics,
        "score": r.score,
        "grade": r.grade,
        "penalty": r.penalty,
        "status": r.status,
        "appeal_note": r.appeal_note,
        "bill_id": r.bill_id,
    }


@router.get("/options")
def options(_: User = Depends(module("services")), db: Session = Depends(get_db)):
    return {
        "services": {
            k: {"category": c, "price": pricing.price_of(db, "service", k, "price", utcnow()), "minutes": m}
            for k, (c, _, m) in rules.SERVICES.items()
        },
        "order_status": rules.ORDER_STATUS,
        "order_stages": rules.ORDER_STAGES,
        "modes": rules.DISPATCH_MODES,
        "step_limit": rules.STEP_LIMIT,
        "auto_on_timeout": rules.AUTO_ON_TIMEOUT,
        "grade_weight": rules.GRADE_WEIGHT,
        "liability": rules.LIABILITY,
        "complaint_status": rules.COMPLAINT_STATUS,
        "complaint_sources": rules.COMPLAINT_SOURCES,
        "sla_metrics": rules.SLA_METRICS,
        "sla_grades": rules.SLA_GRADES,
        "sla_penalty": rules.SLA_PENALTY,
        "sla_status": rules.SLA_STATUS,
        "sla_min_orders": rules.SLA_MIN_ORDERS,
        "communities": [
            {"id": c.id, "name": c.name}
            for c in db.scalars(select(Community).where(Community.active).order_by(Community.id))
        ],
        "period": current_period(),
    }


# ---------------- 服务单 ----------------


@router.get("/orders")
def orders(_: User = Depends(module("services")), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    rows = db.scalars(select(ServiceOrder).order_by(ServiceOrder.created_at.desc()).limit(400))
    return [order_out(o, now) for o in rows]


@router.get("/orders/{oid}")
def order_detail(oid: int, _: User = Depends(module("services")), db: Session = Depends(get_db)):
    run_tick(db)
    o = db.get(ServiceOrder, oid)
    if not o:
        raise HTTPException(404, "没有这个服务单")
    complaints = db.scalars(select(Complaint).where(Complaint.order_id == o.id).order_by(Complaint.id))
    return {
        **order_out(o, utcnow()),
        "events": events(db, "order", o.id),
        "candidates": fulfil.candidates(db, o) if o.status in ("created", "dispatched", "accepted") else [],
        "complaints": [complaint_out(c) for c in complaints],
    }


class OrderIn(BaseModel):
    community_id: int
    service: str
    resident: str = Field(min_length=1, max_length=40)
    address: str = Field("", max_length=60)
    mode: str = "auto"
    appoint_in: int = Field(120, ge=rules.APPOINT_RANGE[0], le=rules.APPOINT_RANGE[1])


@router.post("/orders")
def create(body: OrderIn, user: User = Depends(module("services", write=True)), db: Session = Depends(get_db)):
    o = fulfil.create_order(
        db, body.community_id, body.service, body.resident, body.address, body.mode, utcnow(), body.appoint_in
    )
    audit(db, user, "services", "代居民下单", o.no, f"{o.service} · {rules.DISPATCH_MODES[o.mode]}")
    db.commit()
    return {"id": o.id}


class ActIn(BaseModel):
    provider_id: int | None = None
    reason: str = Field("", max_length=200)
    stars: int | None = None
    passed: bool = True


# 动作名 → 中文（审计用）
ORDER_ACTS = {
    "dispatch": "系统派单",
    "assign": "人工指派",
    "grab": "模拟抢单",
    "accept": "模拟接单",
    "reject": "模拟拒单",
    "arrive": "模拟上门",
    "finish": "模拟完工",
    "check": "模拟验收",
    "rate": "模拟评价",
    "cancel": "取消订单",
    "urge": "催单",
    "reassign": "改派",
    "complain": "转投诉",
}


@router.post("/orders/{oid}/{act}")
def order_act(
    oid: int, act: str, body: ActIn, user: User = Depends(module("services", write=True)), db: Session = Depends(get_db)
):
    run_tick(db)
    o = db.get(ServiceOrder, oid)
    if not o:
        raise HTTPException(404, "没有这个服务单")
    if act not in ORDER_ACTS:
        raise HTTPException(404, "没有这个操作")
    now = utcnow()
    if act == "dispatch":
        if o.status != "created":
            raise FlowError("只有待派单的单子可以派")
        o.attempts = 0  # 人工点「系统派单」重新给系统两次机会
        fulfil.auto_dispatch(db, o, now)
    elif act == "assign":
        if not body.provider_id:
            raise FlowError("选一个服务商")
        fulfil.assign(db, o, body.provider_id, user.name, now)
    elif act == "grab":
        fulfil.grab(db, o, now)
    elif act == "accept":
        fulfil.accept(db, o, now)
    elif act == "reject":
        fulfil.reject(db, o, body.reason, now)
    elif act == "arrive":
        fulfil.arrive(db, o, now)
    elif act == "finish":
        fulfil.finish(db, o, now)
    elif act == "check":
        fulfil.check(db, o, body.passed, body.reason, now)
    elif act == "rate":
        fulfil.rate(db, o, body.stars or 0, body.reason, now)
    elif act == "cancel":
        fulfil.cancel(db, o, body.reason, user.name, now)
    elif act == "urge":
        fulfil.urge(db, o, user.name, now)
    elif act == "reassign":
        fulfil.reassign(db, o, body.provider_id, body.reason, user.name, now)
    elif act == "complain":
        fulfil.open_complaint(db, o, "overdue" if is_overdue(o, now) else "resident", body.reason, now)
    audit(db, user, "services", ORDER_ACTS[act], o.no, body.reason)
    db.commit()
    return {"ok": True}


@router.get("/stats")
def stats(_: User = Depends(module("services")), db: Session = Depends(get_db)):
    """今日订单、接单率、平均接单时长、当前超时单（今天按北京时间）。"""
    from ..timeutil import cn_day_start, cn_today

    run_tick(db)
    now = utcnow()
    start = cn_day_start(cn_today())
    today = db.scalars(select(ServiceOrder).where(ServiceOrder.created_at >= start)).all()
    dispatched = [o for o in today if o.dispatched_at]
    accepted = [o for o in dispatched if o.accepted_at]
    waits = [(o.accepted_at - o.dispatched_at).total_seconds() / 60 for o in accepted]
    active = db.scalars(select(ServiceOrder).where(ServiceOrder.status.in_(rules.ORDER_ACTIVE))).all()
    return {
        "today": len(today),
        "today_amount": round(sum(o.amount for o in today if o.status != "cancelled"), 2),
        "accept_rate": round(len(accepted) / len(dispatched), 3) if dispatched else None,
        "avg_wait": round(sum(waits) / len(waits), 1) if waits else None,
        "overdue": sum(is_overdue(o, now) for o in active),
        "manual": sum(o.need_manual and o.status == "created" for o in active),
        "active": len(active),
    }


# ---------------- 投诉 ----------------


@router.get("/complaints")
def complaints(_: User = Depends(module("services")), db: Session = Depends(get_db)):
    rows = db.scalars(select(Complaint).order_by(Complaint.id.desc()))
    return [complaint_out(c) for c in rows]


@router.get("/complaints/{cid}")
def complaint_detail(cid: int, _: User = Depends(module("services")), db: Session = Depends(get_db)):
    c = db.get(Complaint, cid)
    if not c:
        raise HTTPException(404, "没有这条投诉")
    return {
        **complaint_out(c),
        "events": events(db, "complaint", c.id),
        "order_events": events(db, "order", c.order_id),
    }


class JudgeIn(BaseModel):
    liability: str
    compensation: float = 0
    note: str = Field("", max_length=500)


@router.post("/complaints/{cid}/judge")
def judge(cid: int, body: JudgeIn, user: User = Depends(module("services", write=True)), db: Session = Depends(get_db)):
    c = db.get(Complaint, cid)
    if not c:
        raise HTTPException(404, "没有这条投诉")
    fulfil.judge(db, c, body.liability, body.compensation, body.note, user.name, utcnow())
    audit(
        db, user, "services", "投诉判责", f"投诉 #{c.id}", f"{rules.LIABILITY[body.liability]} ¥{body.compensation:g}"
    )
    db.commit()
    return {"ok": True}


class NoteIn(BaseModel):
    note: str = Field("", max_length=500)
    grade: str | None = None


@router.post("/complaints/{cid}/close")
def close(cid: int, body: NoteIn, user: User = Depends(module("services", write=True)), db: Session = Depends(get_db)):
    c = db.get(Complaint, cid)
    if not c:
        raise HTTPException(404, "没有这条投诉")
    fulfil.close_complaint(db, c, body.note, user.name, utcnow())
    audit(db, user, "services", "投诉结案", f"投诉 #{c.id}", body.note)
    db.commit()
    return {"ok": True}


# ---------------- SLA ----------------


@router.get("/sla")
def sla(period: str = "", _: User = Depends(module("services")), db: Session = Depends(get_db)):
    """不传账期就看最近一期"""
    periods = sorted(set(db.scalars(select(SlaResult.period))), reverse=True)
    period = period or (periods[0] if periods else "")
    rows = db.scalars(select(SlaResult).where(SlaResult.period == period).order_by(SlaResult.score.desc()))
    return {"period": period, "rows": [sla_out(r) for r in rows], "periods": periods}


@router.get("/sla/{rid}")
def sla_detail(rid: int, _: User = Depends(module("services")), db: Session = Depends(get_db)):
    r = db.get(SlaResult, rid)
    if not r:
        raise HTTPException(404, "没有这条考核")
    history = db.scalars(
        select(SlaResult).where(SlaResult.provider_id == r.provider_id).order_by(SlaResult.period.desc()).limit(6)
    )
    return {
        **sla_out(r),
        "events": events(db, "sla", r.id),
        "history": [{"period": h.period, "grade": h.grade, "score": h.score} for h in history],
    }


class PeriodIn(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")


@router.post("/sla/compute")
def sla_compute(body: PeriodIn, user: User = Depends(module("services", write=True)), db: Session = Depends(get_db)):
    n = fulfil.compute_sla(db, body.period, utcnow())
    audit(db, user, "services", "SLA 出分", body.period, f"{n} 家")
    db.commit()
    return {"count": n}


@router.post("/sla/{rid}/{act}")
def sla_act(
    rid: int,
    act: str,
    body: NoteIn,
    user: User = Depends(module("services", write=True)),
    db: Session = Depends(get_db),
):
    r = db.get(SlaResult, rid)
    if not r:
        raise HTTPException(404, "没有这条考核")
    now = utcnow()
    if act == "confirm":
        fulfil.confirm_sla(db, r, user.name, now)
    elif act == "appeal":
        fulfil.appeal_sla(db, r, body.note, now)
    elif act == "resolve":
        fulfil.resolve_appeal(db, r, body.grade, body.note, user.name, now)
    else:
        raise HTTPException(404, "没有这个操作")
    audit(db, user, "services", f"SLA {act}", f"{r.provider.short} {r.period}", body.note)
    db.commit()
    return {"ok": True}


@router.get("/providers")
def providers(_: User = Depends(module("services")), db: Session = Depends(get_db)):
    """能接单阶段（试运营 / 正式上线）的服务商，和眼下能不能派、为什么"""
    now = utcnow()
    return [
        {
            "id": p.id,
            "name": p.name,
            "short": p.short,
            "category": p.category,
            "stage": p.stage,
            "grade": p.grade,
            "weight": qualify.weight(p),
            "rating": p.rating,
            "load": fulfil.open_orders(db, p.id),
            "capacity": qualify.capacity(p, now),
            "block": qualify.dispatch_block(p, now),
            "share_rate": qualify.rate_for(p, current_period(now)),
        }
        for p in db.scalars(select(Provider).order_by(Provider.id))
        if qualify.onboarded(p)
    ]
