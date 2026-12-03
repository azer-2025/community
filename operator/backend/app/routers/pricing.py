"""产品与套餐定价（产品运营）、Token 定价和套餐额度（Token 与算力）。查之前先 run_tick：到点的调价生效、额度提醒补记、月底出账。"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import pricing, rules
from ..db import get_db
from ..deps import audit, current_user, module
from ..fulfil import current_period, period_range
from ..hub import Hub, get_hub
from ..models import Account, Agent, PriceChange, PriceItem, QuotaPeriod, ServiceOrder, User
from ..timeutil import cn_date, iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/pricing", tags=["pricing"])

KIND_MODULE = {"service": "products", "plan": "products", "model": "compute"}


def _can(user: User, kind: str, write: bool = False) -> None:
    mod = KIND_MODULE.get(kind)
    if not mod:
        raise HTTPException(404, "没有这类价目")
    if mod not in rules.ROLE_MODULES[user.role]:
        raise HTTPException(403, f"你的账号没有「{rules.MODULES[mod]}」的权限")
    if write and user.role not in rules.WRITE_ROLES:
        raise HTTPException(403, "测试账号只能查看和调试，不能修改")


@router.get("/options")
def options(_: User = Depends(current_user)):
    now = utcnow()
    return {
        "kinds": rules.PRICE_KINDS,
        "fields": rules.PRICE_FIELDS,
        "change_status": rules.CHANGE_STATUS,
        "change_stages": rules.CHANGE_STAGES,
        "notice_up": rules.NOTICE_DAYS_UP,
        "notice_down": rules.NOTICE_DAYS_DOWN,
        "margin_warn": rules.MODEL_MARGIN_WARN,
        "models": rules.MODELS,
        "plans": rules.PLANS,
        "plan_order": rules.PLAN_ORDER,
        "plan_policy": rules.PLAN_POLICY,
        "tier": rules.TOKEN_TIER,
        "account_kinds": rules.ACCOUNT_KINDS,
        "quota_warn": rules.QUOTA_WARN,
        "quota_status": rules.QUOTA_STATUS,
        "quota_stages": rules.QUOTA_STAGES,
        "pack_sizes": rules.PACK_SIZES,
        "pack_price": rules.PACK_PRICE,
        "line_kinds": rules.BILL_LINE_KINDS,
        "approver_roles": rules.PRICE_APPROVER_ROLES,
        "agent_model": rules.AGENT_MODEL,
        "default_model": rules.DEFAULT_AGENT_MODEL,
        "token": {"per_char": rules.TOKEN_PER_CHAR, "sys": rules.SYS_TOKENS, "kb": rules.KB_TOKENS},
        "today": cn_date(now).isoformat(),
        "period": current_period(now),
        "earliest": {
            k: {"up": pricing.earliest(k, True, now).isoformat(), "down": pricing.earliest(k, False, now).isoformat()}
            for k in rules.PRICE_KINDS
        },
    }


# ---------------- 价目与调价单 ----------------


def change_out(c: PriceChange) -> dict:
    return {
        "id": c.id,
        "no": c.no,
        "item_id": c.item_id,
        "item": c.item.name,
        "kind": c.item.kind,
        "code": c.item.code,
        "field": c.field,
        "old": c.old,
        "new": c.new,
        "worse": pricing.worse(c.field, c.old, c.new),
        "reason": c.reason,
        "status": c.status,
        "planned_on": c.planned_on.isoformat(),
        "effective_at": iso(c.effective_at),
        "impact": c.impact,
        "proposer": c.proposer,
        "decided_by": c.decided_by,
        "opinion": c.opinion,
        "created_at": iso(c.created_at),
    }


def item_out(db: Session, it: PriceItem, now, since) -> dict:
    vals = pricing.values_at(it, now)
    open_c = db.scalar(
        select(PriceChange).where(PriceChange.item_id == it.id, PriceChange.status.in_(rules.CHANGE_OPEN)).limit(1)
    )
    out = {
        "id": it.id,
        "kind": it.kind,
        "code": it.code,
        "name": it.name,
        "unit": it.unit,
        "values": vals,
        "margin": pricing.margin(it, vals),
        "open": change_out(open_c) if open_c else None,
        "versions": len(it.versions),
    }
    if it.kind == "service":
        out["category"] = rules.SERVICES[it.code][0]
        out["orders_30d"] = db.scalar(
            select(func.count(ServiceOrder.id)).where(
                ServiceOrder.service == it.code, ServiceOrder.status == "closed", ServiceOrder.closed_at >= since
            )
        )
    elif it.kind == "plan":
        out["customers"] = db.scalar(select(func.count(Account.id)).where(Account.plan == it.code))
        out["plan"] = rules.PLANS[it.code]
    else:
        out["model"] = rules.MODELS[it.code]
    return out


@router.get("/items")
def items(kind: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _can(user, kind)
    run_tick(db)
    now = utcnow()
    since = now - timedelta(days=30)
    rows = db.scalars(select(PriceItem).where(PriceItem.kind == kind).order_by(PriceItem.id))
    changes = db.scalars(
        select(PriceChange).join(PriceItem).where(PriceItem.kind == kind).order_by(PriceChange.created_at.desc())
    )
    return {"rows": [item_out(db, it, now, since) for it in rows], "changes": [change_out(c) for c in changes]}


@router.get("/items/{iid}")
def item_detail(iid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    it = db.get(PriceItem, iid)
    if not it:
        raise HTTPException(404, "没有这个价目")
    _can(user, it.kind)
    run_tick(db)
    now = utcnow()
    return {
        **item_out(db, it, now, now - timedelta(days=30)),
        "history": [
            {"values": v.values, "effective_at": iso(v.effective_at), "note": v.note, "change_id": v.change_id}
            for v in it.versions
        ],
        "changes": [
            change_out(c)
            for c in db.scalars(
                select(PriceChange).where(PriceChange.item_id == it.id).order_by(PriceChange.created_at.desc())
            )
        ],
    }


@router.get("/changes/{cid}")
def change_detail(cid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = db.get(PriceChange, cid)
    if not c:
        raise HTTPException(404, "没有这张调价单")
    _can(user, c.item.kind)
    run_tick(db)
    return {**change_out(c), "events": events(db, "price", c.id)}


class ProposeIn(BaseModel):
    item_id: int
    field: str
    new: float
    reason: str = Field(max_length=300)
    planned_on: date


@router.post("/changes")
def propose(body: ProposeIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    it = db.get(PriceItem, body.item_id)
    if not it:
        raise HTTPException(404, "没有这个价目")
    _can(user, it.kind, write=True)
    run_tick(db)
    c = pricing.propose(db, it, body.field, body.new, body.reason, body.planned_on, user.name, utcnow())
    audit(db, user, KIND_MODULE[it.kind], "提出调价", c.no, f"{it.name} {c.old:g} → {c.new:g}")
    db.commit()
    return {"id": c.id, "no": c.no}


class ActIn(BaseModel):
    ok: bool = True
    note: str = Field("", max_length=500)


CHANGE_ACTS = {"measure": "测算影响", "submit": "提交审批", "decide": "调价审批", "withdraw": "撤回调价"}


@router.post("/changes/{cid}/{act}")
def change_act(cid: int, act: str, body: ActIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = db.get(PriceChange, cid)
    if not c:
        raise HTTPException(404, "没有这张调价单")
    if act not in CHANGE_ACTS:
        raise HTTPException(404, "没有这个操作")
    _can(user, c.item.kind, write=True)
    run_tick(db)
    now = utcnow()
    if act == "measure":
        pricing.measure(db, c, user.name, now)
    elif act == "submit":
        pricing.submit(db, c, user.name, now)
    elif act == "decide":
        pricing.decide(db, c, body.ok, body.note, user.name, user.role, now)
    else:
        pricing.withdraw(db, c, body.note, user.name, now)
    audit(db, user, KIND_MODULE[c.item.kind], CHANGE_ACTS[act], c.no, body.note[:60])
    db.commit()
    return {"ok": True, "status": c.status}


# ---------------- 计费客户与额度 ----------------


def qp_out(db: Session, qp: QuotaPeriod, now, prof) -> dict:
    m = pricing.meter(db, qp, now, prof)
    return {
        "id": qp.id,
        "period": qp.period,
        "plan": m["plan"],
        "issue_plan": qp.plan,
        "fee": qp.fee,
        "quota": m["quota"],
        "extra": sum(p["wan"] for p in qp.packs),
        "packs": qp.packs,
        "upgrades": qp.upgrades,
        "used": round(m["used"] / pricing.WAN, 1),
        "covered": round(m["covered"] / pricing.WAN, 1),
        "cap": round(m["cap"] / pricing.WAN, 1),
        "ratio": m["ratio"],
        "state": qp.state if qp.billed_at else m["state"],
        "was_out": qp.was_out,
        "billable": {k: {**v, "name": rules.MODELS[k]["name"]} for k, v in m["billable"].items()},
        "over_amount": m["over_amount"],
        "degraded": round(m["degraded"] / pricing.WAN, 1),
        "daily": m["daily"],
        "billed_at": iso(qp.billed_at),
        "bill": qp.bill,
        "amount": qp.amount,
        "settlement": (
            {"id": qp.settlement.id, "no": qp.settlement.no, "status": qp.settlement.status} if qp.settlement else None
        ),
    }


def account_out(db: Session, a: Account, now, prof) -> dict:
    qp = db.scalar(select(QuotaPeriod).where(QuotaPeriod.account_id == a.id, QuotaPeriod.period == current_period(now)))
    return {
        "id": a.id,
        "no": a.no,
        "name": a.name,
        "kind": a.kind,
        "community": a.community.name if a.community else None,
        "developer_id": a.developer_id,
        "plan": a.plan,
        "next_plan": a.next_plan,
        "created_at": iso(a.created_at),
        "current": qp_out(db, qp, now, prof) if qp else None,
    }


@router.get("/accounts")
def accounts(_: User = Depends(module("compute")), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    prof = pricing.agent_profiles(db)
    return [
        account_out(db, a, now, prof) for a in db.scalars(select(Account).order_by(Account.kind.desc(), Account.id))
    ]


@router.get("/accounts/{aid}")
def account_detail(aid: int, _: User = Depends(module("compute")), db: Session = Depends(get_db)):
    run_tick(db)
    a = db.get(Account, aid)
    if not a:
        raise HTTPException(404, "没有这个客户")
    now = utcnow()
    prof = pricing.agent_profiles(db)
    past = db.scalars(
        select(QuotaPeriod)
        .where(QuotaPeriod.account_id == a.id, QuotaPeriod.period < current_period(now))
        .order_by(QuotaPeriod.period.desc())
        .limit(3)
    )
    out = account_out(db, a, now, prof)
    # 这个小区每个智能体每轮的 Token（解释用量怎么算的）
    out["profiles"] = []
    if a.kind == "property":
        for ag in db.scalars(select(Agent).order_by(Agent.id)):
            p = prof[ag.id]
            out["profiles"].append(
                {
                    "agent": ag.name,
                    "model": rules.MODELS[p["model"]]["name"],
                    "in": round(p["in"]),
                    "out": round(p["out"]),
                    "samples": int(p["n"]),
                }
            )
    out["history"] = [qp_out(db, qp, period_range(qp.period)[1], prof) for qp in past]
    out["events"] = events(db, "account", a.id)
    return out


class AccountActIn(BaseModel):
    plan: str = ""
    wan: float = 0


ACCOUNT_ACTS = {"pack": "买加量包", "plan": "换套餐", "remind": "提醒客户"}


@router.post("/accounts/{aid}/{act}")
def account_act(
    aid: int,
    act: str,
    body: AccountActIn,
    user: User = Depends(module("compute", write=True)),
    db: Session = Depends(get_db),
):
    a = db.get(Account, aid)
    if not a:
        raise HTTPException(404, "没有这个客户")
    if act not in ACCOUNT_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    now = utcnow()
    out: dict = {"ok": True}
    if act == "pack":
        pricing.buy_pack(db, a, body.wan, user.name, now)
        detail = f"{body.wan:g} 万 token"
    elif act == "plan":
        out["when"] = pricing.change_plan(db, a, body.plan, user.name, now)
        detail = rules.PLANS.get(body.plan, {}).get("name", body.plan)
    else:
        pricing.remind(db, a, user.name, now)
        detail = ""
    audit(db, user, "compute", ACCOUNT_ACTS[act], a.name, detail)
    db.commit()
    return out


def summary(db: Session, mods: list[str]) -> dict:
    """全局看板用：调价在走流程 / 待审批、额度用完和过 80% 的客户、本月用量、上个月套餐和 Token 收入"""
    run_tick(db)
    now = utcnow()
    out: dict = {}
    kinds = [k for k, m in KIND_MODULE.items() if m in mods]
    if kinds:
        rows = db.scalars(
            select(PriceChange)
            .join(PriceItem)
            .where(PriceItem.kind.in_(kinds), PriceChange.status.in_(rules.CHANGE_OPEN))
        ).all()
        prod = [c for c in rows if c.item.kind != "model"]
        comp = [c for c in rows if c.item.kind == "model"]
        out["changes"] = {
            "products_open": len(prod),
            "products_approve": sum(c.status == "approve" for c in prod),
            "compute_open": len(comp),
            "compute_approve": sum(c.status == "approve" for c in comp),
        }
        out["items"] = db.scalar(select(func.count(PriceItem.id)).where(PriceItem.kind.in_(("service", "plan"))))
    if "compute" in mods:
        prof = pricing.agent_profiles(db)
        qps = db.scalars(select(QuotaPeriod).where(QuotaPeriod.period == current_period(now))).all()
        used = sum(pricing.meter(db, q, now, prof)["used"] for q in qps)
        y, m = map(int, current_period(now).split("-"))
        last = f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"
        lines = [x for q in db.scalars(select(QuotaPeriod).where(QuotaPeriod.period == last)) for x in q.bill]
        out["quota"] = {
            "out": [q.account.name for q in qps if q.state in ("overage", "degrade")],
            "warn": [q.account.name for q in qps if q.state == "warn"],
            "used": round(used),
            "last_plan": round(sum(x["amount"] for x in lines if x["kind"] in ("fee", "upgrade", "pack")), 2),
            "last_token": round(sum(x["amount"] for x in lines if x["kind"] in ("overage", "usage")), 2),
        }
    return out


@router.get("/hub-usage")
def hub_usage(
    days: int = 30,
    merchant_id: int | None = None,
    _: User = Depends(module("compute")),
    hub: Hub = Depends(get_hub),
):
    """中台里大模型的真实调用（D-115、D-243）：每天 × 能力 × 模型的次数、Token、估算费用，现取不落库。

    商户端（AI 店长、营销文案）的调用还带商户和业务动作；传 `merchant_id` 只看某一个商户。
    """
    params: dict = {"days": days}
    if merchant_id is not None:
        params["merchant_id"] = merchant_id
    return hub.get("/ai/usage", params)


# ---- 商户 AI 积分（D-248）：开通账户、送分、看余额 ----

class OpenIn(BaseModel):
    merchant_id: int


class GrantIn(BaseModel):
    merchant_id: int
    amount: int = Field(gt=0, le=100000)
    days: int | None = Field(None, gt=0, le=3650)
    note: str = Field("", max_length=100)


@router.get("/credit/merchants")
def credit_merchants(
    q: str = "",
    _: User = Depends(module("compute")),
    hub: Hub = Depends(get_hub),
):
    """已开通积分账户的商户 + 余额；q 按名字模糊搜。"""
    return hub.get("/credit/merchants", {"q": q} if q else None)


@router.post("/credit/open")
def credit_open(body: OpenIn, _: User = Depends(module("compute")), hub: Hub = Depends(get_hub)):
    """开通积分账户：开通后这个商户的 AI 调用才开始扣分。"""
    return hub.post("/credit/open", {"merchant_id": body.merchant_id})


@router.post("/credit/grant")
def credit_grant(body: GrantIn, _: User = Depends(module("compute")), hub: Hub = Depends(get_hub)):
    """送分（补偿、活动）。不填 days 默认 365 天有效。"""
    payload: dict = {"merchant_id": body.merchant_id, "amount": body.amount, "note": body.note}
    if body.days is not None:
        payload["days"] = body.days
    return hub.post("/credit/grant", payload)
