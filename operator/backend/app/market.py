"""会员、营销券、社区活动。

- 会员：银卡月卡 / 金卡年卡要先实名；银卡升金卡按剩余价值补差价；到期前 7 天提醒，开了自动续费的到期次日扣款，
  失败宽限 3 天每天重试，还失败就到期。银发关怀：75 岁以上已实名，民政补贴，折扣由平台垫付、月底向民政申领。
- 营销券：策划（按受众真实筛人、按同类已复盘活动的实际领取率 / 使用率估算）→ 管理员审批 → 开始日推送 →
  领券核销（和会员折扣不叠加，取优惠大的）→ 预算用完提前停 / 到结束日 → 复盘。
- 社区活动：策划 → 审批（生成活动渠道码）→ 预热（准备清单必填项做完）→ 报名（满员候补，取消自动递补）→
  进行（签到、现场扫码注册）→ 复盘（到场居民评价，填实际花费和总结）。

居民领券、报名、买会员、自动续费扣款结果这些发生在居民端 / 支付侧，按天模拟（simulate_day）；
到点的状态流转（发券、到期、活动开始结束）在 transitions 里按发生时间补记，和 growth 一样由 tick 推进。
"""

import random
from datetime import date, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import growth, qualify, rules
from .fulfil import FlowError, log, period_range
from .models import (
    Community,
    Coupon,
    Event,
    EventSignup,
    Membership,
    Promo,
    Provider,
    Resident,
    ServiceOrder,
    Settlement,
)
from .services import get_setting, set_setting
from .timeutil import CN, cn_date, cn_day_start

SIM = "居民（模拟）"
RANK = {"normal": 0, "silver": 1, "gold": 2}


# ======================= 会员 =======================


def segments(db: Session, resident_id: int, on: date) -> list[Membership]:
    """今天落在哪几段会员期里（付费会员和银发关怀可以同时有）"""
    return list(
        db.scalars(
            select(Membership).where(
                Membership.resident_id == resident_id, Membership.start_on <= on, Membership.end_on >= on
            )
        )
    )


def paid_segment(db: Session, resident_id: int, on: date) -> Membership | None:
    return next((m for m in segments(db, resident_id, on) if m.level in rules.PAID_LEVELS), None)


def level_of(db: Session, resident_id: int, on: date) -> str:
    m = paid_segment(db, resident_id, on)
    return m.level if m else "normal"


def seg_name(m: Membership) -> str:
    return "金卡体验卡" if m.source == "trial" else rules.MEMBER_LEVELS[m.level]["name"]


def _new_seg(db: Session, r: Resident, level: str, source: str, price: float, start: date, at: datetime, **kw):
    days = rules.MEMBER_TRIAL_DAYS if source == "trial" else rules.MEMBER_LEVELS[level]["days"]
    m = Membership(
        resident_id=r.id,
        level=level,
        source=source,
        price=round(price, 2),
        start_on=start,
        end_on=start + timedelta(days=days - 1),
        created_at=at,
        **kw,
    )
    db.add(m)
    db.flush()
    return m


def buy(db: Session, r: Resident, level: str, auto_renew: bool, at: datetime, actor: str = SIM) -> Membership:
    """买银卡 / 金卡。同等级在有效期内再买 = 续期（接在后面）；银卡（含体验卡）升金卡按剩余价值补差价，今天起算。"""
    if level not in rules.PAID_LEVELS:
        raise FlowError("只能买银卡、金卡")
    if not r.verified_at or r.verified_at > at:
        raise FlowError("先实名才能开通会员")
    on = cn_date(at)
    cur = paid_segment(db, r.id, on)
    price = rules.MEMBER_LEVELS[level]["price"]
    name = rules.MEMBER_LEVELS[level]["name"]
    if cur and RANK[cur.level] > RANK[level]:
        raise FlowError(f"{seg_name(cur)}有效期内不能买{name}")
    if cur and cur.level == level and cur.source != "trial":
        # 续期：接在已排好的最后一段后面
        last = db.scalar(
            select(Membership)
            .where(Membership.resident_id == r.id, Membership.level == level, Membership.end_on >= on)
            .order_by(Membership.end_on.desc())
            .limit(1)
        )
        last.ended = last.ended or "renewed"
        m = _new_seg(db, r, level, "buy", price, last.end_on + timedelta(days=1), at, auto_renew=auto_renew)
        log(db, "member", r.id, actor, f"续费{name}", f"¥{price:g}，{m.start_on} 起到 {m.end_on}", at)
        return m
    if cur:
        # 升级（或体验卡转正）：旧的剩余天数折成钱抵扣，旧段截到昨天
        total = (cur.end_on - cur.start_on).days + 1
        left = (cur.end_on - on).days + 1
        credit = round(cur.price * left / total, 2)
        cur.end_on, cur.ended = on - timedelta(days=1), "upgraded"
        m = _new_seg(db, r, level, "upgrade", max(0.0, price - credit), on, at, auto_renew=auto_renew)
        note = f"{seg_name(cur)}剩 {left} 天折 ¥{credit:g}，补差 ¥{m.price:g}" if credit else f"实付 ¥{m.price:g}"
        log(db, "member", r.id, actor, f"{seg_name(cur)}升级{name}", note, at)
        return m
    m = _new_seg(db, r, level, "buy", price, on, at, auto_renew=auto_renew)
    log(db, "member", r.id, actor, f"开通{name}", f"¥{price:g}{'，开了自动续费' if auto_renew else ''}", at)
    return m


def start_trial(db: Session, r: Resident, promo: Promo, at: datetime, actor: str = SIM) -> Membership:
    on = cn_date(at)
    cur = paid_segment(db, r.id, on)
    if cur and cur.level == "gold":
        raise FlowError("已经是金卡会员，不用体验卡")
    if cur:
        cur.end_on, cur.ended = on - timedelta(days=1), "upgraded"
    m = _new_seg(db, r, "gold", "trial", 0, on, at, promo_id=promo.id)
    log(db, "member", r.id, actor, "领取金卡体验卡", f"{promo.name}，{m.start_on} 起 {rules.MEMBER_TRIAL_DAYS} 天", at)
    return m


