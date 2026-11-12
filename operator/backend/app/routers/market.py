"""产品运营 · 会员营销（会员 + 营销券）、活动策划（社区活动）。查之前先跑 run_tick（到点发券、活动开始结束、会员到期续费）。

商户优惠券（D-219）：周边好店的商户自己出钱发的满减券存在中台，这里经中台内部接口现取，只看不改。
"""

from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import market, qualify, rules
from ..db import get_db
from ..deps import audit, module
from ..fulfil import FlowError, period_range
from ..hub import Hub, get_hub
from ..models import (
    BizEvent,
    Community,
    Coupon,
    Event,
    Membership,
    Promo,
    Provider,
    Resident,
    ServiceOrder,
    Settlement,
    User,
)
from ..timeutil import cn_day_start, cn_today, iso, utcnow
from .growth import resident_out
from .service import events, run_tick

router = APIRouter(prefix="/api/market", tags=["market"])


@router.get("/options")
def options(_: User = Depends(module("products")), db: Session = Depends(get_db)):
    comms = list(db.scalars(select(Community).where(Community.active).order_by(Community.id)))
    provs = [p for p in db.scalars(select(Provider).order_by(Provider.id)) if qualify.onboarded(p)]
    return {
        "levels": rules.MEMBER_LEVELS,
        "member_sources": rules.MEMBER_SOURCES,
        "elder_age": rules.ELDER_AGE,
        "remind_days": rules.RENEW_REMIND_DAYS,
        "grace_days": rules.RENEW_GRACE_DAYS,
        "elder_party": rules.ELDER_SUBSIDY_PARTY,
        "promo_kinds": rules.PROMO_KINDS,
        "promo_status": rules.PROMO_STATUS,
        "promo_stages": rules.PROMO_STAGES,
        "audiences": rules.PROMO_AUDIENCES,
        "coupon_status": rules.COUPON_STATUS,
        "coupon_days": rules.COUPON_VALID_DAYS,
        "trial_days": rules.MEMBER_TRIAL_DAYS,
        "discount_by": rules.DISCOUNT_BY,
        "categories": rules.CATEGORIES,
        "event_status": rules.EVENT_STATUS,
        "event_stages": rules.EVENT_STAGES,
        "checklist": rules.EVENT_CHECKLIST,
        "signup_status": rules.SIGNUP_STATUS,
        "min_lead_days": rules.EVENT_MIN_LEAD_DAYS,
        "signup_close_hours": rules.EVENT_SIGNUP_CLOSE_HOURS,
        "communities": [{"id": c.id, "name": c.name} for c in comms],
        "providers": [
            {"id": p.id, "name": p.short, "category": p.category, "communities": sorted(qualify.coverage(p))}
            for p in provs
        ],
        "today": cn_today().isoformat(),
    }


# ======================= 会员 =======================


def seg_out(m: Membership) -> dict:
    return {
        "id": m.id,
        "level": m.level,
        "name": "金卡体验卡" if m.source == "trial" else rules.MEMBER_LEVELS[m.level]["name"],
        "source": m.source,
        "price": m.price,
        "start_on": m.start_on.isoformat(),
        "end_on": m.end_on.isoformat(),
        "auto_renew": m.auto_renew,
        "renew_fails": m.renew_fails,
        "reminded": m.reminded,
        "ended": m.ended,
        "created_at": iso(m.created_at),
    }


