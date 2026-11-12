"""派单履约：服务单状态流转、派单打分、超时处理、投诉、SLA 计算。

所有流转函数都带 at（发生时间），接口里传当前时间，造演示数据时传历史时间，走的是同一套规则。
不合规的操作抛 FlowError，接口统一转成 400 和中文原因。
"""

from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import qualify, rules
from .models import BizEvent, Community, Complaint, Provider, Resident, ServiceOrder, SlaResult, Ticket
from .timeutil import CN, cn_at, cn_date, utcnow


class FlowError(ValueError):
    """业务规则不允许的操作"""


def log(db: Session, kind: str, ref_id: int, actor: str, action: str, note: str = "", at=None, provider_id=None):
    db.add(
        BizEvent(
            kind=kind, ref_id=ref_id, actor=actor, action=action, note=note, at=at or utcnow(), provider_id=provider_id
        )
    )


def period_range(period: str) -> tuple[datetime, datetime]:
    """账期（北京时间某月）对应的 UTC 起止"""
    y, m = map(int, period.split("-"))
    start = cn_at(y, m, 1)
    end = cn_at(y + (m == 12), m % 12 + 1, 1)
    return start, end


def current_period(at: datetime | None = None) -> str:
    t = (at or utcnow()) + CN
    return f"{t.year}-{t.month:02d}"


# ---------------- 派单 ----------------


def open_orders(db: Session, provider_id: int) -> int:
    return len(
        db.scalars(
            select(ServiceOrder.id).where(
                ServiceOrder.provider_id == provider_id,
                ServiceOrder.status.in_(("dispatched", "accepted", "serving")),
            )
        ).all()
    )


def candidates(db: Session, o: ServiceOrder, at: datetime | None = None) -> list[dict]:
    """列出同品类、已入驻到能接单阶段（试运营 / 正式上线）的服务商，能不能接这单、为什么；按得分从高到低。
    得分 = 派单权重（SLA 等级，试运营减半）× 评分/5 × (1 - 在手单占上限比例 × 0.5)：等级高、评分高、手上活少的优先。
    block：硬性不能派（不覆盖、证照过期 / 暂停接入、满单），人工也不能指派；
    soft：这单拒过 / 超时 / 被改派过，系统不再自动派给它，人工协调后可以指派。
    at 是派单发生的时间：证照是否过期按那一天算。"""
    at = at or utcnow()
    out = []
    for p in db.scalars(select(Provider).where(Provider.category == o.category).order_by(Provider.id)):
        if not qualify.onboarded(p):
            continue
        load = open_orders(db, p.id)
        cap = qualify.capacity(p, at)
        block = ""
        if o.community_id not in qualify.coverage(p):
            block = (
                "试运营期只在指定小区接单"
                if p.stage == "trial" and o.community_id in p.communities
                else "不覆盖这个小区"
            )
        else:
            block = qualify.dispatch_block(p, at)
        if not block and load >= cap:
            block = f"在手 {load} 单，已满（上限 {cap}）"
        soft = "这单拒过 / 超时 / 被改派过" if p.id in o.excluded else ""
        score = round(qualify.weight(p) * p.rating / 5 * (1 - load / cap * 0.5), 3) if cap else 0
        out.append(
            {
                "id": p.id,
                "name": p.short,
                "grade": p.grade,
                "trial": p.stage == "trial",
                "rating": p.rating,
                "load": load,
                "capacity": cap,
                "score": None if block or soft else score,
                "block": block,
                "soft": soft,
            }
        )
    return sorted(out, key=lambda c: (bool(c["block"]), c["score"] is None, -(c["score"] or 0)))


def _dispatch_to(db: Session, o: ServiceOrder, p: Provider, actor: str, how: str, at: datetime) -> None:
    o.provider, o.provider_id = p, p.id
    o.status = "dispatched"
    o.dispatched_at = at
    o.deadline_at = at + timedelta(minutes=rules.STEP_LIMIT["dispatched"])
    o.need_manual = False
    log(db, "order", o.id, actor, how, f"派给 {p.short}（{p.grade} 级）", at, p.id)
    from . import booking  # booking 用这里的 FlowError / log，只能在函数里导入

    booking.notify_new(db, o, at)


