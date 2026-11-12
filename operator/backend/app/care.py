"""客服投诉统一受理：登记 → 分派 → 处理（结果从各处理方同步回来）→ 回访 → 办结。

- 电话、App、小程序、12345 转办、网格员来的投诉客服登记；差评、服务单超时转的投诉系统自动登记，都是一张工单。
- 分派到服务商：生成服务商投诉（判责 → 整改结案）；分派到 AI：生成 AI 反馈工单（分配 → 修复）；
  分派到设备运维并指明哪台设备：在运维监控开一条告警，设备恢复后结果同步回来；
  这三条那边处理完，工单自动进待回访。说不清哪台设备的设备运维、物业在别的系统，原型里用「模拟回单」。
- 时限按优先级：首次联系居民、处理完成各有时限，超时自动升级给主管；升级了的只有主管能办结。
- 回访满意才办结；不满意退回原处理方重办（转服务商的再生成一条投诉），退回到第 2 次升级给主管。

流转函数都带 at（发生时间），造演示数据时按历史时间回放，走的是同一套规则。
"""

from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import device, fulfil, rules
from .fulfil import FlowError, log
from .models import Community, Complaint, Device, DeviceAlarm, Feedback, ServiceOrder, Ticket
from .timeutil import CN

SYSTEM = "系统"
SIM_ACTOR = {"device": "设备运维（模拟）", "property": "物业（模拟）"}
SIM_PREFIX = {"device": "SB", "property": "WY"}


def tlog(db: Session, t: Ticket, actor: str, action: str, note: str = "", at=None) -> None:
    log(db, "ticket", t.id, actor, action, note, at)


# ---------------- 优先级与时限 ----------------


def priority_of(channel: str, type_: str, content: str, urges: int = 0) -> str:
    if type_ == "隐私安全" or any(w in content for w in rules.URGENT_WORDS):
        return "urgent"
    if channel == "gov" or urges >= rules.URGE_TO_HIGH:
        return rules.GOV_PRIORITY
    return "normal"


def _limits(t: Ticket, base: datetime) -> None:
    """按优先级定时限：首次联系从登记时算；处理时限从 base（登记 / 退回重办）算"""
    respond_h, handle_h = rules.TICKET_LIMIT[t.priority]
    t.respond_due = t.created_at + timedelta(hours=respond_h)
    t.due_at = base + timedelta(hours=handle_h)


def _no(db: Session, at: datetime) -> str:
    day = (at + CN).strftime("%y%m%d")
    n = len(db.scalars(select(Ticket.id).where(Ticket.no.like(f"TS-{day}-%"))).all())
    return f"TS-{day}-{n + 1:03d}"


def _escalate(db: Session, t: Ticket, reason: str, at: datetime) -> None:
    if t.escalated:
        return
    t.escalated = True
    t.escalate_reason = reason
    tlog(db, t, SYSTEM, "升级给主管", f"{reason}；之后要主管（管理员）办结", at)


def complaint_of(t: Ticket) -> Complaint | None:
    """当前的服务商投诉（回访不满意会再生成一条，取最新的）"""
    return t.complaints[-1] if t.complaints else None


# ---------------- 登记 ----------------


def _same_matter(db: Session, phone: str, community_id: int, type_: str, order_id: int | None, at: datetime):
    """同一居民同一件事、还没办结、72 小时内登记的工单"""
    stmt = select(Ticket).where(Ticket.status != "closed", Ticket.created_at >= at - timedelta(hours=rules.MERGE_HOURS))
    if order_id:
        stmt = stmt.where(Ticket.order_id == order_id)
    else:
        stmt = stmt.where(Ticket.phone == phone, Ticket.community_id == community_id, Ticket.type == type_)
    return db.scalar(stmt.order_by(Ticket.id.desc()))


def _new(db: Session, at: datetime, **kw) -> Ticket:
    t = Ticket(no=_no(db, at), created_at=at, **kw)
    t.priority = priority_of(t.channel, t.type, t.content)
    _limits(t, at)
    db.add(t)
    db.flush()
    return t