def set_auto_renew(db: Session, m: Membership, on: bool, actor: str, at: datetime) -> None:
    if m.level not in rules.PAID_LEVELS or m.source == "trial":
        raise FlowError("体验卡、银发关怀没有自动续费")
    if m.ended:
        raise FlowError("这段会员期已经结束或已续上")
    m.auto_renew = on
    log(db, "member", m.resident_id, actor, "开启自动续费" if on else "关闭自动续费", "", at)


def apply_elder(db: Session, r: Resident, actor: str, at: datetime) -> Membership:
    """银发关怀：75 岁以上、已实名；一年一审"""
    on = cn_date(at)
    if not r.verified_at or r.verified_at > at:
        raise FlowError("先实名才能申请银发关怀")
    years = growth.age(r, on)
    if years is None:
        raise FlowError("不知道这位居民的年龄：居民端的居民要先在物业后台登记老人档案")
    if years < rules.ELDER_AGE:
        raise FlowError(f"银发关怀要 {rules.ELDER_AGE} 岁以上，这位居民 {years} 岁")
    if any(m.level == "elder" for m in segments(db, r.id, on)):
        raise FlowError("银发关怀还在有效期内")
    m = _new_seg(db, r, "elder", "subsidy", 0, on, at)
    log(db, "member", r.id, actor, "银发关怀审核通过", f"实名年龄 {years} 岁，{m.start_on} 起一年", at)
    return m


def member_discount(db: Session, resident_id: int, category: str, price: float, on: date) -> tuple[float, str, str]:
    """会员能省多少：(优惠金额, 说明, 来源 member / trial / elder)，几段里取最优"""
    best = (0.0, "", "")
    for m in segments(db, resident_id, on):
        lv = rules.MEMBER_LEVELS[m.level]
        if lv["categories"] and category not in lv["categories"]:
            continue
        off = round(price * (1 - lv["discount"]), 2)
        if off > best[0]:
            by = "trial" if m.source == "trial" else "elder" if m.level == "elder" else "member"
            best = (off, f"{seg_name(m)} {lv['discount'] * 10:g} 折", by)
    return best


def renew_day(db: Session, today: date) -> int:
    """到期前 7 天提醒；到期后开了自动续费的每天扣一次款，宽限 3 天；没开的直接到期。
    第 k 次重试只在到期后第 k 天做，同一天重复调用不会重复扣款。"""
    n = 0
    remind = db.scalars(
        select(Membership).where(
            Membership.level.in_(rules.PAID_LEVELS),
            Membership.source != "trial",
            Membership.ended == "",
            Membership.reminded.is_(False),
            Membership.end_on <= today + timedelta(days=rules.RENEW_REMIND_DAYS),
            Membership.end_on >= today,
        )
    )
    for m in remind:
        m.reminded = True
        at = cn_day_start(max(today, m.end_on - timedelta(days=rules.RENEW_REMIND_DAYS))) + timedelta(hours=10)
        how = "到期次日自动扣款" if m.auto_renew else "没开自动续费，到期后恢复普通会员"
        log(db, "member", m.resident_id, "系统", "到期提醒", f"{seg_name(m)} {m.end_on} 到期；{how}", at)
        n += 1
    due = db.scalars(select(Membership).where(Membership.ended == "", Membership.end_on < today))
    for m in due:
        if m.level == "elder":
            m.ended = "expired"
            continue
        if m.source == "trial" or not m.auto_renew:
            m.ended = "expired"
            at = cn_day_start(m.end_on + timedelta(days=1))
            log(db, "member", m.resident_id, "系统", f"{seg_name(m)}到期", "恢复普通会员", at)
            n += 1
            continue
        k = (today - m.end_on).days  # 到期后第几天
        if k <= m.renew_fails:
            continue  # 今天已经扣过
        while m.renew_fails < min(k, rules.RENEW_GRACE_DAYS + 1) and not m.ended:
            d = m.end_on + timedelta(days=m.renew_fails + 1)
            at = cn_day_start(d) + timedelta(hours=9)
            ok = random.Random(f"renew-{m.id}-{d}").random() < rules.RENEW_SUCCESS
            if ok:
                m.ended = "renewed"
                r = db.get(Resident, m.resident_id)
                price = rules.MEMBER_LEVELS[m.level]["price"]
                new = _new_seg(db, r, m.level, "renew", price, d, at, auto_renew=True)
                gap = f"，断档 {m.renew_fails} 天" if m.renew_fails else ""
                log(db, "member", r.id, "系统", "自动续费成功", f"¥{price:g}，到 {new.end_on}{gap}", at)
            else:
                m.renew_fails += 1
                last = m.renew_fails > rules.RENEW_GRACE_DAYS
                if last:
                    m.ended = "expired"
                note = "宽限期用完，会员到期" if last else f"宽限期内明天再试（第 {m.renew_fails} 次失败）"
                log(db, "member", m.resident_id, "系统", "自动续费扣款失败", f"余额不足；{note}", at)
            n += 1
    return n


def elder_subsidy(db: Session, period: str, at: datetime) -> Settlement | None:
    """银发关怀上月的折扣由平台垫付，月初向民政局出应收单申领（一个账期一张）"""
    source = f"银发关怀服务补贴 {period}"
    if db.scalar(select(Settlement.id).where(Settlement.period == period, Settlement.source.like(f"{source}%"))):
        return None
    start, end = period_range(period)
    rows = list(
        db.scalars(
            select(ServiceOrder).where(
                ServiceOrder.status == "closed",
                ServiceOrder.discount_by == "elder",
                ServiceOrder.closed_at >= start,
                ServiceOrder.closed_at < end,
            )
        )
    )
    if not rows:
        return None
    from . import money  # money 依赖 growth，这里只在出单时用

    total = round(sum(o.discount for o in rows), 2)
    people = len({o.resident_id for o in rows})
    s = Settlement(
        no=money._settle_no(db, period),
        period=period,
        direction="in",
        party=rules.ELDER_SUBSIDY_PARTY,
        source=f"{source} · {people} 位老人 {len(rows)} 单",
        system_amount=total,
        created_at=at,
    )
    db.add(s)
    db.flush()
    log(db, "settle", s.id, "系统", "生成结算单", f"银发关怀折扣平台已垫付 ¥{total:g}，向民政申领", at)
    return s