def auto_dispatch(db: Session, o: ServiceOrder, at: datetime) -> bool:
    """系统按得分派给第一名；没有能接的、或自动派单次数用完，转人工指派。"""
    if o.attempts >= rules.AUTO_DISPATCH_MAX:
        _to_manual(db, o, f"已自动派单 {o.attempts} 次没人接，转人工指派", at)
        return False
    pool = [c for c in candidates(db, o, at) if c["score"] is not None]
    if not pool:
        _to_manual(db, o, "没有能接这单的服务商（不覆盖 / 暂停 / 已满 / 拒过），转人工指派", at)
        return False
    how = "自动派单"
    if rules.GOLD_PRIORITY and gold_order(db, o, at):
        top = [c for c in pool if c["grade"] == "A"]
        if top:
            pool, how = top, "自动派单（金卡会员优先派 A 级）"
    o.attempts += 1
    _dispatch_to(db, o, db.get(Provider, pool[0]["id"]), "系统", how, at)
    return True


def gold_order(db: Session, o: ServiceOrder, at: datetime) -> bool:
    if not o.resident_id:
        return False
    from . import market

    return market.level_of(db, o.resident_id, cn_date(at)) == "gold"


def _to_manual(db: Session, o: ServiceOrder, note: str, at: datetime) -> None:
    o.status = "created"
    o.provider, o.provider_id = None, None
    o.need_manual = True
    o.deadline_at = at + timedelta(minutes=rules.STEP_LIMIT["created"])
    log(db, "order", o.id, "系统", "转人工指派", note, at)


def create_order(
    db: Session,
    community_id: int,
    service: str,
    resident: str,
    address: str,
    mode: str,
    at: datetime,
    appoint_in=120,
    *,
    actor="居民（模拟）",
    appointment_at: datetime | None = None,
    resident_id: int | None = None,
    pay_first: bool = False,
) -> ServiceOrder:
    """appoint_in：从下单起多少分钟后上门（运营端代下单、演示数据用）；居民端下单传 appointment_at，按居民选的时间点。
    resident_id：居民账户（有的话按会员折扣 / 券算优惠，记活跃）；resident / address 是上门联系人和地址。
    pay_first：居民端下的单（D-230）——按整点时段约、不能超约，先「待付款」，中台收到钱（booking.mark_paid）才派单"""
    if service not in rules.SERVICES:
        raise FlowError("没有这个服务项目")
    if mode not in rules.DISPATCH_MODES:
        raise FlowError("派单方式不对")
    c = db.get(Community, community_id)
    if not c or not c.active:
        raise FlowError("小区不存在或已停用")
    from . import pricing  # pricing 要用这里的 FlowError / 账期工具，只能在函数里导入

    category = rules.SERVICES[service][0]
    price = pricing.price_of(db, "service", service, "price", at)  # 按下单那一刻的单价
    # 居民端只展示有服务商入驻覆盖的服务；临时停派 / 满单的照样能下，派不出去就转人工
    provs = db.scalars(select(Provider).where(Provider.category == category))
    if not any(qualify.onboarded(p) and c.id in qualify.coverage(p) for p in provs):
        raise FlowError(f"{c.name}还没有入驻的{category}服务商，居民端下不了这个单")
    r = db.get(Resident, resident_id) if resident_id else None
    if resident_id and (not r or r.community_id != c.id or not r.bound_at):
        raise FlowError("这个居民账户不是本小区已绑定房屋的")
    from . import booking

    if pay_first:
        booking.check_slot(db, c, service, appointment_at or at + timedelta(minutes=appoint_in))
    seq = (db.scalar(select(ServiceOrder.id).order_by(ServiceOrder.id.desc()).limit(1)) or 0) + 1
    o = ServiceOrder(
        no=f"DD{(at + CN):%y%m%d}{seq:05d}",
        community_id=c.id,
        resident=resident,
        address=address,
        service=service,
        category=category,
        amount=price,
        mode=mode,
        status="unpaid" if pay_first else "created",
        appointment_at=appointment_at or at + timedelta(minutes=appoint_in),
        deadline_at=at + timedelta(minutes=rules.STEP_LIMIT["created"]),
        created_at=at,
        resident_id=r.id if r else None,
    )
    db.add(o)
    db.flush()
    off = ""
    if r:
        from . import growth, market  # 会员 / 券要用这里的 FlowError，只能在函数里导入

        growth.touch(r, cn_date(at))
        market.apply_offer(db, o, r, at)
        off = f" · {o.discount_note} 减 ¥{o.discount:g}，实付 ¥{o.amount - o.discount:g}" if o.discount else ""
    log(
        db,
        "order",
        o.id,
        actor,
        "下单",
        f"{service} · ¥{price:g}{off} · 约 {(o.appointment_at + CN):%m-%d %H:%M} 上门",
        at,
    )
    if pay_first:
        booking.open_pay(db, o)
        o.deadline_at = at + timedelta(minutes=rules.UNPAID_KEEP_MINUTES)
        log(db, "order", o.id, "系统", "等居民付款", f"实付 ¥{booking.to_pay(o):g}，付好后派单", at)
    elif mode == "auto":
        auto_dispatch(db, o, at)
    elif mode == "grab":
        log(db, "order", o.id, "系统", "发到抢单池", "10 分钟没人抢就转系统派单", at)
    else:
        o.need_manual = True
    return o