@router.get("/members")
def members(_: User = Depends(module("products")), db: Session = Depends(get_db)):
    """各等级人数、本月会员收入、近 7 天到期和续费、银发关怀垫付、最近的会员动态"""
    run_tick(db)
    today = cn_today()
    month = today.replace(day=1)
    live = list(db.scalars(select(Membership).where(Membership.start_on <= today, Membership.end_on >= today)))
    levels = {k: 0 for k in rules.MEMBER_LEVELS if k != "normal"}
    trial = 0
    for m in live:
        levels[m.level] += 1
        trial += m.source == "trial"
    total = db.scalar(select(func.count(Resident.id)).where(Resident.suspect == "")) or 0
    paid_now = levels["silver"] + levels["gold"]
    created = list(db.scalars(select(Membership).where(Membership.created_at >= cn_day_start(month))))
    revenue = round(sum(m.price for m in created if m.level in rules.PAID_LEVELS), 2)
    due = [
        m
        for m in live
        if m.level in rules.PAID_LEVELS
        and m.source != "trial"
        and not m.ended
        and (m.end_on - today).days < rules.RENEW_REMIND_DAYS
    ]
    renew = list(
        db.scalars(
            select(Membership).where(
                Membership.level.in_(rules.PAID_LEVELS),
                Membership.source != "trial",
                Membership.end_on >= today - timedelta(days=30),
                Membership.end_on < today,
            )
        )
    )
    start, end = period_range(f"{today:%Y-%m}")
    elder_orders = list(
        db.scalars(
            select(ServiceOrder).where(
                ServiceOrder.discount_by == "elder", ServiceOrder.status == "closed", ServiceOrder.closed_at >= start
            )
        )
    )
    claims = list(
        db.scalars(select(Settlement).where(Settlement.source.like("银发关怀服务补贴%")).order_by(Settlement.id))
    )
    log = db.scalars(select(BizEvent).where(BizEvent.kind == "member").order_by(BizEvent.at.desc()).limit(30))
    names = {r.id: r.name for r in db.scalars(select(Resident).where(Resident.id.in_({m.resident_id for m in due})))}
    return {
        "levels": levels,
        "trial": trial,
        "total": total,
        "paid_rate": round(paid_now / total, 4) if total else 0,
        "revenue_month": revenue,
        "new_month": sum(1 for m in created if m.source in ("buy", "upgrade") and m.level in rules.PAID_LEVELS),
        "due": [{**seg_out(m), "resident_id": m.resident_id, "resident": names.get(m.resident_id, "")} for m in due],
        "renew": {
            "ended": len(renew),
            "auto": sum(1 for m in renew if m.auto_renew),
            "renewed": sum(1 for m in renew if m.ended == "renewed"),
            "expired": sum(1 for m in renew if m.ended == "expired"),
            "grace": sum(1 for m in renew if not m.ended),
        },
        "elder_month": {
            "orders": len(elder_orders),
            "people": len({o.resident_id for o in elder_orders}),
            "amount": round(sum(o.discount for o in elder_orders), 2),
        },
        "claims": [
            {
                "id": s.id,
                "no": s.no,
                "period": s.period,
                "amount": s.system_amount,
                "status": s.status,
                "source": s.source,
            }
            for s in claims
        ],
        "log": [_member_log(db, e) for e in log],
    }


def _member_log(db: Session, e: BizEvent) -> dict:
    r = db.get(Resident, e.ref_id)
    return {
        "at": iso(e.at),
        "actor": e.actor,
        "action": e.action,
        "note": e.note,
        "resident_id": e.ref_id,
        "resident": r.name if r else "",
    }


@router.get("/members/{rid}")
def member_detail(rid: int, _: User = Depends(module("products")), db: Session = Depends(get_db)):
    run_tick(db)
    r = db.get(Resident, rid)
    if not r:
        raise HTTPException(404, "没有这个居民")
    today = cn_today()
    segs = db.scalars(select(Membership).where(Membership.resident_id == r.id).order_by(Membership.start_on))
    orders = db.scalars(
        select(ServiceOrder).where(ServiceOrder.resident_id == r.id).order_by(ServiceOrder.created_at.desc()).limit(20)
    )
    coupons = db.scalars(select(Coupon).where(Coupon.resident_id == r.id).order_by(Coupon.id.desc()).limit(20))
    return {
        **resident_out(r, today, market.level_of(db, r.id, today)),
        "segments": [seg_out(m) for m in segs],
        "orders": [
            {
                "id": o.id,
                "no": o.no,
                "service": o.service,
                "amount": o.amount,
                "discount": o.discount,
                "discount_note": o.discount_note,
                "status": o.status,
                "created_at": iso(o.created_at),
            }
            for o in orders
        ],
        "coupons": [
            {"id": c.id, "promo": c.promo.name, "status": c.status, "off": c.off, "issued_at": iso(c.issued_at)}
            for c in coupons
        ],
        "events": events(db, "member", r.id),
    }