# ======================= 营销券 =======================


def _promo_no(db: Session, at: datetime) -> str:
    day = (at + CN).strftime("%y%m%d")
    n = db.scalar(select(func.count(Promo.id)).where(Promo.no.like(f"YX-{day}-%"))) or 0
    return f"YX-{day}-{n + 1:02d}"


def _bound(db: Session, community_id: int | None, on: date) -> list[Resident]:
    stmt = select(Resident).where(
        Resident.bound_at.is_not(None), Resident.bound_at < cn_day_start(on + timedelta(days=1)), Resident.suspect == ""
    )
    if community_id:
        stmt = stmt.where(Resident.community_id == community_id)
    return list(db.scalars(stmt))


def audience(db: Session, p: Promo, on: date) -> list[Resident]:
    """按受众条件真实筛人（只发给已绑定房屋的居民）"""
    rows = _bound(db, p.community_id, on)
    ids = [r.id for r in rows]
    if not ids:
        return []
    segs: dict[int, list[Membership]] = {}
    for m in db.scalars(
        select(Membership).where(Membership.resident_id.in_(ids), Membership.start_on <= on, Membership.end_on >= on)
    ):
        segs.setdefault(m.resident_id, []).append(m)

    def paid(r: Resident) -> Membership | None:
        return next((m for m in segs.get(r.id, []) if m.level in rules.PAID_LEVELS), None)

    a = p.audience
    if a == "new_no_order":
        out = [r for r in rows if not r.first_order_at and (on - cn_date(r.registered_at)).days <= 30]
    elif a == "category_90d":
        since = cn_day_start(on - timedelta(days=90))
        who = set(
            db.scalars(
                select(ServiceOrder.resident_id).where(
                    ServiceOrder.category == p.audience_category,
                    ServiceOrder.status == "closed",
                    ServiceOrder.closed_at >= since,
                )
            )
        )
        out = [r for r in rows if r.id in who]
    elif a == "members":
        out = [r for r in rows if paid(r) and paid(r).source != "trial"]
    elif a == "silver":
        out = [r for r in rows if paid(r) and paid(r).level == "silver"]
    elif a == "gold_expiring":
        out = [
            r
            for r in rows
            if paid(r) and paid(r).level == "gold" and paid(r).source != "trial" and (paid(r).end_on - on).days <= 30
        ]
    elif a == "dormant":
        out = [r for r in rows if not growth.active_between(r, on - timedelta(days=rules.DORMANT_DAYS), on)]
    elif a == "elder":
        out = [r for r in rows if any(m.level == "elder" for m in segs.get(r.id, []))]
    else:
        out = rows
    if p.kind == "trial":
        out = [r for r in out if not (paid(r) and paid(r).level == "gold")]
    return out


def _avg_amount(db: Session, category: str, on: date) -> float:
    since = cn_day_start(on - timedelta(days=90))
    stmt = select(func.avg(ServiceOrder.amount)).where(ServiceOrder.status == "closed", ServiceOrder.closed_at >= since)
    if category:
        stmt = stmt.where(ServiceOrder.category == category)
    return round(db.scalar(stmt) or 100.0, 1)


def coupon_off(p: Promo, price: float) -> float:
    """这张券用在这个价钱上能减多少（不满门槛是 0）"""
    if p.kind == "discount":
        return round(min(price * (1 - p.rate), p.max_off or price), 2)
    if p.kind == "cut":
        return p.cut if price >= p.threshold else 0.0
    return 0.0


def estimate(db: Session, p: Promo, on: date) -> dict:
    """按受众人数和同类券的历史表现估算：发多少、领多少、用多少、花多少、带来多少流水"""
    n = len(audience(db, p, on))
    past = [x for x in db.scalars(select(Promo).where(Promo.kind == p.kind, Promo.status == "done")) if x.id != p.id]
    stats = [promo_stats(db, x) for x in past]
    stats = [s for s in stats if s["pushed"]]
    if stats:
        claim = round(sum(s["claim_rate"] for s in stats) / len(stats), 3)
        use = round(sum(s["use_rate"] for s in stats) / len(stats), 3)
        basis = f"按 {len(stats)} 场已复盘的{rules.PROMO_KINDS[p.kind]}实际领取率、使用率"
    else:
        claim, use = rules.PROMO_DEFAULT_RATES[p.kind]
        basis = f"还没有复盘过的{rules.PROMO_KINDS[p.kind]}，按经验值"
    avg = _avg_amount(db, p.category, on)
    uses = round(n * claim * use)
    if p.kind == "trial":
        per = round(avg * (1 - rules.MEMBER_LEVELS["gold"]["discount"]), 2)  # 体验期按约 1 单的 9 折算
    else:
        per = coupon_off(p, max(avg, p.threshold))
    cost = round(uses * per, 2)
    return {
        "audience": n,
        "claim_rate": claim,
        "use_rate": use,
        "basis": basis,
        "uses": uses,
        "avg_order": avg,
        "per_use": per,
        "cost": cost,
        "gmv": round(uses * max(avg, p.threshold), 2),
        "over_budget": cost > p.budget,
    }


