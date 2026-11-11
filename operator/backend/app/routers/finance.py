"""分润单、结算单。"""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import care, fulfil, money, onboard, qualify, rules
from ..db import get_db
from ..deps import audit, module
from ..fulfil import FlowError, current_period
from ..models import Complaint, Credential, ProfitBill, Provider, ServiceOrder, Settlement, Ticket, User
from ..timeutil import cn_date, cn_day_start, cn_today, iso, utcnow
from . import device as device_router
from . import eco as eco_router
from . import evals as evals_router
from . import growth as growth_router
from . import market as market_router
from . import md as md_router
from . import message as message_router
from . import pricing as pricing_router
from .service import events, run_tick

router = APIRouter(prefix="/api/finance", tags=["finance"])


def last_period() -> str:
    y, m = map(int, current_period().split("-"))
    return f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"


def bill_out(b: ProfitBill) -> dict:
    return {
        "id": b.id,
        "no": b.no,
        "period": b.period,
        "kind": b.kind,
        "party": b.party,
        "source": b.source,
        "rule": b.rule,
        "orders": b.orders,
        "gross": b.gross,
        "rate": b.rate,
        "amount": b.amount,
        "deduct": round(-sum(line.amount for line in b.lines if line.amount < 0), 2),
        "status": b.status,
        "dispute": b.dispute,
        "computed_at": iso(b.computed_at),
    }


def settle_out(s: Settlement) -> dict:
    return {
        "id": s.id,
        "no": s.no,
        "period": s.period,
        "direction": s.direction,
        "party": s.party,
        "source": s.source,
        "bill_id": s.bill_id,
        "system_amount": s.system_amount,
        "party_amount": s.party_amount,
        "channel_amount": s.channel_amount,
        "match": money.amounts_match(s),
        "status": s.status,
        "diff_note": s.diff_note,
        "pay_ref": s.pay_ref,
        "invoice_no": s.invoice_no,
    }


@router.get("/options")
def options(_: User = Depends(module("finance"))):
    return {
        "bill_kinds": rules.BILL_KINDS,
        "bill_status": rules.BILL_STATUS,
        "bill_stages": rules.BILL_STAGES,
        "line_kinds": rules.LINE_KINDS,
        "settle_status": rules.SETTLE_STATUS,
        "settle_stages": rules.SETTLE_STAGES,
        "settle_dirs": rules.SETTLE_DIRS,
        "property_rate": rules.PROPERTY_RATE,
        "approver_roles": list(rules.APPROVER_ROLES),
        "current": current_period(),
        "last": last_period(),
    }


# ---------------- 分润单 ----------------


@router.get("/bills")
def bills(period: str = "", _: User = Depends(module("finance")), db: Session = Depends(get_db)):
    """不传账期就看最近一期（没有数据时是上个月）"""
    periods = sorted(set(db.scalars(select(ProfitBill.period))), reverse=True)
    period = period or (periods[0] if periods else last_period())
    rows = db.scalars(select(ProfitBill).where(ProfitBill.period == period).order_by(ProfitBill.id))
    return {"period": period, "rows": [bill_out(x) for x in rows], "periods": periods}


@router.get("/bills/{bid}")
def bill_detail(bid: int, _: User = Depends(module("finance")), db: Session = Depends(get_db)):
    b = db.get(ProfitBill, bid)
    if not b:
        raise HTTPException(404, "没有这张分润单")
    s = db.scalar(select(Settlement).where(Settlement.bill_id == b.id))
    return {
        **bill_out(b),
        "lines": [{"kind": x.kind, "amount": x.amount, "ref": x.ref, "note": x.note} for x in b.lines],
        "events": events(db, "bill", b.id),
        "settlement": settle_out(s) if s else None,
    }