def _need(o: ServiceOrder, *status: str) -> None:
    if o.status not in status:
        allowed = "、".join(rules.ORDER_STATUS[s] for s in status)
        raise FlowError(f"这单现在是「{rules.ORDER_STATUS[o.status]}」，只有「{allowed}」才能这样操作")


def assign(db: Session, o: ServiceOrder, provider_id: int, actor: str, at: datetime) -> None:
    """人工指派：硬性不能派的（不覆盖 / 暂停 / 满单）拦住；拒过的可以在人工协调后再派。"""
    _need(o, "created")
    c = next((c for c in candidates(db, o, at) if c["id"] == provider_id), None)
    if not c:
        raise FlowError("这个服务商不做这个品类，或还没入驻上线")
    if c["block"]:
        raise FlowError(f"不能派给 {c['name']}：{c['block']}")
    _dispatch_to(db, o, db.get(Provider, provider_id), actor, "人工指派", at)
    if c["soft"]:
        log(db, "order", o.id, actor, "说明", f"{c['name']} 之前拒过 / 超时，已电话协调后重新指派", at)


def grab(db: Session, o: ServiceOrder, at: datetime) -> None:
    """模拟抢单：候选里得分最高的服务商抢到，抢到即接单。"""
    _need(o, "created")
    if o.mode != "grab" or o.need_manual:
        raise FlowError("这单不在抢单池里")
    best = next((c for c in candidates(db, o, at) if c["score"] is not None), None)
    if not best:
        raise FlowError("没有能抢这单的服务商")
    p = db.get(Provider, best["id"])
    _dispatch_to(db, o, p, f"{p.short}（模拟）", "抢单成功", at)
    accept(db, o, at)


def _who(o: ServiceOrder, actor: str | None) -> str:
    return actor or f"{o.provider.short}（模拟）"


def accept(db: Session, o: ServiceOrder, at: datetime, actor: str | None = None) -> None:
    _need(o, "dispatched")
    o.status = "accepted"
    o.accepted_at = at
    o.deadline_at = o.appointment_at
    mins = (at - o.dispatched_at).total_seconds() / 60 if o.dispatched_at else 0
    log(db, "order", o.id, _who(o, actor), "接单", f"派单后 {mins:.0f} 分钟接单", at, o.provider_id)
    from .models import ProviderNotice

    for n in db.scalars(  # 接了单，这一单的新订单通知就算看过了
        select(ProviderNotice).where(ProviderNotice.order_id == o.id, ProviderNotice.read_at.is_(None))
    ):
        n.read_at = at


def reject(db: Session, o: ServiceOrder, reason: str, at: datetime, actor: str | None = None) -> None:
    """服务商拒单：记在它头上，系统重新派（算一次自动派单）。"""
    _need(o, "dispatched")
    if not reason.strip():
        raise FlowError("拒单要写原因")
    p = o.provider
    o.excluded = [*o.excluded, p.id]
    log(db, "order", o.id, _who(o, actor), "拒单", reason, at, p.id)
    auto_dispatch(db, o, at)