def create_promo(
    db: Session,
    *,
    name: str,
    kind: str,
    audience_key: str,
    budget: float,
    start_on: date,
    end_on: date,
    actor: str,
    at: datetime,
    rate: float = 0,
    max_off: float = 0,
    threshold: float = 0,
    cut: float = 0,
    category: str = "",
    audience_category: str = "",
    community_id: int | None = None,
    note: str = "",
) -> Promo:
    if kind not in rules.PROMO_KINDS:
        raise FlowError("券的类型不对")
    if audience_key not in rules.PROMO_AUDIENCES:
        raise FlowError("受众不对")
    if not name.strip():
        raise FlowError("填活动名称")
    if kind == "discount" and not (0.5 <= rate <= 0.95 and max_off > 0):
        raise FlowError("折扣券要填 5～9.5 折和最多减多少")
    if kind == "cut" and not (0 < cut < threshold):
        raise FlowError("满减券要填门槛和减多少，减的要小于门槛")
    if category and category not in rules.CATEGORIES:
        raise FlowError("品类不对")
    if audience_key == "category_90d" and audience_category not in rules.CATEGORIES:
        raise FlowError("选按哪个品类圈人")
    if community_id and not db.get(Community, community_id):
        raise FlowError("没有这个小区")
    if budget <= 0:
        raise FlowError("预算要大于 0")
    if start_on <= cn_date(at):
        raise FlowError("开始日期最早是明天（要留出审批时间）")
    if not start_on <= end_on <= start_on + timedelta(days=60):
        raise FlowError("结束日期要在开始日期之后，活动最长 60 天")
    p = Promo(
        no=_promo_no(db, at),
        name=name.strip(),
        kind=kind,
        rate=rate if kind == "discount" else 0,
        max_off=max_off if kind == "discount" else 0,
        threshold=threshold if kind == "cut" else 0,
        cut=cut if kind == "cut" else 0,
        category=category,
        audience=audience_key,
        audience_category=audience_category if audience_key == "category_90d" else "",
        community_id=community_id,
        budget=round(budget, 2),
        start_on=start_on,
        end_on=end_on,
        note=note.strip(),
        proposer=actor,
        created_at=at,
    )
    db.add(p)
    db.flush()
    p.estimate = estimate(db, p, cn_date(at))
    log(db, "promo", p.id, actor, "新建策划", f"{promo_rule(p)} · 圈到 {p.estimate['audience']} 人", at)
    return p


def promo_rule(p: Promo) -> str:
    scope = p.category or "全品类"
    if p.kind == "discount":
        return f"{scope} {p.rate * 10:g} 折，最多减 ¥{p.max_off:g}"
    if p.kind == "cut":
        return f"{scope} 满 ¥{p.threshold:g} 减 ¥{p.cut:g}"
    return f"金卡体验卡 {rules.MEMBER_TRIAL_DAYS} 天"


def _need(obj, names: dict, *status: str) -> None:
    if obj.status not in status:
        allowed = "、".join(names[s] for s in status)
        raise FlowError(f"现在是「{names[obj.status]}」，只有「{allowed}」才能这样操作")


def submit_promo(db: Session, p: Promo, actor: str, at: datetime) -> None:
    _need(p, rules.PROMO_STATUS, "plan")
    if p.start_on <= cn_date(at):
        raise FlowError("开始日期已经过了，改期后再提交")
    p.estimate = estimate(db, p, cn_date(at))
    if not p.estimate["audience"]:
        raise FlowError("按这个受众一个人都圈不到，换个条件")
    p.status = "approve"
    e = p.estimate
    log(db, "promo", p.id, actor, "提交审批", f"预计核销 {e['uses']} 张、花 ¥{e['cost']:g}（预算 ¥{p.budget:g}）", at)


def decide_promo(db: Session, p: Promo, ok: bool, opinion: str, actor: str, role: str, at: datetime) -> None:
    _need(p, rules.PROMO_STATUS, "approve")
    if role not in rules.PROMO_APPROVER_ROLES:
        raise FlowError("营销活动要管理员审批")
    if not ok and not opinion.strip():
        raise FlowError("驳回要写意见")
    p.opinion, p.decided_by = opinion.strip(), actor
    if ok:
        p.status = "issue"
        log(db, "promo", p.id, actor, "审批通过", f"{p.start_on} 推送给受众；{opinion}".rstrip("；"), at)
    else:
        p.status = "rejected"
        log(db, "promo", p.id, actor, "驳回", opinion, at)


def issue(db: Session, p: Promo, at: datetime) -> int:
    """开始日推送：按当天的受众发券"""
    _need(p, rules.PROMO_STATUS, "issue")
    people = audience(db, p, cn_date(at))
    for r in people:
        db.add(Coupon(promo_id=p.id, resident_id=r.id, issued_at=at))
    p.status, p.issued_at = "redeem", at
    log(db, "promo", p.id, "系统", "推送", f"按当天受众发出 {len(people)} 张（App 消息 + 短信）", at)
    return len(people)


def claim(db: Session, c: Coupon, at: datetime, actor: str = SIM) -> None:
    """居民领券；体验卡领了直接开通 30 天金卡"""
    if c.status != "issued":
        raise FlowError("这张券已领过或已失效")
    p = c.promo
    if p.status != "redeem":
        raise FlowError("活动已结束")
    c.status, c.claimed_at = "claimed", at
    end = cn_day_start(p.end_on + timedelta(days=1))
    c.expire_at = min(at + timedelta(days=rules.COUPON_VALID_DAYS), end)
    if p.kind == "trial":
        r = db.get(Resident, c.resident_id)
        start_trial(db, r, p, at, actor)
        c.expire_at = cn_day_start(cn_date(at) + timedelta(days=rules.MEMBER_TRIAL_DAYS))


def spent(db: Session, p: Promo) -> float:
    """已花掉的：用了这场券的订单（没取消的）减掉的钱"""
    return round(
        db.scalar(
            select(func.coalesce(func.sum(ServiceOrder.discount), 0))
            .join(Coupon, Coupon.id == ServiceOrder.coupon_id)
            .where(Coupon.promo_id == p.id, ServiceOrder.status != "cancelled")
        )
        or 0,
        2,
    )