class BuyIn(BaseModel):
    level: str
    auto_renew: bool = False


@router.post("/members/{rid}/buy")
def sim_buy(rid: int, body: BuyIn, user: User = Depends(module("products", write=True)), db: Session = Depends(get_db)):
    """（模拟居民）在居民端开通 / 续费 / 升级会员"""
    r = db.get(Resident, rid)
    if not r:
        raise HTTPException(404, "没有这个居民")
    m = market.buy(db, r, body.level, body.auto_renew, utcnow())
    audit(db, user, "products", "模拟居民开通会员", r.no, f"{rules.MEMBER_LEVELS[m.level]['name']} ¥{m.price:g}")
    db.commit()
    return {"id": m.id}


@router.post("/members/{rid}/elder")
def elder(rid: int, user: User = Depends(module("products", write=True)), db: Session = Depends(get_db)):
    r = db.get(Resident, rid)
    if not r:
        raise HTTPException(404, "没有这个居民")
    market.apply_elder(db, r, user.name, utcnow())
    audit(db, user, "products", "银发关怀审核通过", r.no)
    db.commit()
    return {"ok": True}


class RenewIn(BaseModel):
    on: bool


@router.post("/segments/{mid}/auto-renew")
def auto_renew(
    mid: int, body: RenewIn, user: User = Depends(module("products", write=True)), db: Session = Depends(get_db)
):
    m = db.get(Membership, mid)
    if not m:
        raise HTTPException(404, "没有这段会员期")
    market.set_auto_renew(db, m, body.on, user.name, utcnow())
    audit(db, user, "products", "改自动续费", f"会员期 #{m.id}", "开" if body.on else "关")
    db.commit()
    return {"ok": True}


# ======================= 营销券 =======================


def promo_out(db: Session, p: Promo, stats: bool = True) -> dict:
    return {
        "id": p.id,
        "no": p.no,
        "name": p.name,
        "kind": p.kind,
        "rule": market.promo_rule(p),
        "rate": p.rate,
        "max_off": p.max_off,
        "threshold": p.threshold,
        "cut": p.cut,
        "category": p.category,
        "audience": p.audience,
        "audience_name": rules.PROMO_AUDIENCES[p.audience].replace("某品类", p.audience_category or "某品类"),
        "community": p.community.name if p.community else "全部小区",
        "community_id": p.community_id,
        "budget": p.budget,
        "start_on": p.start_on.isoformat(),
        "end_on": p.end_on.isoformat(),
        "status": p.status,
        "estimate": p.estimate,
        "note": p.note,
        "opinion": p.opinion,
        "stop_reason": p.stop_reason,
        "review_note": p.review_note,
        "proposer": p.proposer,
        "decided_by": p.decided_by,
        "created_at": iso(p.created_at),
        "issued_at": iso(p.issued_at),
        "ended_at": iso(p.ended_at),
        "stats": market.promo_stats(db, p) if stats and p.status in ("redeem", "review", "done") else None,
    }


@router.get("/shop-coupons")
def shop_coupons(_: User = Depends(module("products")), hub: Hub = Depends(get_hub)):
    """周边好店商户发的券（D-219）：每种券的商户、门店、规则、日期、发了领了用了多少，用券的单实收、券花掉（商户出）。"""
    return hub.get("/shop/coupons")


@router.get("/promos")
def promos(_: User = Depends(module("products")), db: Session = Depends(get_db)):
    run_tick(db)
    return [promo_out(db, p) for p in db.scalars(select(Promo).order_by(Promo.id.desc()))]


@router.get("/promos/{pid}")
def promo_detail(pid: int, _: User = Depends(module("products")), db: Session = Depends(get_db)):
    run_tick(db)
    p = db.get(Promo, pid)
    if not p:
        raise HTTPException(404, "没有这个活动")
    by = dict(
        db.execute(
            select(Coupon.status, func.count(Coupon.id)).where(Coupon.promo_id == p.id).group_by(Coupon.status)
        ).all()
    )
    return {**promo_out(db, p), "coupons": by, "events": events(db, "promo", p.id)}


class PromoIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    kind: str
    audience: str
    audience_category: str = ""
    category: str = ""
    community_id: int | None = None
    rate: float = 0
    max_off: float = 0
    threshold: float = 0
    cut: float = 0
    budget: float
    start_on: date
    end_on: date
    note: str = Field("", max_length=500)

    def kw(self) -> dict:
        d = self.model_dump()
        d["audience_key"] = d.pop("audience")
        return d


@router.post("/promos/estimate")
def promo_estimate(body: PromoIn, _: User = Depends(module("products")), db: Session = Depends(get_db)):
    """填表时预估（不保存）：圈多少人、按历史领用率花多少钱"""
    d = body.model_dump()
    d["rate"] = d["rate"] if body.kind == "discount" else 0
    p = Promo(**{k: v for k, v in d.items() if k != "note"})
    if p.audience not in rules.PROMO_AUDIENCES or p.kind not in rules.PROMO_KINDS:
        raise FlowError("选券的类型和受众")
    return market.estimate(db, p, cn_today())


@router.post("/promos")
def create_promo(body: PromoIn, user: User = Depends(module("products", write=True)), db: Session = Depends(get_db)):
    p = market.create_promo(db, actor=user.name, at=utcnow(), **body.kw())
    audit(db, user, "products", "新建营销活动", p.no, f"{p.name} · {market.promo_rule(p)}")
    db.commit()
    return {"id": p.id}


class DecideIn(BaseModel):
    ok: bool = True
    note: str = Field("", max_length=500)


@router.post("/promos/{pid}/{act}")
def promo_act(
    pid: int,
    act: str,
    body: DecideIn,
    user: User = Depends(module("products", write=True)),
    db: Session = Depends(get_db),
):
    p = db.get(Promo, pid)
    if not p:
        raise HTTPException(404, "没有这个活动")
    now = utcnow()
    if act == "submit":
        market.submit_promo(db, p, user.name, now)
    elif act == "decide":
        market.decide_promo(db, p, body.ok, body.note, user.name, user.role, now)
    elif act == "stop":
        market.stop_promo(db, p, body.note, user.name, now)
    elif act == "review":
        market.review_promo(db, p, body.note, user.name, now)
    else:
        raise HTTPException(404, "没有这个操作")
    names = {
        "submit": "提交审批",
        "decide": "审批通过" if body.ok else "审批驳回",
        "stop": "提前结束",
        "review": "复盘",
    }
    audit(db, user, "products", f"营销活动{names[act]}", p.no, body.note)
    db.commit()
    return {"ok": True}


# ======================= 社区活动 =======================


def event_out(db: Session, e: Event) -> dict:
    provs = {p.id: p.short for p in db.scalars(select(Provider).where(Provider.id.in_(e.partners or [-1])))}
    return {
        "id": e.id,
        "no": e.no,
        "name": e.name,
        "community": e.community.name,
        "community_id": e.community_id,
        "place": e.place,
        "start_at": iso(e.start_at),
        "end_at": iso(e.end_at),
        "signup_close": iso(market.signup_close(e)),
        "capacity": e.capacity,
        "budget": e.budget,
        "spent": e.spent,
        "partners": [{"id": i, "name": provs.get(i, "")} for i in e.partners],
        "checklist": e.checklist,
        "status": e.status,
        "channel": e.channel.code if e.channel else None,
        "note": e.note,
        "opinion": e.opinion,
        "summary": e.summary,
        "cancel_reason": e.cancel_reason,
        "created_by": e.created_by,
        "created_at": iso(e.created_at),
        "stats": market.event_stats(db, e),
    }


@router.get("/events")
def event_list(_: User = Depends(module("products")), db: Session = Depends(get_db)):
    run_tick(db)
    return [event_out(db, e) for e in db.scalars(select(Event).order_by(Event.start_at.desc()))]