class PeriodIn(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")


@router.post("/bills/generate")
def generate(body: PeriodIn, user: User = Depends(module("finance", write=True)), db: Session = Depends(get_db)):
    r = money.generate_bills(db, body.period, user.name, utcnow())
    audit(
        db, user, "finance", "计算分润", body.period, f"新 {r['made']} 张，重算 {r['redone']} 张，锁定 {r['locked']} 张"
    )
    db.commit()
    return r


class ActIn(BaseModel):
    note: str = Field("", max_length=500)
    basis: str = ""
    amount: float | None = None
    ref: str = Field("", max_length=40)
    ok: bool = True


BILL_ACTS = {"send": "发给对方确认", "confirm": "模拟对方确认", "dispute": "模拟对方异议", "recalc": "核实重算"}


@router.post("/bills/{bid}/{act}")
def bill_act(
    bid: int, act: str, body: ActIn, user: User = Depends(module("finance", write=True)), db: Session = Depends(get_db)
):
    b = db.get(ProfitBill, bid)
    if not b:
        raise HTTPException(404, "没有这张分润单")
    now = utcnow()
    if act == "send":
        money.send_bill(db, b, user.name, now)
    elif act == "confirm":
        money.partner_confirm(db, b, now)
    elif act == "dispute":
        money.partner_dispute(db, b, body.note, now)
    elif act == "recalc":
        money.recalc_bill(db, b, body.note, user.name, now)
    else:
        raise HTTPException(404, "没有这个操作")
    audit(db, user, "finance", BILL_ACTS[act], b.no, body.note)
    db.commit()
    return {"ok": True}


# ---------------- 结算单 ----------------


@router.get("/settlements")
def settlements(period: str = "", _: User = Depends(module("finance")), db: Session = Depends(get_db)):
    """不传账期就看最近一期（没有数据时是上个月）"""
    periods = sorted(set(db.scalars(select(Settlement.period))), reverse=True)
    period = period or (periods[0] if periods else last_period())
    rows = db.scalars(select(Settlement).where(Settlement.period == period).order_by(Settlement.id))
    return {"period": period, "rows": [settle_out(x) for x in rows], "periods": periods}


@router.get("/settlements/{sid}")
def settle_detail(sid: int, _: User = Depends(module("finance")), db: Session = Depends(get_db)):
    s = db.get(Settlement, sid)
    if not s:
        raise HTTPException(404, "没有这张结算单")
    return {
        **settle_out(s),
        "events": events(db, "settle", s.id),
        "bill": bill_out(s.bill) if s.bill else None,
    }


SETTLE_ACTS = {
    "confirm": "模拟客户确认",
    "arrive": "模拟到账",
    "recon": "开始对账",
    "reconcile": "三方对账",
    "resolve": "处理差异",
    "approve": "结算审批",
    "pay": "收付款",
    "invoice": "开票归档",
}


@router.post("/settlements/{sid}/{act}")
def settle_act(
    sid: int, act: str, body: ActIn, user: User = Depends(module("finance", write=True)), db: Session = Depends(get_db)
):
    s = db.get(Settlement, sid)
    if not s:
        raise HTTPException(404, "没有这张结算单")
    now = utcnow()
    if act == "confirm":
        money.customer_confirm(db, s, s.system_amount if body.amount is None else body.amount, now)
    elif act == "arrive":
        money.channel_arrive(db, s, s.system_amount if body.amount is None else body.amount, now)
    elif act == "recon":
        money.start_recon(db, s, user.name, now)
    elif act == "reconcile":
        money.reconcile(db, s, user.name, now)
    elif act == "resolve":
        money.resolve_diff(db, s, body.basis, body.note, user.name, now)
    elif act == "approve":
        money.approve(db, s, body.ok, body.note, user.name, user.role, now)
    elif act == "pay":
        if body.amount is None:
            raise FlowError("填金额")
        money.pay(db, s, body.amount, body.ref, user.name, now)
    elif act == "invoice":
        money.invoice(db, s, body.ref, user.name, now)
    else:
        raise HTTPException(404, "没有这个操作")
    audit(db, user, "finance", SETTLE_ACTS[act], s.no, body.note or body.ref)
    db.commit()
    return {"ok": True}


# ---------------- 全局看板用的汇总 ----------------


def _onboard_summary(db: Session, now) -> dict:
    """入驻、资质的待办：停派的服务商、待处理的证照、在审的申请、可以转正的试运营"""
    provs = db.scalars(select(Provider)).all()
    day = cn_date(now)
    creds = db.scalars(select(Credential)).all()
    trial = [p for p in provs if p.stage == "trial" and not p.rejected and p.trial_started_at]
    return {
        "blocked": [p.short for p in provs if qualify.onboarded(p) and qualify.dispatch_block(p, now)],
        "off_duty": sum(len(qualify.off_duty(p, day)) for p in provs if qualify.onboarded(p)),
        "cert_todo": sum(qualify.cert_state(c, day) in ("fail", "manual", "wait") for c in creds),
        "applying": sum(not p.rejected and p.stage not in rules.DISPATCHABLE_STAGES for p in provs),
        "trial_ready": [p.short for p in trial if onboard.trial_eval(db, p, now)["ok"]],
    }


@router.get("/summary", include_in_schema=False)
def summary(user: User = Depends(module("dashboard")), db: Session = Depends(get_db)):
    """全局看板：服务、分润、结算的实时数字（按账号权限给）。"""
    out: dict = {}
    mods = rules.ROLE_MODULES[user.role]
    if "services" in mods:
        run_tick(db)
        now = utcnow()
        active = db.scalars(select(ServiceOrder).where(ServiceOrder.status.in_(rules.ORDER_ACTIVE))).all()
        start, end = fulfil.period_range(last_period())
        last = db.scalars(
            select(ServiceOrder).where(
                ServiceOrder.status == "closed", ServiceOrder.closed_at >= start, ServiceOrder.closed_at < end
            )
        ).all()
        # 近 30 天每天完成的服务流水（北京时间按天）
        since = cn_day_start(cn_today()) - timedelta(days=29)
        daily: dict[str, float] = {}
        for o in db.scalars(
            select(ServiceOrder).where(ServiceOrder.status == "closed", ServiceOrder.closed_at >= since)
        ):
            k = f"{cn_date(o.closed_at):%m-%d}"
            daily[k] = daily.get(k, 0) + o.amount
        days = [f"{cn_today() - timedelta(days=29 - i):%m-%d}" for i in range(30)]
        out["service"] = {
            "daily": [{"day": d, "gmv": round(daily.get(d, 0), 2)} for d in days],
            "active": len(active),
            "overdue": sum(fulfil.is_overdue(o, now) for o in active),
            "manual": sum(o.need_manual and o.status == "created" for o in active),
            "open_complaints": len(db.scalars(select(Complaint.id).where(Complaint.status == "open")).all()),
            "last_gmv": round(sum(o.amount for o in last), 2),
            "last_orders": len(last),
            "last_period": last_period(),
            **_onboard_summary(db, now),
        }
    if "users" in mods:
        run_tick(db)
        now = utcnow()
        open_t = db.scalars(select(Ticket).where(Ticket.status != "closed")).all()
        fl = [care.flags(t, now) for t in open_t]
        out["care"] = {
            "open": len(open_t),
            "new": sum(t.status == "new" for t in open_t),
            "late": sum(f["respond_late"] or f["overdue"] or f["visit_late"] for f in fl),
            "visit": sum(t.status == "visit" for t in open_t),
            "escalated": sum(t.escalated for t in open_t),
        }
        out["growth"] = growth_router.summary(db)
        out["message"] = message_router.summary(db)
    if {"products", "compute"} & set(mods):
        out["pricing"] = pricing_router.summary(db, mods)
    if "products" in mods:
        out["market"] = market_router.summary(db)
    if "ecosystem" in mods:
        out["eco"] = {**eco_router.summary(db), **evals_router.summary(db)}
    if "devices" in mods:
        out["devices"] = device_router.summary(db)
    if "models" in mods:
        run_tick(db)
        out["md"] = md_router.summary(db)
    if "finance" in mods:
        p = last_period()
        bs = db.scalars(select(ProfitBill).where(ProfitBill.period == p)).all()
        ss = db.scalars(select(Settlement).where(Settlement.period == p)).all()
        out["finance"] = {
            "period": p,
            "bill_total": round(sum(b.amount for b in bs), 2),
            "disputes": sum(b.status == "dispute" for b in bs),
            "unsent": sum(b.status == "calc" for b in bs),
            "diffs": sum(s.status == "diff" for s in ss),
            "to_approve": sum(s.status == "approve" for s in ss),
            "receivable": round(sum(s.system_amount for s in ss if s.direction == "in"), 2),
        }
    return out