def best_offer(db: Session, r: Resident, category: str, price: float, at: datetime) -> dict:
    """下单时的优惠：会员折扣和券不叠加，取省得多的。返回 {off, note, by, coupon}"""
    on = cn_date(at)
    off, note, by = member_discount(db, r.id, category, price, on)
    best = {"off": off, "note": note, "by": by, "coupon": None}
    if by == "trial":
        best["coupon"] = db.scalar(
            select(Coupon)
            .join(Membership, Membership.promo_id == Coupon.promo_id)
            .where(Coupon.resident_id == r.id, Membership.resident_id == r.id, Membership.source == "trial")
            .where(Membership.start_on <= on, Membership.end_on >= on)
            .limit(1)
        )
    rows = db.scalars(
        select(Coupon)
        .join(Promo)
        .where(
            Coupon.resident_id == r.id,
            Coupon.status == "claimed",
            Coupon.expire_at > at,
            Promo.status == "redeem",
            Promo.kind != "trial",
            or_(Promo.category == "", Promo.category == category),
        )
    )
    for c in rows:
        x = coupon_off(c.promo, price)
        if x > best["off"] and spent(db, c.promo) + x <= c.promo.budget:
            best = {"off": x, "note": f"{c.promo.name}（{promo_rule(c.promo)}）", "by": "coupon", "coupon": c}
    return best


def apply_offer(db: Session, o: ServiceOrder, r: Resident, at: datetime) -> None:
    """下单时算优惠、占用券；预算剩下的不够再核销一张，提前停券"""
    b = best_offer(db, r, o.category, o.amount, at)
    if not b["off"]:
        return
    o.discount, o.discount_note, o.discount_by = b["off"], b["note"][:60], b["by"]
    c = b["coupon"]
    if not c:
        return
    o.coupon_id = c.id
    if b["by"] != "coupon":
        return
    c.status, c.used_at, c.order_id, c.off = "used", at, o.id, b["off"]
    p = c.promo
    if p.budget - spent(db, p) < b["off"]:
        stop_promo(db, p, "预算用完提前结束", "系统", at)


def on_order_cancelled(db: Session, o: ServiceOrder, at: datetime) -> None:
    """订单取消：券退回（活动还在、券没过期才能再用，否则作废）"""
    if not o.coupon_id or o.discount_by != "coupon":
        return
    c = db.get(Coupon, o.coupon_id)
    if c.order_id != o.id:
        return
    ok = c.promo.status == "redeem" and c.expire_at and c.expire_at > at
    c.status, c.used_at, c.order_id, c.off = ("claimed" if ok else "void"), None, None, 0
    log(db, "promo", c.promo_id, "系统", "订单取消，券退回" if ok else "订单取消，券作废", f"服务单 {o.no}", at)


def stop_promo(db: Session, p: Promo, reason: str, actor: str, at: datetime) -> None:
    """提前结束：没用的券作废，进待复盘"""
    _need(p, rules.PROMO_STATUS, "redeem")
    if not reason.strip():
        raise FlowError("写一下为什么提前结束")
    n = 0
    for c in db.scalars(select(Coupon).where(Coupon.promo_id == p.id, Coupon.status.in_(("issued", "claimed")))):
        if p.kind == "trial" and c.status == "claimed":
            continue  # 已开通的体验卡照常用完
        c.status = "void"
        n += 1
    p.status, p.stop_reason, p.ended_at = "review", reason.strip(), at
    log(db, "promo", p.id, actor, "提前结束", f"{reason}；作废未使用的券 {n} 张", at)


def _end_promo(db: Session, p: Promo) -> None:
    at = cn_day_start(p.end_on + timedelta(days=1))
    n = 0
    for c in db.scalars(select(Coupon).where(Coupon.promo_id == p.id, Coupon.status.in_(("issued", "claimed")))):
        if p.kind == "trial" and c.status == "claimed":
            continue
        c.status = "expired"
        n += 1
    p.status, p.ended_at = "review", at
    log(db, "promo", p.id, "系统", "活动结束", f"未使用的券 {n} 张过期，待复盘", at)


def review_promo(db: Session, p: Promo, note: str, actor: str, at: datetime) -> None:
    _need(p, rules.PROMO_STATUS, "review")
    if not note.strip():
        raise FlowError("复盘要写结论（效果、问题、下次怎么改）")
    p.status, p.review_note = "done", note.strip()
    s = promo_stats(db, p)
    log(db, "promo", p.id, actor, "复盘", f"核销率 {s['use_rate'] * 100:.0f}%，ROI {s['roi'] or '-'}；{note}", at)


def promo_stats(db: Session, p: Promo) -> dict:
    """推送、领取、使用、花费、带来的流水、新客首单、ROI；体验卡看体验后转正买金卡的比例"""
    coupons = list(db.scalars(select(Coupon).where(Coupon.promo_id == p.id)))
    pushed = len(coupons)
    claimed = [c for c in coupons if c.claimed_at]
    orders = list(
        db.scalars(
            select(ServiceOrder)
            .join(Coupon, Coupon.id == ServiceOrder.coupon_id)
            .where(Coupon.promo_id == p.id, ServiceOrder.status != "cancelled")
        )
    )
    cost = round(sum(o.discount for o in orders), 2)
    gmv = round(sum(o.amount for o in orders), 2)
    first = sum(1 for o in orders if o.resident_id and _is_first(db, o))
    used = [c for c in coupons if c.status == "used"] if p.kind != "trial" else []
    out = {
        "pushed": pushed,
        "claimed": len(claimed),
        "used": len(used) if p.kind != "trial" else len({o.resident_id for o in orders}),
        "orders": len(orders),
        "claim_rate": round(len(claimed) / pushed, 3) if pushed else 0,
        "cost": cost,
        "gmv": gmv,
        "first_orders": first,
        "roi": round(gmv / cost, 1) if cost else None,
        "budget_left": round(p.budget - cost, 2),
    }
    if p.kind == "trial":
        trials = list(db.scalars(select(Membership).where(Membership.promo_id == p.id)))
        conv = 0
        for m in trials:
            if db.scalar(
                select(Membership.id).where(
                    Membership.resident_id == m.resident_id,
                    Membership.level == "gold",
                    Membership.source.in_(("buy", "upgrade")),
                    Membership.created_at > m.created_at,
                )
            ):
                conv += 1
        out["trials"] = len(trials)
        out["converted"] = conv
        out["use_rate"] = round(conv / len(trials), 3) if trials else 0  # 体验卡的「使用率」= 转正率
    else:
        out["use_rate"] = round(len(used) / len(claimed), 3) if claimed else 0
    return out