def arrive(db: Session, o: ServiceOrder, at: datetime, actor: str | None = None) -> None:
    _need(o, "accepted")
    o.status = "serving"
    o.arrived_at = at
    o.late_arrival = at > o.appointment_at
    duration = rules.SERVICES[o.service][2]
    o.deadline_at = at + timedelta(minutes=duration * rules.SERVE_LIMIT_FACTOR)
    late = (at - o.appointment_at).total_seconds() / 60
    log(
        db,
        "order",
        o.id,
        _who(o, actor),
        "上门打卡",
        f"迟到 {late:.0f} 分钟" if late > 0 else "准时",
        at,
        o.provider_id,
    )


def finish(db: Session, o: ServiceOrder, at: datetime, actor: str | None = None) -> None:
    _need(o, "serving")
    o.status = "finished"
    o.finished_at = at
    o.late_finish = at > o.deadline_at
    o.deadline_at = at + timedelta(minutes=rules.STEP_LIMIT["finished"])
    log(db, "order", o.id, _who(o, actor), "完工", "请居民验收", at, o.provider_id)


def check(db: Session, o: ServiceOrder, passed: bool, note: str, at: datetime, actor="居民（模拟）") -> None:
    """居民验收：通过进待评价；不通过退回服务中返工（时限重新算）。"""
    _need(o, "finished")
    if passed:
        o.status = "checked"
        o.deadline_at = at + timedelta(minutes=rules.STEP_LIMIT["checked"])
        log(db, "order", o.id, actor, "验收通过", note, at)
    else:
        if not note.strip():
            raise FlowError("验收不通过要写原因")
        o.status = "serving"
        duration = rules.SERVICES[o.service][2]
        o.deadline_at = at + timedelta(minutes=duration * rules.SERVE_LIMIT_FACTOR)
        log(db, "order", o.id, actor, "验收不通过，返工", note, at, o.provider_id)


def rate(
    db: Session, o: ServiceOrder, stars: int, comment: str, at: datetime, actor="居民（模拟）"
) -> Complaint | None:
    """评价后订单完成，计入当月流水；≤2 星自动转投诉。"""
    _need(o, "checked")
    if not 1 <= stars <= 5:
        raise FlowError("评分是 1～5 星")
    o.status = "closed"
    o.rating = stars
    o.comment = comment
    o.closed_at = at
    o.deadline_at = None
    log(db, "order", o.id, actor, f"评价 {stars} 星", comment, at, o.provider_id)
    from . import booking

    booking.record_split(db, o, "order", gross=o.amount, pay=booking.to_pay(o), at=at)
    booking.rerate(db, o.provider, at)
    from . import growth, sat  # 满意度、首单要用这里的流转，只能在函数里导入

    growth.on_order_closed(db, o.resident_id, o.id, at)
    c = None
    if stars <= rules.BAD_RATING:
        c = open_complaint(db, o, "bad_rating", f"{stars} 星差评：{comment or '未写原因'}", at)
    if actor != "系统":  # 72 小时没评系统默认好评的不算满意度
        sat.on_order_rated(db, o, stars, comment, at, c.ticket if c else None)
    return c


def cancel(db: Session, o: ServiceOrder, reason: str, actor: str, at: datetime) -> None:
    _need(o, *rules.CANCELLABLE)
    if not reason.strip():
        raise FlowError("取消要写原因")
    from . import booking

    if o.pay is not None:  # 居民端先付款的单：按取消规则算退多少（B4-33）
        quote = booking.refund_quote(o, at)
        how = f"{quote[1]}，退 ¥{quote[0]:g}" if quote[0] else quote[1]
    else:
        quote, how = None, f"全额退款 ¥{o.amount - o.discount:g}"
    o.status = "cancelled"
    o.cancel_reason = reason
    o.closed_at = at
    o.deadline_at = None
    log(db, "order", o.id, actor, "取消订单", f"{reason}（{how}）", at)
    if quote is not None:
        booking.on_cancel(db, o, at, quote)
    if o.coupon_id:
        from . import market

        market.on_order_cancelled(db, o, at)


def is_overdue(o: ServiceOrder, now: datetime) -> bool:
    return o.status in rules.ORDER_ACTIVE and o.deadline_at is not None and o.deadline_at < now