def register(
    db: Session,
    *,
    channel: str,
    type_: str,
    community_id: int,
    resident: str,
    phone: str,
    content: str,
    order_id: int | None = None,
    agent_id: int | None = None,
    actor: str,
    at: datetime,
    by_system: bool = False,
) -> tuple[Ticket, bool]:
    """客服登记。同一件事 72 小时内再来电，不新开单，并到原工单算一次催办。返回 (工单, 是否并单)。
    by_system：满意度回访确认属实转过来的（revisit 来源只能由系统登记）。"""
    if channel not in rules.TICKET_CHANNELS or (channel in rules.TICKET_SYSTEM_CHANNELS and not by_system):
        raise FlowError("来源不对")
    if type_ not in rules.TICKET_TYPES:
        raise FlowError("投诉类型不对")
    resident, phone, content = resident.strip(), phone.strip(), content.strip()
    if not resident or not content:
        raise FlowError("居民称呼和投诉内容都要填")
    if not phone:
        raise FlowError("留个联系电话，联系居民和回访要用")
    if not db.get(Community, community_id):
        raise FlowError("没有这个小区")
    if order_id:
        o = db.get(ServiceOrder, order_id)
        if not o:
            raise FlowError("没有这张服务单")
        if o.community_id != community_id:
            raise FlowError("这张服务单不是这个小区的")
    old = _same_matter(db, phone, community_id, type_, order_id, at)
    if old:
        urge(db, old, content, actor, at)
        return old, True
    t = _new(
        db,
        at,
        channel=channel,
        type=type_,
        community_id=community_id,
        resident=resident,
        phone=phone,
        content=content,
        order_id=order_id,
        agent_id=agent_id,
        handler=actor,
    )
    tlog(db, t, actor, f"{rules.TICKET_CHANNELS[channel]}登记", content, at)
    if type_ == "隐私安全":
        _escalate(db, t, "隐私安全类直接报主管", at)
    return t, False


def urge(db: Session, t: Ticket, content: str, actor: str, at: datetime) -> None:
    """居民再次来电催办：记一次；催到第 2 次普通升为高，时限按新优先级重算（可能马上就超时）"""
    t.urges += 1
    tlog(db, t, actor, f"居民再次来电（第 {t.urges} 次催办）", content, at)
    p = priority_of(t.channel, t.type, t.content, t.urges)
    if list(rules.TICKET_PRIORITY).index(p) < list(rules.TICKET_PRIORITY).index(t.priority):
        t.priority = p
        _limits(t, t.created_at if not t.reopens else (t.routed_at or t.created_at))
        tlog(db, t, SYSTEM, f"升为{rules.TICKET_PRIORITY[p]}优先级", f"催办 {t.urges} 次", at)


def auto_ticket(db: Session, c: Complaint, at: datetime, channel: str | None = None) -> Ticket:
    """差评 / 超时 / 运营在派单页转的投诉没有经过客服登记：系统补一张工单，直接算分派到服务商。
    channel 不传时按来源定：居民投诉算电话（运营在派单页代登记），其余算系统自动转。"""
    o = c.order
    t = _new(
        db,
        at,
        channel=channel or ("phone" if c.source == "resident" else "auto"),
        type="服务质量",
        community_id=o.community_id,
        resident=o.resident,
        phone="",
        content=c.content,
        order_id=o.id,
        handler=SYSTEM,
        status="doing",
        target="provider",
        routed_at=at,
    )
    tlog(db, t, SYSTEM, rules.COMPLAINT_SOURCES[c.source], f"服务单 {o.no}：{c.content}", at)
    tlog(db, t, SYSTEM, "分派到服务商投诉处理", f"投诉 #{c.id} · {o.provider.short}", at)
    return t


# ---------------- 处理 ----------------


def _need(t: Ticket, *status: str) -> None:
    if t.status not in status:
        raise FlowError(f"工单现在是「{rules.TICKET_STATUS[t.status]}」，不能这样操作")


def contact(db: Session, t: Ticket, note: str, actor: str, at: datetime) -> None:
    """首次联系居民（核实情况、告知怎么处理），有时限"""
    _need(t, "new", "doing", "visit")
    if t.responded_at:
        raise FlowError("已经联系过居民了")
    if not note.strip():
        raise FlowError("写一下联系情况")
    t.responded_at = at
    late = (at - t.respond_due).total_seconds() / 60
    tail = f"（超时 {late:.0f} 分钟）" if late > 0 else ""
    tlog(db, t, actor, "首次联系居民" + tail, note, at)