def _is_first(db: Session, o: ServiceOrder) -> bool:
    r = db.get(Resident, o.resident_id)
    return bool(r and r.first_order_id == o.id)


# ======================= 社区活动 =======================


def _event_no(db: Session, at: datetime) -> str:
    day = (at + CN).strftime("%y%m%d")
    n = db.scalar(select(func.count(Event.id)).where(Event.no.like(f"HD-{day}-%"))) or 0
    return f"HD-{day}-{n + 1:02d}"


def create_event(
    db: Session,
    *,
    name: str,
    community_id: int,
    place: str,
    start_at: datetime,
    end_at: datetime,
    capacity: int,
    budget: float,
    partners: list[int],
    note: str,
    actor: str,
    at: datetime,
) -> Event:
    c = db.get(Community, community_id)
    if not c or not c.active:
        raise FlowError("小区不存在或已停用")
    if not name.strip() or not place.strip():
        raise FlowError("填活动名称和地点")
    if start_at <= at:
        raise FlowError("开始时间要在以后")
    if not start_at < end_at <= start_at + timedelta(hours=12):
        raise FlowError("结束时间要在开始之后，单场最长 12 小时")
    if not 5 <= capacity <= 500:
        raise FlowError("人数上限 5～500")
    if budget < 0:
        raise FlowError("预算不能是负数")
    for pid in partners:
        p = db.get(Provider, pid)
        if not p:
            raise FlowError("合作方不存在")
        if not qualify.onboarded(p) or c.id not in qualify.coverage(p):
            raise FlowError(f"{p.short}没有在{c.name}接单，不能做合作方")
    e = Event(
        no=_event_no(db, at),
        name=name.strip(),
        community_id=c.id,
        place=place.strip(),
        start_at=start_at,
        end_at=end_at,
        capacity=capacity,
        budget=round(budget, 2),
        partners=list(dict.fromkeys(partners)),
        checklist={k: False for k in rules.EVENT_CHECKLIST},
        note=note.strip(),
        created_by=actor,
        created_at=at,
    )
    db.add(e)
    db.flush()
    log(db, "event", e.id, actor, "新建策划", f"{c.name} · {place} · {capacity} 人 · 预算 ¥{budget:g}", at)
    return e


def submit_event(db: Session, e: Event, actor: str, at: datetime) -> None:
    _need(e, rules.EVENT_STATUS, "plan")
    if e.start_at - at < timedelta(days=rules.EVENT_MIN_LEAD_DAYS):
        raise FlowError(f"开始前至少 {rules.EVENT_MIN_LEAD_DAYS} 天提交审批，留出预热时间")
    e.status = "approve"
    log(db, "event", e.id, actor, "提交审批", "", at)


def decide_event(db: Session, e: Event, ok: bool, opinion: str, actor: str, role: str, at: datetime) -> None:
    _need(e, rules.EVENT_STATUS, "approve")
    if role not in rules.EVENT_APPROVER_ROLES:
        raise FlowError("社区活动要管理员审批")
    if not ok and not opinion.strip():
        raise FlowError("驳回要写意见")
    e.opinion = opinion.strip()
    if not ok:
        e.status = "rejected"
        log(db, "event", e.id, actor, "驳回", opinion, at)
        return
    code = growth.create_code(db, "event", e.community_id, e.created_by, 0, f"活动 {e.no} 现场注册", "系统", at)
    e.channel_id, e.status = code.id, "warm"
    log(db, "event", e.id, actor, "审批通过", f"生成现场注册渠道码 {code.code}；{opinion}".rstrip("；"), at)


def check_item(db: Session, e: Event, key: str, done: bool, actor: str, at: datetime) -> None:
    _need(e, rules.EVENT_STATUS, "warm", "signup")
    if key not in rules.EVENT_CHECKLIST:
        raise FlowError("没有这一项")
    e.checklist = {**e.checklist, key: done}
    log(db, "event", e.id, actor, ("完成" if done else "取消勾选") + "：" + rules.EVENT_CHECKLIST[key]["name"], "", at)


def open_signup(db: Session, e: Event, actor: str, at: datetime) -> None:
    _need(e, rules.EVENT_STATUS, "warm")
    left = [v["name"] for k, v in rules.EVENT_CHECKLIST.items() if v["required"] and not e.checklist.get(k)]
    if left:
        raise FlowError(f"还有必做项没完成：{'、'.join(left)}")
    if at >= signup_close(e):
        raise FlowError("已经过了报名截止时间")
    e.status = "signup"
    log(
        db,
        "event",
        e.id,
        actor,
        "开放报名",
        f"{e.capacity} 个名额，开始前 {rules.EVENT_SIGNUP_CLOSE_HOURS} 小时截止",
        at,
    )


def signup_close(e: Event) -> datetime:
    return e.start_at - timedelta(hours=rules.EVENT_SIGNUP_CLOSE_HOURS)