def urge(db: Session, o: ServiceOrder, actor: str, at: datetime) -> None:
    _need(o, *rules.URGEABLE)
    o.urges += 1
    over = (at - o.deadline_at).total_seconds() / 60 if o.deadline_at and o.deadline_at < at else 0
    log(
        db,
        "order",
        o.id,
        actor,
        f"催单（第 {o.urges} 次）",
        f"已超时 {over:.0f} 分钟，电话 + 短信提醒 {o.provider.short}" if over else f"提醒 {o.provider.short} 抓紧",
        at,
        o.provider_id,
    )
    if o.account and o.account.hub_id:  # 居民端居民本人催的，服务商端收到一条提醒
        from . import booking

        booking.notify(db, o.provider, o, "urge", f"居民催单（第 {o.urges} 次）", f"{o.service} · {o.no}", at)


def reassign(db: Session, o: ServiceOrder, provider_id: int | None, reason: str, actor: str, at: datetime) -> None:
    """改派：原服务商记一次、不再派给它；指定了新服务商就人工派，没指定就系统重派。"""
    _need(o, *rules.REASSIGNABLE)
    if not reason.strip():
        raise FlowError("改派要写原因")
    old = o.provider
    o.excluded = [*o.excluded, old.id]
    o.status = "created"
    o.provider, o.provider_id = None, None
    o.accepted_at = None
    o.attempts = 0
    log(db, "order", o.id, actor, "改派", f"从 {old.short} 收回：{reason}", at, old.id)
    if provider_id:
        assign(db, o, provider_id, actor, at)
    else:
        auto_dispatch(db, o, at)


def tick(db: Session, now: datetime | None = None) -> int:
    """到点自动处理：待接单超时改派、抢单没人抢转派单、48 小时自动验收、72 小时默认好评。
    按时限当时的时间补记，过了很久再打开也是对的。返回处理了几步；提交由调用方做。"""
    now = now or utcnow()
    from . import booking

    n = booking.tick(db, now)
    rows = db.scalars(
        select(ServiceOrder).where(
            ServiceOrder.status.in_(tuple(rules.AUTO_ON_TIMEOUT)),
            ServiceOrder.deadline_at < now,
        )
    ).all()
    for o in rows:
        # 一单可能连着过了好几个时限（例如完工后一直没人管），逐个补
        while o.status in rules.AUTO_ON_TIMEOUT and o.deadline_at and o.deadline_at < now:
            at = o.deadline_at
            if o.status == "created":
                if o.need_manual or o.mode != "grab":
                    break  # 等人工指派的不自动处理，只算超时
                o.mode = "auto"
                log(db, "order", o.id, "系统", "抢单超时", rules.AUTO_ON_TIMEOUT["created"], at)
                auto_dispatch(db, o, at)
            elif o.status == "dispatched":
                p = o.provider
                o.excluded = [*o.excluded, p.id]
                log(db, "order", o.id, "系统", "接单超时", f"{p.short} 15 分钟没接，自动改派", at, p.id)
                auto_dispatch(db, o, at)
            elif o.status == "finished":
                check(db, o, True, rules.AUTO_ON_TIMEOUT["finished"], at, actor="系统")
            elif o.status == "checked":
                rate(db, o, 5, rules.AUTO_ON_TIMEOUT["checked"], at, actor="系统")
            n += 1
    return n


# ---------------- 投诉 ----------------


def open_complaint(
    db: Session,
    o: ServiceOrder,
    source: str,
    content: str,
    at: datetime,
    ticket: Ticket | None = None,
    *,
    channel: str | None = None,
    actor: str | None = None,
) -> Complaint:
    """ticket：客服工单分派过来的。差评 / 超时 / 派单页转的没经过客服，系统补一张工单，客服照样联系居民、回访。
    居民在居民端自己投诉的，channel 传 app、actor 传居民，补的工单记成 App 渠道（D-115）。"""
    from . import care  # care 依赖本模块（分派到服务商时调这里），反过来只在这里用到

    if not o.provider_id:
        raise FlowError("这单还没派给服务商，不能转投诉")
    if source not in rules.COMPLAINT_SOURCES:
        raise FlowError("投诉来源不对")
    if not content.strip():
        raise FlowError("投诉内容不能空")
    exist = db.scalar(select(Complaint).where(Complaint.order_id == o.id, Complaint.status != "closed"))
    if exist:
        raise FlowError(f"这单已有一条未结案的投诉（#{exist.id}）")
    c = Complaint(order_id=o.id, provider_id=o.provider_id, source=source, content=content, created_at=at)
    db.add(c)
    db.flush()
    c.ticket = ticket or care.auto_ticket(db, c, at, channel)
    who = actor or ("系统" if source != "resident" else "客服")
    log(db, "complaint", c.id, who, rules.COMPLAINT_SOURCES[source], content, at)
    log(db, "order", o.id, "系统", "转投诉", f"投诉 #{c.id}：{content}", at, o.provider_id)
    if o.account and o.account.hub_id:
        from . import booking

        booking.notify(db, o.provider, o, "complaint", "收到一条投诉", f"{o.service} · {o.no}：{content}", at)
    return c