def route(
    db: Session,
    t: Ticket,
    target: str,
    actor: str,
    at: datetime,
    *,
    order_id: int | None = None,
    tag: str = "off_topic",
    note: str = "",
    device_id: int | None = None,
) -> None:
    """分派。服务商：要关联服务单，生成服务商投诉；AI：生成 AI 反馈工单；
    设备运维指明了哪台设备：在运维监控开告警（真流程）；没指明的设备运维 / 物业：转过去等回单（模拟）。"""
    _need(t, "new")
    if target not in rules.TICKET_TARGETS:
        raise FlowError("分派去向不对")
    if t.type == "隐私安全" and target != "self":
        raise FlowError("隐私安全类只能客服自己处理，并报主管")
    if target == "provider":
        oid = order_id or t.order_id
        o = db.get(ServiceOrder, oid) if oid else None
        if not o:
            raise FlowError("转服务商要先关联是哪张服务单")
        if o.community_id != t.community_id:
            raise FlowError("这张服务单不是这个小区的")
        t.order_id = o.id
        c = fulfil.open_complaint(db, o, "resident", t.content, at, ticket=t)
        detail = f"投诉 #{c.id} · {o.provider.short}"
    elif target == "ai":
        if tag not in rules.FEEDBACK_TAGS:
            raise FlowError("AI 反馈的问题类型不对")
        f = Feedback(
            source="care",
            community_id=t.community_id,
            agent_id=t.agent_id,
            tag=tag,
            content=f"[{t.no}] {t.content}",
            status="pending",
            created_at=at,
            updated_at=at,
        )
        db.add(f)
        db.flush()
        t.feedback_id = f.id
        detail = f"AI 反馈 #{f.id} · {rules.FEEDBACK_TAGS[tag]}"
    elif target == "device" and device_id:
        a = _device_alarm(db, t, device_id, at)
        detail = f"运维监控告警 {a.no}"
    elif target in rules.TICKET_SIMULATED:
        t.ext_no = f"{SIM_PREFIX[target]}{t.id:05d}"
        detail = f"对方单号 {t.ext_no}（模拟）"
    else:
        detail = f"{actor} 自己处理"
    t.status, t.target, t.routed_at = "doing", target, at
    if target == "self":
        t.handler = actor
    tlog(db, t, actor, f"分派到{rules.TICKET_TARGETS[target]}", "；".join(x for x in (detail, note) if x), at)


def _device_alarm(db: Session, t: Ticket, device_id: int, at: datetime) -> DeviceAlarm:
    """居民报的设备问题：在运维监控对那台设备开一条故障告警（同类告警还没恢复的并进去）"""
    d = db.get(Device, device_id)
    if not d:
        raise FlowError("没有这台设备")
    if d.community_id != t.community_id:
        raise FlowError("这台设备不在这个小区")
    a = device.open_alarm(
        db, d, "fault", at, source="ticket", detail=f"{t.no}：{t.content}", ticket=t, actor=t.handler or SYSTEM
    )
    t.ext_no = a.no
    return a


def ticket_alarm(db: Session, t: Ticket) -> DeviceAlarm | None:
    """转到运维监控的告警（回访不满意会再开一条，取最新的）"""
    return db.scalar(select(DeviceAlarm).where(DeviceAlarm.ticket_id == t.id).order_by(DeviceAlarm.id.desc()))


def _done(db: Session, t: Ticket, result: str, actor: str, at: datetime) -> None:
    t.status, t.result, t.done_at = "visit", result, at
    t.visit_due = at + timedelta(hours=rules.VISIT_LIMIT_H)
    t.visit_tries = 0
    tlog(db, t, actor, f"{rules.TICKET_TARGETS[t.target]}处理完", result, at)


def finish_self(db: Session, t: Ticket, result: str, actor: str, at: datetime) -> None:
    _need(t, "doing")
    if t.target != "self":
        raise FlowError(f"这张单在{rules.TICKET_TARGETS[t.target]}处理，结果会自动同步回来")
    if not result.strip():
        raise FlowError("写一下处理结果")
    _done(db, t, result.strip(), actor, at)


def property_reply(db: Session, t: Ticket, result: str, actor: str, at: datetime) -> None:
    """物业在物业后台（中台 web/admin）处理完转给物业的工单、写回处理结果（D-230，B5-41）：
    不再只能模拟回单，工单照常进待回访、客服回访满意才办结。"""
    _need(t, "doing")
    if t.target != "property":
        raise FlowError("这张单没有转给物业处理")
    if not result.strip():
        raise FlowError("写一下物业的处理结果")
    _done(db, t, result.strip(), actor, at)


def sim_reply(db: Session, t: Ticket, result: str, at: datetime) -> None:
    """设备运维 / 物业回单（模拟对方系统）"""
    _need(t, "doing")
    if t.target not in rules.TICKET_SIMULATED:
        raise FlowError("只有转设备运维、物业的单是对方回单")
    if ticket_alarm(db, t):
        raise FlowError("这张单在运维监控处理，设备恢复后结果会自动同步回来")
    if not result.strip():
        raise FlowError("写一下对方的处理结果")
    _done(db, t, result.strip(), SIM_ACTOR[t.target], at)