def signup(db: Session, e: Event, r: Resident, at: datetime) -> EventSignup:
    """居民报名：满员进候补"""
    _need(e, rules.EVENT_STATUS, "signup")
    if at >= signup_close(e):
        raise FlowError("报名已截止")
    if r.community_id != e.community_id or not r.bound_at:
        raise FlowError("只有本小区已绑定房屋的居民能报名")
    old = db.scalar(select(EventSignup).where(EventSignup.event_id == e.id, EventSignup.resident_id == r.id))
    if old and old.status != "cancelled":
        raise FlowError("已经报过名了")
    taken = sum(1 for s in e.signups if s.status == "signed")
    status = "signed" if taken < e.capacity else "waitlist"
    if old:
        old.status, old.signed_at = status, at
        s = old
    else:
        s = EventSignup(resident_id=r.id, status=status, signed_at=at)
        e.signups.append(s)
        db.flush()
    growth.touch(r, cn_date(at))
    return s


def cancel_signup(db: Session, s: EventSignup, at: datetime) -> EventSignup | None:
    """取消报名：空出的名额按报名先后递补候补的第一位"""
    e = s.event
    if s.status not in ("signed", "waitlist"):
        raise FlowError("这个报名已取消")
    if e.status not in ("signup", "warm"):
        raise FlowError("活动已开始，不能取消报名")
    was = s.status
    s.status = "cancelled"
    if was != "signed":
        return None
    nxt = next((x for x in e.signups if x.status == "waitlist"), None)
    if nxt:
        nxt.status = "signed"
        log(db, "event", e.id, "系统", "候补递补", f"{nxt.resident.name} 递补上（已短信通知）", at)
    return nxt


def cancel_event(db: Session, e: Event, reason: str, actor: str, at: datetime) -> None:
    _need(e, rules.EVENT_STATUS, "plan", "approve", "warm", "signup")
    if not reason.strip():
        raise FlowError("写一下取消原因")
    for s in e.signups:
        if s.status in ("signed", "waitlist"):
            s.status = "cancelled"
    if e.channel and e.channel.status == "on":
        growth.pause(db, e.channel, "活动取消", "系统", at)
    e.status, e.cancel_reason = "cancelled", reason.strip()
    log(db, "event", e.id, actor, "取消活动", f"{reason}；已报名的居民短信通知", at)


def finish_event(db: Session, e: Event, spent_: float, summary: str, actor: str, at: datetime) -> None:
    _need(e, rules.EVENT_STATUS, "review")
    if spent_ < 0:
        raise FlowError("实际花费不能是负数")
    if not summary.strip():
        raise FlowError("写复盘总结")
    e.spent, e.summary, e.status = round(spent_, 2), summary.strip(), "done"
    over = f"，超预算 ¥{spent_ - e.budget:g}" if spent_ > e.budget else ""
    log(db, "event", e.id, actor, "复盘", f"实际花费 ¥{spent_:g}{over}；{summary}", at)