def judge(db: Session, c: Complaint, liability: str, compensation: float, note: str, actor: str, at: datetime) -> None:
    """判责：服务商责任 → 整改中，赔付从下一张分润单扣；其他 → 直接结案、不赔付。"""
    if c.status != "open":
        raise FlowError("这条投诉已经判过责")
    if liability not in rules.LIABILITY:
        raise FlowError("判责结果不对")
    if not note.strip():
        raise FlowError("判责要写依据")
    if liability != "provider" and compensation:
        raise FlowError("不是服务商责任的，不能让服务商赔付")
    if compensation < 0 or compensation > c.order.amount * 3:
        raise FlowError(f"赔付金额要在 0～订单金额 3 倍（¥{c.order.amount * 3:g}）之间")
    c.liability = liability
    c.compensation = compensation
    c.judge_note = note
    c.judged_at = at
    c.status = "rectify" if liability == "provider" else "closed"
    if c.status == "closed":
        c.closed_at = at
    tail = f"，赔付 ¥{compensation:g}（从分润扣）" if compensation else ""
    log(db, "complaint", c.id, actor, f"判责：{rules.LIABILITY[liability]}", note + tail, at)


def close_complaint(db: Session, c: Complaint, note: str, actor: str, at: datetime) -> None:
    if c.status != "rectify":
        raise FlowError("只有整改中的投诉可以结案")
    if not note.strip():
        raise FlowError("结案要写整改结果")
    c.status = "closed"
    c.closed_at = at
    log(db, "complaint", c.id, actor, "整改完成，结案", note, at)


# ---------------- SLA ----------------


def _metric_score(m: dict, v: float | None) -> float:
    if v is None:
        return 100.0
    t = m["target"]
    if m["better"] == "low":
        return 100.0 if v <= t else max(0.0, 100 - (v - t) / t * 50)
    return 100.0 if v >= t else max(0.0, 100 - (t - v) * 5)


def sla_metrics(db: Session, provider_id: int, period: str, asof: datetime) -> tuple[int, dict]:
    """按当月派给这个服务商的单算五项指标；投诉只算出分那一刻已经有的。"""
    return window_metrics(db, provider_id, *period_range(period), asof)


def window_metrics(db: Session, provider_id: int, start: datetime, end: datetime, asof: datetime) -> tuple[int, dict]:
    """按 [start, end) 期间下单、派给这个服务商的单算五项指标（月度 SLA、试运营评估共用）。
    超时没接的单按 30 分钟计入接单时长；投诉只算 asof（出分时刻）之前登记的，之后的再投诉不改已出的分。"""
    orders = db.scalars(
        select(ServiceOrder).where(
            ServiceOrder.provider_id == provider_id,
            ServiceOrder.created_at >= start,
            ServiceOrder.created_at < end,
            ServiceOrder.status != "cancelled",
        )
    ).all()
    timeouts = db.scalars(
        select(BizEvent).where(
            BizEvent.kind == "order",
            BizEvent.provider_id == provider_id,
            BizEvent.action == "接单超时",
            BizEvent.at >= start,
            BizEvent.at < end,
        )
    ).all()
    waits = [
        (o.accepted_at - o.dispatched_at).total_seconds() / 60 for o in orders if o.accepted_at and o.dispatched_at
    ]
    waits += [30.0] * len(timeouts)
    arrived = [o for o in orders if o.arrived_at]
    done = [o for o in orders if o.finished_at]
    rated = [o for o in orders if o.rating]
    ids = [o.id for o in orders]
    complaints = (
        len(db.scalars(select(Complaint.id).where(Complaint.order_id.in_(ids), Complaint.created_at <= asof)).all())
        if ids
        else 0
    )
    pct = lambda a, b: round(a / b * 100, 1) if b else None  # noqa: E731
    vals = {
        "response": round(sum(waits) / len(waits), 1) if waits else None,
        "ontime": pct(sum(not o.late_arrival for o in arrived), len(arrived)),
        "finish": pct(sum(not o.late_finish for o in done), len(done)),
        "complaint": pct(complaints, len(orders)),
        "bad": pct(sum(o.rating <= rules.BAD_RATING for o in rated), len(rated)),
    }
    out = {}
    for m in rules.SLA_METRICS:
        out[m["key"]] = {"value": vals[m["key"]], "score": round(_metric_score(m, vals[m["key"]]), 1)}
    return len(orders), out