def _child_done(db: Session, t: Ticket, now: datetime) -> tuple[datetime, str] | None:
    """服务商投诉 / AI 反馈 / 运维监控告警那边处理完了没有：(什么时候, 结果)"""
    if t.target == "provider":
        c = complaint_of(t)
        if c and c.status == "closed" and c.closed_at and c.closed_at <= now:
            res = f"判责：{rules.LIABILITY[c.liability]}，{c.judge_note}"
            if c.compensation:
                res += f"；赔付居民 ¥{c.compensation:g}"
            if c.liability == "provider":
                res += "；服务商已整改"
            return c.closed_at, res
    elif t.target == "ai":
        f = t.feedback
        if f and f.status in ("fixed", "closed") and f.updated_at <= now:
            how = rules.RESOLUTIONS.get(f.resolution or "", "")
            return f.updated_at, f"{how}：{f.solution}" if how else (f.solution or "反馈已关闭")
    elif t.target == "device":
        a = ticket_alarm(db, t)
        if a and a.status in ("recover", "close"):
            when = a.recovered_at or a.closed_at
            if when <= now:
                what = a.recover_note if a.recovered_at else f"{rules.ALARM_CLOSE_KINDS[a.close_kind]}：{a.close_note}"
                return when, f"运维监控 {a.no}：{what}"
    return None


def tick(db: Session, now: datetime) -> int:
    """到点处理：超时升级给主管（按时限当时的时间记）；服务商投诉 / AI 反馈处理完的转待回访。返回处理了几步。"""
    n = 0
    for t in db.scalars(select(Ticket).where(Ticket.status.in_(("new", "doing", "visit")))).all():
        done = _child_done(db, t, now) if t.status == "doing" else None
        stop = done[0] if done else now
        if not t.escalated:
            late = []
            if not t.responded_at and t.respond_due < now:
                late.append((t.respond_due, f"超过 {rules.TICKET_LIMIT[t.priority][0]:g} 小时没联系居民"))
            if t.status in ("new", "doing") and t.due_at < stop:
                late.append((t.due_at, f"超过处理时限（{rules.TICKET_LIMIT[t.priority][1]} 小时）"))
            if late:
                at, why = min(late)
                _escalate(db, t, why, at)
                n += 1
        if done:
            _done(db, t, done[1], SYSTEM, done[0])
            n += 1
    return n


# ---------------- 回访与办结 ----------------


def _can_close(t: Ticket, admin: bool, gov_reply: str) -> None:
    if t.escalated and not admin:
        raise FlowError("这张工单已升级给主管，要主管（管理员）来办结")
    if t.channel == "gov" and not gov_reply.strip():
        raise FlowError("12345 转办的要写回复 12345 平台的办理情况")


def _close(db: Session, t: Ticket, kind: str, actor: str, at: datetime, admin: bool, gov_reply: str) -> None:
    _can_close(t, admin, gov_reply)
    t.status, t.close_kind, t.closed_at = "closed", kind, at
    t.gov_reply = gov_reply.strip()
    tail = f"；已回复 12345：{t.gov_reply}" if t.gov_reply else ""
    what = rules.CLOSE_KINDS[kind] + (f" {t.score} 星" if kind == "satisfied" else "")
    tlog(db, t, actor, f"办结（{what}）", tail.lstrip("；"), at)


def visit(
    db: Session,
    t: Ticket,
    reached: bool,
    score: int | None,
    note: str,
    actor: str,
    at: datetime,
    *,
    admin: bool = False,
    gov_reply: str = "",
) -> str:
    """回访。没接通记一次，3 次没接通按未接通办结；接通了 3 星及以上办结，不满意退回原处理方重办。
    返回结果：tried / closed / reopened"""
    _need(t, "visit")
    if not reached:
        last = t.visit_tries + 1 >= rules.VISIT_MAX_TRIES
        if last:
            _can_close(t, admin, gov_reply)
        t.visit_tries += 1
        tlog(db, t, actor, f"回访未接通（第 {t.visit_tries} 次）", note, at)
        if last:
            _close(db, t, "unreachable", actor, at, admin, gov_reply)
            return "closed"
        return "tried"
    if score is None or not 1 <= score <= 5:
        raise FlowError("回访满意度是 1～5 星")
    t.responded_at = t.responded_at or at
    if score >= rules.SATISFIED_MIN:
        _can_close(t, admin, gov_reply)
        t.score = score
        tlog(db, t, actor, f"回访：{score} 星，满意", note, at)
        _close(db, t, "satisfied", actor, at, admin, gov_reply)
        return "closed"
    if not note.strip():
        raise FlowError("不满意要写居民怎么说，退回给处理方")
    _reopen(db, t, score, note.strip(), actor, at)
    return "reopened"


