"""智能体生态：开发者管理、上架审核、分成规则。查之前先 run_tick：待检测的自动检测、模拟调用量补到昨天、公示期满的规则生效。"""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import eco, rules
from ..db import get_db
from ..deps import audit, module
from ..fulfil import current_period
from ..models import Account, Community, Developer, Listing, ListingDay, ProfitBill, QuotaPeriod, RevenueRule, User
from ..timeutil import cn_date, iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/eco", tags=["eco"])
MOD = "ecosystem"


def _last_period(now) -> str:
    y, m = map(int, current_period(now).split("-"))
    return f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"


@router.get("/options")
def options(_: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    now = utcnow()
    return {
        "dev_kinds": rules.DEV_KINDS,
        "dev_stages": rules.DEV_STAGES,
        "credit_min": rules.CREDIT_MIN_SUBMIT,
        "violations": {k: {"name": n, "points": p} for k, (n, p) in rules.VIOLATIONS.items()},
        "violation_months": rules.VIOLATION_MONTHS,
        "levels": rules.DEV_LEVELS,
        "level_rule": rules.DEV_LEVEL_RULE,
        "level_l3_credit": rules.DEV_LEVEL_L3_CREDIT,
        "unfreeze_roles": rules.DEV_UNFREEZE_ROLES,
        "listing_status": rules.LISTING_STATUS,
        "listing_stages": rules.LISTING_STAGES,
        "categories": rules.ECO_CATEGORIES,
        "roles": rules.LISTING_ROLES,
        "perms": rules.PERMS,
        "category_perms": rules.CATEGORY_PERMS,
        "pricing_kinds": rules.PRICING_KINDS,
        "checks": rules.CHECKS,
        "eval_pass": rules.EVAL_PASS,
        "eval_fail": rules.EVAL_FAIL,
        "gray": {
            "max": rules.GRAY_MAX_COMMUNITIES,
            "days": rules.GRAY_DAYS,
            "min_calls": rules.GRAY_MIN_CALLS,
            "max_bad": rules.GRAY_MAX_BAD,
        },
        "models": {k: v["name"] for k, v in rules.MODELS.items() if v["kind"] == "chat"},
        "classes": rules.REVENUE_CLASSES,
        "rule_status": rules.RULE_STATUS,
        "rule_stages": rules.RULE_STAGES,
        "rule_notice_days": rules.RULE_NOTICE_DAYS,
        "parties": rules.RULE_PARTIES,
        "dev_range": rules.RULE_DEV_RANGE,
        "communities": [
            {"id": c.id, "name": c.name, "on": c.ai_enabled}
            for c in db.scalars(select(Community).where(Community.active).order_by(Community.id))
        ],
        "period": current_period(now),
        "last_period": _last_period(now),
        "listing_tokens": rules.LISTING_TOKENS,
    }


# ---------------- 开发者 ----------------


def dev_out(db: Session, d: Developer, now) -> dict:
    return {
        "id": d.id,
        "code": d.code,
        "name": d.name,
        "kind": d.kind,
        "contact": d.contact,
        "phone": d.phone,
        "cert_no": d.cert_no,
        "cert_problem": eco.cert_problem(d) if d.cert_no else "",
        "stage": d.stage,
        "rejected": d.rejected,
        "opinion": d.opinion,
        "frozen": d.frozen,
        "freeze_reason": d.freeze_reason,
        "handler": d.handler,
        "registered_at": iso(d.registered_at),
        "signed_at": iso(d.signed_at),
        "credit": eco.credit(d, now),
        "level": eco.level(db, d, now),
        "live": len(eco.live_listings(d)),
        "listings": len(d.listings),
        "calls_30d": eco.calls_30d(db, d, now),
        "submit_block": eco.submit_block(d, now),
        "violations": len(d.violations),
    }


@router.get("/developers")
def developers(_: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    rows = db.scalars(select(Developer).order_by(Developer.id))
    income = dict(
        db.execute(
            select(ProfitBill.developer_id, func.sum(ProfitBill.amount))
            .where(ProfitBill.kind == "developer")
            .group_by(ProfitBill.developer_id)
        ).all()
    )
    return [{**dev_out(db, d, now), "income": round(income.get(d.id) or 0, 2)} for d in rows]


@router.get("/developers/{did}")
def developer_detail(did: int, _: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    d = db.get(Developer, did)
    if not d:
        raise HTTPException(404, "没有这个开发者")
    now = utcnow()
    acc = db.scalar(select(Account).where(Account.developer_id == d.id))
    tokens = []
    if acc:
        for qp in db.scalars(
            select(QuotaPeriod).where(QuotaPeriod.account_id == acc.id).order_by(QuotaPeriod.period.desc()).limit(3)
        ):
            tokens.append(
                {
                    "period": qp.period,
                    "amount": qp.amount,
                    "billed": bool(qp.billed_at),
                    "settlement": qp.settlement.no if qp.settlement else None,
                }
            )
    bills = db.scalars(
        select(ProfitBill)
        .where(ProfitBill.kind == "developer", ProfitBill.developer_id == d.id)
        .order_by(ProfitBill.period.desc())
    )
    return {
        **dev_out(db, d, now),
        "listing_rows": [
            {"id": x.id, "no": x.no, "name": x.name, "status": x.status, "version": x.version, "paused": eco.paused(x)}
            for x in d.listings
        ],
        "violation_rows": [
            {
                "kind": v.kind,
                "name": rules.VIOLATIONS[v.kind][0],
                "points": v.points,
                "note": v.note,
                "actor": v.actor,
                "at": iso(v.at),
            }
            for v in reversed(d.violations)
        ],
        "bills": [
            {"id": b.id, "no": b.no, "period": b.period, "amount": b.amount, "gross": b.gross, "status": b.status}
            for b in bills
        ],
        "account": {"id": acc.id, "no": acc.no} if acc else None,
        "tokens": tokens,
        "events": events(db, "dev", d.id),
    }


class DevIn(BaseModel):
    name: str = Field(max_length=60)
    kind: str
    contact: str = Field(max_length=20)
    phone: str = Field("", max_length=20)


@router.post("/developers")
def register(body: DevIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)):
    d = eco.register(db, body.name, body.kind, body.contact, body.phone, f"{user.name}（代录）", utcnow())
    audit(db, user, MOD, "代录开发者", d.name)
    db.commit()
    return {"id": d.id}


class DevActIn(BaseModel):
    ok: bool = True
    note: str = Field("", max_length=300)
    cert_no: str = Field("", max_length=20)
    kind: str | None = None


DEV_ACTS = {
    "cert": "模拟提交认证材料",
    "review": "认证审核",
    "sign": "模拟签协议",
    "freeze": "冻结开发者",
    "unfreeze": "解冻开发者",
    "violate": "记违规",
}


@router.post("/developers/{did}/{act}")
def dev_act(
    did: int, act: str, body: DevActIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)
):
    d = db.get(Developer, did)
    if not d:
        raise HTTPException(404, "没有这个开发者")
    if act not in DEV_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    now = utcnow()
    if act == "cert":
        eco.submit_cert(db, d, body.cert_no, now)
    elif act == "review":
        eco.review(db, d, body.ok, body.note, user.name, now)
    elif act == "sign":
        eco.sign(db, d, now)
    elif act == "freeze":
        eco.freeze(db, d, body.note, body.kind or None, user.name, now)
    elif act == "unfreeze":
        eco.unfreeze(db, d, body.note, user.name, user.role, now)
    else:
        eco.violate(db, d, body.kind or "", body.note, user.name, now)
    audit(db, user, MOD, DEV_ACTS[act], d.name, body.note[:60])
    db.commit()
    return {"ok": True}


# ---------------- 上架 ----------------


def listing_out(db: Session, x: Listing, now) -> dict:
    ev = eco.gray_eval(db, x, now)
    names = {c.id: c.name for c in db.scalars(select(Community))}
    return {
        "id": x.id,
        "no": x.no,
        "name": x.name,
        "developer_id": x.developer_id,
        "developer": x.developer.name,
        "dev_frozen": x.developer.frozen,
        "category": x.category,
        "version": x.version,
        "roles": x.roles,
        "pricing": x.pricing,
        "price": x.price,
        "pricing_text": eco.pricing_text(x),
        "revenue_class": eco.revenue_class(x),
        "perms": x.perms,
        "model": x.model,
        "eval_score": x.eval_score,
        "checks": x.checks,
        "status": x.status,
        "stopped_at": x.stopped_at,
        "opinion": x.opinion,
        "paused": eco.paused(x),
        "gray_communities": [names.get(i, str(i)) for i in x.gray_communities],
        "serving": len(eco.serving_communities(db, x)),
        "handler": x.handler,
        "submitted_at": iso(x.submitted_at),
        "gray_at": iso(x.gray_at),
        "live_at": iso(x.live_at),
        "gray": ev,
    }


@router.get("/listings")
def listings(_: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    since = cn_date(now) - timedelta(days=30)
    calls = dict(
        db.execute(
            select(ListingDay.listing_id, func.sum(ListingDay.calls))
            .where(ListingDay.day >= since)
            .group_by(ListingDay.listing_id)
        ).all()
    )
    rows = db.scalars(select(Listing).order_by(Listing.submitted_at.desc()))
    return [{**listing_out(db, x, now), "calls_30d": calls.get(x.id, 0)} for x in rows]


@router.get("/listings/{lid}")
def listing_detail(lid: int, _: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    x = db.get(Listing, lid)
    if not x:
        raise HTTPException(404, "没有这个智能体")
    now = utcnow()
    daily = db.execute(
        select(ListingDay.day, func.sum(ListingDay.calls), func.sum(ListingDay.bad), func.sum(ListingDay.revenue))
        .where(ListingDay.listing_id == x.id)
        .group_by(ListingDay.day)
        .order_by(ListingDay.day.desc())
        .limit(30)
    ).all()
    return {
        **listing_out(db, x, now),
        "prompt": x.prompt,
        "samples": x.samples,
        "allowed": rules.CATEGORY_PERMS[x.category],
        "daily": [
            {"day": d.isoformat(), "calls": c, "bad": b, "revenue": round(r or 0, 2)} for d, c, b, r in reversed(daily)
        ],
        "events": events(db, "listing", x.id),
    }


class SubmitIn(BaseModel):
    developer_id: int
    name: str = Field(max_length=40)
    category: str
    roles: list[str]
    pricing: str
    price: float = 0
    perms: list[str]
    prompt: str = Field("", max_length=2000)
    samples: list[dict]
    eval_score: int = Field(85, ge=0, le=100)
    model: str = "qwen-plus"


@router.post("/listings")
def submit(body: SubmitIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)):
    """模拟开发者在门户提交上架申请"""
    run_tick(db)
    d = db.get(Developer, body.developer_id)
    if not d:
        raise HTTPException(404, "没有这个开发者")
    x = eco.submit(
        db,
        d,
        name=body.name,
        category=body.category,
        roles=body.roles,
        pricing=body.pricing,
        price=body.price,
        perms=body.perms,
        prompt=body.prompt,
        samples=body.samples,
        eval_score=body.eval_score,
        model=body.model,
        at=utcnow(),
    )
    audit(db, user, MOD, "模拟开发者提交上架", x.name, d.name)
    db.commit()
    return {"id": x.id, "no": x.no}


class ListingActIn(BaseModel):
    note: str = Field("", max_length=300)
    communities: list[int] = []
    violation: bool = False


LISTING_ACTS = {
    "scan": "立即自动检测",
    "approve": "审核通过进灰度",
    "reject": "驳回上架",
    "live": "正式上架",
    "off": "下架",
    "resubmit": "模拟开发者重新提交",
}


@router.post("/listings/{lid}/{act}")
def listing_act(
    lid: int, act: str, body: ListingActIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)
):
    x = db.get(Listing, lid)
    if not x:
        raise HTTPException(404, "没有这个智能体")
    if act not in LISTING_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    now = utcnow()
    out: dict = {"ok": True}
    if act == "scan":
        out["passed"] = eco.scan(db, x, now)
    elif act == "approve":
        eco.approve(db, x, body.communities, body.note, user.name, now)
    elif act == "reject":
        eco.reject(db, x, body.note, user.name, now)
    elif act == "live":
        eco.go_live(db, x, user.name, now)
    elif act == "off":
        eco.take_off(db, x, body.note, body.violation, user.name, now)
    else:
        out["fixed"] = eco.resubmit(db, x, now)
    audit(db, user, MOD, LISTING_ACTS[act], x.name, body.note[:60])
    db.commit()
    return out


# ---------------- 分成规则 ----------------


def rule_out(r: RevenueRule) -> dict:
    return {
        "id": r.id,
        "cls": r.cls,
        "version": r.version,
        "split": {k: getattr(r, k) for k in rules.RULE_PARTIES},
        "tier_over": r.tier_over,
        "tier_plus": r.tier_plus,
        "status": r.status,
        "effective_from": r.effective_from,
        "note": r.note,
        "opinion": r.opinion,
        "created_by": r.created_by,
        "created_at": iso(r.created_at),
        "notice_at": iso(r.notice_at),
        "text": eco.ratio_text(r),
    }


@router.get("/rules")
def rule_list(_: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    last = _last_period(now)
    rows = db.scalars(select(RevenueRule).order_by(RevenueRule.cls, RevenueRule.version.desc()))
    revenue = {c: eco.class_revenue(db, c, last) for c in rules.REVENUE_CLASSES}
    dev_paid = db.scalar(
        select(func.sum(ProfitBill.amount)).where(ProfitBill.kind == "developer", ProfitBill.period == last)
    )
    return {
        "rows": [rule_out(r) for r in rows],
        "revenue": revenue,
        "current": {
            c: (r.id if (r := eco.rule_for(db, c, current_period(now))) else None) for c in rules.REVENUE_CLASSES
        },
        "last_period": last,
        "dev_paid": round(dev_paid or 0, 2),
    }


@router.get("/rules/{rid}")
def rule_detail(rid: int, _: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    r = db.get(RevenueRule, rid)
    if not r:
        raise HTTPException(404, "没有这条规则")
    return {**rule_out(r), "events": events(db, "rule", r.id)}


class TrialIn(BaseModel):
    rule_id: int
    amount: float = Field(ge=0)


@router.post("/rules/trial")
def trial(body: TrialIn, _: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    """试算：一个开发者当月这类收入 amount 元，四方各分多少"""
    r = db.get(RevenueRule, body.rule_id)
    if not r:
        raise HTTPException(404, "没有这条规则")
    return eco.split(r, body.amount)


class DraftIn(BaseModel):
    cls: str
    split: dict[str, int]
    tier_over: float = 0
    tier_plus: int = 0
    note: str = Field(max_length=200)


@router.post("/rules")
def draft(body: DraftIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)):
    run_tick(db)
    r = eco.draft(db, body.cls, body.split, body.tier_over, body.tier_plus, body.note, user.name, utcnow())
    audit(db, user, MOD, "起草分成规则", f"{rules.REVENUE_CLASSES[r.cls]} v{r.version}", eco.ratio_text(r))
    db.commit()
    return {"id": r.id}


class RuleActIn(BaseModel):
    ok: bool = True
    note: str = Field("", max_length=300)


RULE_ACTS = {"legal": "提交法务审核", "review": "模拟法务审核"}


@router.post("/rules/{rid}/{act}")
def rule_act(
    rid: int, act: str, body: RuleActIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)
):
    r = db.get(RevenueRule, rid)
    if not r:
        raise HTTPException(404, "没有这条规则")
    if act not in RULE_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    now = utcnow()
    if act == "legal":
        eco.to_legal(db, r, user.name, now)
    else:
        eco.legal(db, r, body.ok, body.note, now)
    audit(db, user, MOD, RULE_ACTS[act], f"{rules.REVENUE_CLASSES[r.cls]} v{r.version}", body.note[:60])
    db.commit()
    return {"ok": True}


def summary(db: Session) -> dict:
    """全局看板用：待审核上架、可上架、待认证、冻结"""
    run_tick(db)
    now = utcnow()
    ls = db.scalars(select(Listing)).all()
    ds = db.scalars(select(Developer)).all()
    return {
        "review": sum(x.status == "review" for x in ls),
        "gray_ready": [x.name for x in ls if x.status == "gray" and eco.gray_eval(db, x, now)["ok"]],
        "verify": sum(d.stage == "verify" for d in ds),
        "frozen": sum(d.frozen for d in ds),
        "live": sum(x.status == "live" for x in ls),
        "developers": sum(d.stage == "ready" for d in ds),
        "rules_notice": db.scalar(select(func.count(RevenueRule.id)).where(RevenueRule.status == "notice")) or 0,
    }