def compute_sla(db: Session, period: str, at: datetime) -> int:
    """算（或重算）某月所有服务商的考核。已确认 / 申诉中的不覆盖。账期没结束不能算。"""
    if period >= current_period(at):
        raise FlowError(f"{period} 还没结束，月底后才能出考核")
    n = 0
    for p in db.scalars(select(Provider).order_by(Provider.id)):
        r = db.scalar(select(SlaResult).where(SlaResult.period == period, SlaResult.provider_id == p.id))
        if r and r.status != "draft":
            continue
        count, metrics = sla_metrics(db, p.id, period, at)
        if not count:
            continue
        r = r or SlaResult(period=period, provider_id=p.id)
        r.orders = count
        r.metrics = metrics
        if count < rules.SLA_MIN_ORDERS:
            r.score, r.grade, r.penalty = 0, "-", 0
        else:
            r.score = round(sum(metrics[m["key"]]["score"] * m["weight"] for m in rules.SLA_METRICS), 1)
            r.grade = next(g for s, g in rules.SLA_GRADES if r.score >= s)
            r.penalty = rules.SLA_PENALTY[r.grade]
        r.computed_at = at
        db.add(r)
        db.flush()
        log(db, "sla", r.id, "系统", "出分", f"{count} 单，综合 {r.score} 分，{r.grade} 级", at)
        n += 1
    return n


def confirm_sla(db: Session, r: SlaResult, actor: str, at: datetime) -> None:
    """确认考核：等级生效（影响派单权重），扣罚等出分润时扣。"""
    if r.status != "draft":
        raise FlowError("只有待确认的考核可以确认")
    r.status = "confirmed"
    if r.grade != "-":
        r.provider.grade = r.grade
    log(db, "sla", r.id, actor, "确认考核", f"{r.grade} 级生效，派单权重 ×{rules.GRADE_WEIGHT.get(r.grade, 1)}", at)


def appeal_sla(db: Session, r: SlaResult, note: str, at: datetime) -> None:
    from .models import ProfitBill

    if r.status != "confirmed":
        raise FlowError("确认后才能申诉")
    if r.bill_id and db.get(ProfitBill, r.bill_id).status not in ("calc", "dispute"):
        raise FlowError("扣罚已计入分润单并发给对方确认，不能再申诉")
    if not note.strip():
        raise FlowError("申诉要写理由")
    r.status = "appeal"
    r.appeal_note = note
    log(db, "sla", r.id, f"{r.provider.short}（模拟）", "提出申诉", note, at)


def resolve_appeal(db: Session, r: SlaResult, grade: str | None, note: str, actor: str, at: datetime) -> None:
    """复核：维持原结果，或改判等级（扣罚跟着改）。"""
    if r.status != "appeal":
        raise FlowError("这条考核不在申诉中")
    if not note.strip():
        raise FlowError("复核要写结论")
    if grade and grade not in rules.SLA_PENALTY:
        raise FlowError("等级不对")
    if grade and grade != r.grade:
        old = r.grade
        r.grade, r.penalty = grade, rules.SLA_PENALTY[grade]
        r.provider.grade = grade
        log(db, "sla", r.id, actor, f"复核改判 {old} → {grade}", f"{note}；扣罚改为 ¥{r.penalty:g}", at)
    else:
        log(db, "sla", r.id, actor, "复核维持原结果", note, at)
    r.status = "confirmed"