def _go_live(db: Session, e: Event) -> None:
    """活动开始：签到（模拟到场），现场扫活动码注册"""
    at = e.start_at
    rnd = random.Random(f"event-{e.id}")
    e.status = "live"
    arrived = 0
    for s in e.signups:
        if s.status == "signed":
            if rnd.random() < 0.82:
                s.status, s.arrived_at = "arrived", at + timedelta(minutes=rnd.randint(-15, 30))
                arrived += 1
            else:
                s.status = "absent"
        elif s.status == "waitlist":
            s.status = "cancelled"  # 没递补上
    regs = 0
    if e.channel and e.channel.status == "on":
        for _ in range(growth._poisson(rnd, e.capacity * 0.1)):
            t = at + timedelta(minutes=rnd.randint(0, int((e.end_at - at).total_seconds() // 60)))
            r = growth.register(db, e.community_id, e.channel, t, rnd)
            if rnd.random() < 0.7:
                r.verified_at = t + timedelta(minutes=3)  # 现场有人指导实名
            regs += 1
    log(db, "event", e.id, "系统", "活动开始", f"签到 {arrived} 人，现场扫码注册 {regs} 人", at)


def _go_review(db: Session, e: Event) -> None:
    """活动结束：到场居民推送评价（模拟作答），进待复盘"""
    from . import sat  # sat 依赖本模块的会员数据

    at = e.end_at
    e.status = "review"
    if e.channel and e.channel.status == "on":
        growth.pause(db, e.channel, "活动结束", "系统", at)
    rnd = random.Random(f"event-rate-{e.id}")
    n = 0
    for s in e.signups:
        if s.status == "arrived" and rnd.random() < 0.6:
            stars = rnd.choices([5, 4, 3, 2], [0.55, 0.3, 0.1, 0.05])[0]
            words = {
                5: ["很好，下次还来", "组织得好"],
                4: ["不错", ""],
                3: ["排队太久", "通知晚了"],
                2: ["现场太乱，没座位"],
            }
            t = at + timedelta(minutes=rnd.randint(10, 600))
            sat.record(db, "event", e.id, s.resident, stars, rnd.choice(words[stars]), t)
            n += 1
    log(db, "event", e.id, "系统", "活动结束", f"已向到场居民推送评价，{n} 人作答；待填实际花费和复盘", at)


def event_stats(db: Session, e: Event) -> dict:
    from .models import Survey

    by = {k: 0 for k in rules.SIGNUP_STATUS}
    for s in e.signups:
        by[s.status] += 1
    went = by["arrived"]
    signed = went + by["absent"] + by["signed"]
    regs = list(db.scalars(select(Resident).where(Resident.channel_id == e.channel_id))) if e.channel_id else []
    scores = list(
        db.scalars(
            select(Survey.score).where(Survey.source == "event", Survey.ref_id == e.id, Survey.score.is_not(None))
        )
    )
    cost = e.spent if e.spent is not None else e.budget
    return {
        **by,
        "seats_left": max(0, e.capacity - by["signed"] - went - by["absent"]),
        "arrive_rate": round(went / signed, 3) if e.status in ("review", "done") and signed else None,
        "onsite_regs": len(regs),
        "onsite_valid": sum(1 for r in regs if growth.valid_signup(r)),
        "onsite_orders": sum(1 for r in regs if r.first_order_at),
        "rated": len(scores),
        "score": round(sum(scores) / len(scores), 2) if scores else None,
        "cost_per_head": round(cost / went, 1) if went else None,
    }


# ======================= 到点流转、模拟、tick =======================


def transitions(db: Session, now: datetime) -> int:
    """到点该发生的事，按发生时间补记：券开始日推送 / 结束日到期，活动到开始 / 结束时间，会员到期续费"""
    n = 0
    today = cn_date(now)
    for p in db.scalars(select(Promo).where(Promo.status == "issue", Promo.start_on <= today).order_by(Promo.id)):
        issue(db, p, cn_day_start(p.start_on) + timedelta(hours=9))
        n += 1
    for c in db.scalars(select(Coupon).where(Coupon.status == "claimed", Coupon.expire_at <= now)):
        if c.promo.kind != "trial":
            c.status = "expired"
            n += 1
    for p in db.scalars(select(Promo).where(Promo.status == "redeem", Promo.end_on < today).order_by(Promo.id)):
        _end_promo(db, p)
        n += 1
    for e in db.scalars(select(Event).where(Event.status.in_(("warm", "signup", "live"))).order_by(Event.start_at)):
        if e.status == "warm" and e.start_at <= now:
            e.status, e.cancel_reason = "cancelled", "到开始时间还没开放报名，系统自动取消"
            if e.channel and e.channel.status == "on":
                growth.pause(db, e.channel, "活动取消", "系统", e.start_at)
            log(db, "event", e.id, "系统", "自动取消", e.cancel_reason, e.start_at)
            n += 1
            continue
        if e.status == "signup" and e.start_at <= now:
            _go_live(db, e)
            n += 1
        if e.status == "live" and e.end_at <= now:
            _go_review(db, e)
            n += 1
    n += renew_day(db, today)
    key = "elder_subsidy_" + _prev_period(today)  # 每个账期月初出一次
    if not get_setting(db, key):
        if elder_subsidy(db, _prev_period(today), cn_day_start(today.replace(day=1)) + timedelta(hours=10)):
            n += 1
        set_setting(db, key, "1")
    return n


def _prev_period(d: date) -> str:
    return f"{d.year - (d.month == 1)}-{(d.month - 2) % 12 + 1:02d}"


def simulate_day(db: Session, day: date, seed: int = 7) -> None:
    """一天里居民端发生的事：领券、报名 / 取消、开通会员、申请银发关怀"""
    rnd = random.Random(f"{seed}-market-{day}")
    base = cn_day_start(day)
    n = growth.dnum(day)

    def when() -> datetime:
        return base + timedelta(minutes=rnd.randint(8 * 60, 21 * 60))

    # 只取要用的几列（每天都要扫一遍全部居民）
    rows = db.execute(
        select(Resident.id, Resident.active, Resident.first_order_at, Resident.verified_at, Resident.birth_year).where(
            growth.SIMULATED
        )
    ).all()
    today = {r.id for r in rows if n in r.active}
    issued = (
        select(Coupon)
        .join(Promo)
        .join(Resident, Resident.id == Coupon.resident_id)
        .where(Coupon.status == "issued", Promo.status == "redeem", growth.SIMULATED)
    )
    for c in db.scalars(issued):
        # 推送后看到的居民里，每天约一成会去领（体验卡更愿意领）；没打开 App 的偶尔点短信领
        p = (0.1 if c.resident_id in today else 0.004) * (1.5 if c.promo.kind == "trial" else 1)
        t = when()
        if rnd.random() < p and t > c.issued_at:
            claim(db, c, t)
    for e in db.scalars(select(Event).where(Event.status == "signup")):
        for r in _bound(db, e.community_id, day):
            if r.id in today and rnd.random() < 0.12:
                t = when()
                if t < signup_close(e) and not any(s.resident_id == r.id for s in e.signups):
                    signup(db, e, r, t)
        for s in list(e.signups):
            if s.status == "signed" and rnd.random() < 0.01:
                cancel_signup(db, s, when())
    # 会员：下过单、今天打开过的才会考虑买
    for r in rows:
        if not r.first_order_at or r.first_order_at >= base:
            continue
        x = rnd.random()
        if x >= 0.02 or r.id not in today:
            continue
        lv = level_of(db, r.id, day)
        t = when()
        res = db.get(Resident, r.id)
        if lv == "normal" and x < 0.006:
            buy(db, res, rnd.choices(["silver", "gold"], [0.7, 0.3])[0], rnd.random() < 0.6, t)
        elif lv == "silver" and x < 0.004:
            buy(db, res, "gold", rnd.random() < 0.6, t)
        elif lv == "gold" and paid_segment(db, r.id, day).source == "trial":
            buy(db, res, "gold", rnd.random() < 0.5, t)  # 体验卡转正
    # 银发关怀：大约一半符合条件的老人会来申请
    for r in rows:
        if not r.verified_at or r.verified_at >= base or day.year - r.birth_year < rules.ELDER_AGE:
            continue
        if rnd.random() < 0.02:
            res = db.get(Resident, r.id)
            if growth.will(res, "elder") and not any(m.level == "elder" for m in segments(db, r.id, day)):
                apply_elder(db, res, "王晓", when())


def tick(db: Session, now: datetime) -> int:
    """补到现在：过去每天先流转再模拟，今天只做到点的流转"""
    yesterday = cn_date(now) - timedelta(days=1)
    cur = get_setting(db, "market_until")
    n = 0
    if cur:
        day = date.fromisoformat(cur) + timedelta(days=1)
        while day <= yesterday:
            n += transitions(db, cn_day_start(day + timedelta(days=1)) - timedelta(seconds=1))
            simulate_day(db, day)
            n += 1
            day += timedelta(days=1)
    if cur != yesterday.isoformat():
        set_setting(db, "market_until", yesterday.isoformat())
    return n + transitions(db, now)