@router.get("/events/{eid}")
def event_detail(eid: int, _: User = Depends(module("products")), db: Session = Depends(get_db)):
    run_tick(db)
    e = db.get(Event, eid)
    if not e:
        raise HTTPException(404, "没有这个活动")
    return {
        **event_out(db, e),
        "signups": [
            {
                "id": s.id,
                "resident": s.resident.name,
                "house": s.resident.house,
                "status": s.status,
                "signed_at": iso(s.signed_at),
                "arrived_at": iso(s.arrived_at),
            }
            for s in e.signups
        ],
        "events": events(db, "event", e.id),
    }


class EventIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    community_id: int
    place: str = Field(min_length=1, max_length=60)
    start_at: datetime
    end_at: datetime
    capacity: int
    budget: float = 0
    partners: list[int] = []
    note: str = Field("", max_length=500)


def _utc(t: datetime) -> datetime:
    """前端传带时区的时间（ISO），库里存不带时区的 UTC"""
    return t.astimezone(UTC).replace(tzinfo=None) if t.tzinfo else t


@router.post("/events")
def create_event(body: EventIn, user: User = Depends(module("products", write=True)), db: Session = Depends(get_db)):
    d = body.model_dump()
    d["start_at"], d["end_at"] = _utc(body.start_at), _utc(body.end_at)
    e = market.create_event(db, actor=user.name, at=utcnow(), **d)
    audit(db, user, "products", "新建社区活动", e.no, e.name)
    db.commit()
    return {"id": e.id}


class EventAct(BaseModel):
    ok: bool = True
    note: str = Field("", max_length=500)
    key: str = ""
    done: bool = True
    spent: float = 0


@router.post("/events/{eid}/{act}")
def event_act(
    eid: int,
    act: str,
    body: EventAct,
    user: User = Depends(module("products", write=True)),
    db: Session = Depends(get_db),
):
    e = db.get(Event, eid)
    if not e:
        raise HTTPException(404, "没有这个活动")
    now = utcnow()
    if act == "submit":
        market.submit_event(db, e, user.name, now)
    elif act == "decide":
        market.decide_event(db, e, body.ok, body.note, user.name, user.role, now)
    elif act == "check":
        market.check_item(db, e, body.key, body.done, user.name, now)
    elif act == "open":
        market.open_signup(db, e, user.name, now)
    elif act == "cancel":
        market.cancel_event(db, e, body.note, user.name, now)
    elif act == "finish":
        market.finish_event(db, e, body.spent, body.note, user.name, now)
    else:
        raise HTTPException(404, "没有这个操作")
    names = {
        "submit": "提交审批",
        "decide": "审批通过" if body.ok else "审批驳回",
        "check": "勾选准备清单",
        "open": "开放报名",
        "cancel": "取消",
        "finish": "复盘",
    }
    audit(db, user, "products", f"社区活动{names[act]}", e.no, body.note or body.key)
    db.commit()
    return {"ok": True}


def summary(db: Session) -> dict:
    """全局看板用：付费会员、要处理的营销券和活动、回访"""
    from ..models import Revisit, Survey

    today = cn_today()
    live = db.scalars(select(Membership.level).where(Membership.start_on <= today, Membership.end_on >= today)).all()
    promos = db.scalars(select(Promo.status)).all()
    evs = db.scalars(select(Event.status)).all()
    now = utcnow()
    open_v = db.scalars(select(Revisit).where(Revisit.status == "new")).all()
    since = cn_day_start(today - timedelta(days=29))
    scores = db.scalars(select(Survey.score).where(Survey.answered_at >= since, Survey.score.is_not(None))).all()
    return {
        "paid": sum(lv in rules.PAID_LEVELS for lv in live),
        "promo_approve": promos.count("approve"),
        "promo_review": promos.count("review"),
        "promo_live": promos.count("redeem"),
        "event_approve": evs.count("approve"),
        "event_review": evs.count("review"),
        "event_live": sum(s in ("warm", "signup", "live") for s in evs),
        "revisit_open": len(open_v),
        "revisit_late": sum(v.due_at < now for v in open_v),
        "sat30": round(sum(scores) / len(scores), 2) if scores else None,
    }