def _reopen(db: Session, t: Ticket, score: int, note: str, actor: str, at: datetime) -> None:
    """回访不满意：退回原处理方重办，处理时限从现在重新算"""
    t.reopens += 1
    tlog(db, t, actor, f"回访：{score} 星，不满意，退回重办（第 {t.reopens} 次）", note, at)
    t.status, t.result, t.done_at, t.visit_due, t.visit_tries = "doing", "", None, None, 0
    t.routed_at = at
    _limits(t, at)
    if t.target == "provider":
        c = fulfil.open_complaint(db, t.order, "resident", f"回访不满意，再次投诉：{note}", at, ticket=t)
        tlog(db, t, SYSTEM, "重新转服务商投诉处理", f"投诉 #{c.id} · {c.provider.short}", at)
    elif t.target == "ai":
        t.feedback.status, t.feedback.updated_at = "processing", at
        t.feedback.solution += f"\n（{at + CN:%m-%d} 回访居民仍不满意：{note}）"
        tlog(db, t, SYSTEM, "AI 反馈退回处理中", f"AI 反馈 #{t.feedback_id}", at)
    elif t.target == "device" and (a := ticket_alarm(db, t)):
        a = _device_alarm(db, t, a.device_id, at)
        tlog(db, t, SYSTEM, "重新转运维监控", f"告警 {a.no}", at)
    elif t.target in rules.TICKET_SIMULATED:
        t.ext_no = f"{SIM_PREFIX[t.target]}{t.id:05d}-{t.reopens + 1}"
        tlog(db, t, SYSTEM, f"重新转{rules.TICKET_TARGETS[t.target]}", f"对方单号 {t.ext_no}（模拟）", at)
    if t.reopens >= rules.REOPEN_ESCALATE:
        _escalate(db, t, f"回访不满意退回 {t.reopens} 次", at)


def withdraw(db: Session, t: Ticket, note: str, actor: str, at: datetime, *, admin=False, gov_reply="") -> None:
    """居民撤诉。已转服务商的投诉照常判责（平台要管服务质量），只是不再回访。"""
    _need(t, "new", "doing", "visit")
    if not note.strip():
        raise FlowError("写一下居民为什么撤诉")
    _can_close(t, admin, gov_reply)
    tlog(db, t, actor, "居民撤诉", note, at)
    _close(db, t, "withdrawn", actor, at, admin, gov_reply)


# ---------------- 现算的状态与统计 ----------------


def flags(t: Ticket, now: datetime) -> dict:
    """超时都是现算的，不存"""
    return {
        "respond_late": t.status != "closed" and not t.responded_at and t.respond_due < now,
        "overdue": t.status in ("new", "doing") and t.due_at < now,
        "visit_late": t.status == "visit" and bool(t.visit_due) and t.visit_due < now,
    }


def stats(rows: list[Ticket], now: datetime) -> dict:
    """近 30 天登记的工单：首次联系及时率、按时处理率、一次解决率、回访满意度、平均处理时长"""
    recent = [t for t in rows if t.created_at >= now - timedelta(days=30)]
    responded = [t for t in recent if t.responded_at or t.respond_due < now]
    done = [t for t in recent if t.done_at or t.due_at < now]
    closed = [t for t in recent if t.status == "closed" and t.close_kind != "withdrawn"]
    scored = [t.score for t in closed if t.score]
    hours = [(t.done_at - t.created_at).total_seconds() / 3600 for t in recent if t.done_at]

    def rate(xs, ok):
        return round(sum(map(ok, xs)) / len(xs), 3) if xs else None

    return {
        "total": len(recent),
        "respond_rate": rate(responded, lambda t: bool(t.responded_at) and t.responded_at <= t.respond_due),
        "ontime_rate": rate(done, lambda t: bool(t.done_at) and t.done_at <= t.due_at),
        "first_time_rate": rate(closed, lambda t: t.reopens == 0),
        "satisfaction": round(sum(scored) / len(scored), 2) if scored else None,
        "scored": len(scored),
        "avg_hours": round(sum(hours) / len(hours), 1) if hours else None,
    }
