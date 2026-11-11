"""消息触达。

- 触达任务：草稿 → 待审核 → 已排期 → 发送中 → 已完成。提交时检查敏感词（风控的敏感词规则：拒答 / 转人工类命中不能提交，
  只标记类和营销的广告法极限词命中算警告，审核通过要写理由）；营销类只有管理员能审，通知类运营也能审但不能审自己建的；
  审核通过排期，到点由 tick 开始发送；排期前可以撤回改草稿。
- 受众按条件从居民账户里真实圈人，开始发送那一刻圈（之后注册的不算）；按渠道速度排开每个人的发送时刻。
- 频控按每个人「发送那一刻」判断，按顺序命中第一条就拦下并记原因：7 天内发过同样内容 / 已退订营销 / 夜间免打扰 /
  超每人每天上限 / 超营销每周上限；各类型过哪几条见 rules.MSG_KINDS。75 岁以上老人的短信、App 推送改智能音箱语音，
  没用过 App 的 App 推送改发短信。
- 发出之后是外部的事（短信网关 / 推送通道回执、居民点开、回 TD 退订），按渠道经验比例模拟：送达回执所有人都模拟，
  打开、退订只模拟演示数据里的居民，居民端真实居民不编造他打开了；智能体主动问候按居民真实的打开记录算送达。
- 系统自动发的消息（营销券开始日推送、NPS 问卷、会员到期提醒、活动评价邀请）在 tick 里从各自的业务记录收录成触达任务，
  不走审批，按各自类型过频控；被拦下的只是没收到这条消息，业务本身照常（券照样在账户里、问卷照样能在 App 里填）。
"""

import math
import random
import re
import zlib
from collections import defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import growth, rules
from .fulfil import FlowError, log
from .market import promo_rule
from .models import (
    BizEvent,
    Community,
    Coupon,
    Event,
    Membership,
    MsgPref,
    MsgSend,
    MsgTask,
    Promo,
    Resident,
    RiskRule,
    ServiceOrder,
    Survey,
)
from .services import get_setting, set_setting
from .timeutil import CN, cn_date, cn_day_start

SYSTEM = "系统"
CURSOR = "msg_sys_until"  # 系统消息收录到哪个时刻（UTC iso）


# ======================= 口径小工具 =======================


def digest(content: str) -> str:
    """内容指纹：去掉空白后比，换行、空格不同也算同样内容"""
    return f"{zlib.crc32(re.sub(r'\s+', '', content).encode()):08x}"


def quiet(at: datetime) -> bool:
    """北京时间是否在夜间免打扰时段"""
    start, end = rules.MSG_QUIET
    h = (at + CN).hour
    return h >= start or h < end


def text_of(kind: str, channel: str, content: str) -> str:
    """居民实际收到的文字：短信加签名，营销短信末尾加退订方式"""
    if channel != "sms":
        return content
    tail = f" {rules.MSG_UNSUB_SUFFIX}" if kind == "marketing" else ""
    return f"{rules.MSG_SMS_SIGN}{content}{tail}"


def segments(text: str) -> int:
    return max(1, math.ceil(len(text) / rules.MSG_SMS_CHARS))


def unit_cost(kind: str, channel: str, content: str) -> float:
    c = rules.MSG_CHANNELS[channel]["cost"]
    return round(c * segments(text_of(kind, channel, content)), 4) if channel == "sms" else c


def sensitive(db: Session, kind: str, content: str) -> dict:
    """敏感词检查：风控敏感词规则里拒答 / 转人工的命中不能发（block），只标记的命中、营销内容里的广告法极限词算警告（warn）"""
    out: dict[str, list] = {"block": [], "warn": []}
    for r in db.scalars(select(RiskRule).where(RiskRule.enabled).order_by(RiskRule.id)):
        hit = [w for w in r.words if w and w in content]
        if hit:
            out["warn" if r.action == "flag" else "block"].append({"rule": r.name, "words": hit})
    if kind == "marketing":
        hit = [w for w in rules.MSG_AD_WORDS if w in content]
        if hit:
            out["warn"].append({"rule": "广告法极限词", "words": hit})
    return out


def hits_text(items: list[dict]) -> str:
    return "；".join(f"{x['rule']}「{'、'.join(x['words'])}」" for x in items)


def _no(db: Session, at: datetime) -> str:
    day = (at + CN).strftime("%y%m%d")
    n = db.scalar(select(func.count(MsgTask.id)).where(MsgTask.no.like(f"CD-{day}-%"))) or 0
    return f"CD-{day}-{n + 1:02d}"


def audience_name(t: MsgTask) -> str:
    if t.source != "manual":
        return rules.MSG_SOURCE_AUDIENCE[t.source]
    name = rules.MSG_AUDIENCES[t.audience]
    if t.audience == "building":
        name = f"{t.building} 栋住户"
    elif t.audience == "category_90d":
        name = f"近 90 天下过{t.audience_category}单的"
    where = t.community.name if t.community else "全部小区"
    return f"{where} · {name}"


# ======================= 受众 =======================


def audience(
    db: Session,
    key: str,
    at: datetime,
    community_id: int | None = None,
    building: int | None = None,
    category: str = "",
) -> list[Resident]:
    """按条件真实圈人（at 那一刻已注册的、不是可疑注册的）"""
    on = cn_date(at)
    stmt = select(Resident).where(Resident.suspect == "", Resident.registered_at <= at).order_by(Resident.id)
    if community_id:
        stmt = stmt.where(Resident.community_id == community_id)
    rows = list(db.scalars(stmt))
    bound = [r for r in rows if r.bound_at and r.bound_at <= at]
    if key == "all":
        return rows
    if key == "bound":
        return bound
    if key == "building":
        return [r for r in bound if building_of(r.house) == building]
    if key == "elder":
        return [r for r in rows if (growth.age(r, on) or 0) >= rules.MSG_VOICE_AGE]
    if key == "dormant":
        return [r for r in rows if not growth.active_between(r, on - timedelta(days=rules.DORMANT_DAYS), on)]
    if key == "new_no_order":
        return [
            r
            for r in rows
            if (not r.first_order_at or r.first_order_at > at) and (on - cn_date(r.registered_at)).days <= 30
        ]
    if key == "category_90d":
        who = set(
            db.scalars(
                select(ServiceOrder.resident_id).where(
                    ServiceOrder.category == category,
                    ServiceOrder.status == "closed",
                    ServiceOrder.closed_at >= at - timedelta(days=90),
                    ServiceOrder.closed_at <= at,
                )
            )
        )
        return [r for r in rows if r.id in who]
    paid: dict[int, Membership] = {}
    for m in db.scalars(
        select(Membership).where(
            Membership.level.in_(rules.PAID_LEVELS),
            Membership.source != "trial",
            Membership.start_on <= on,
            Membership.end_on >= on,
        )
    ):
        if m.resident_id not in paid or m.end_on > paid[m.resident_id].end_on:
            paid[m.resident_id] = m
    if key == "members":
        return [r for r in rows if r.id in paid]
    if key == "member_expiring":
        return [r for r in rows if r.id in paid and (paid[r.id].end_on - on).days <= rules.MSG_EXPIRING_DAYS]
    raise FlowError("受众不对")


def building_of(house: str) -> int | None:
    """房屋里的楼栋号：演示数据是「3 栋 2 单元 1201」，居民端来的是「3栋2单元1201」"""
    m = re.match(r"\s*(\d+)\s*栋", house)
    return int(m.group(1)) if m else None


def screens(db: Session, community_id: int | None) -> list[Community]:
    """小区大屏按小区播：选了小区就是这个小区，没选是全部开通的小区"""
    if community_id:
        return [db.get(Community, community_id)]
    return list(db.scalars(select(Community).where(Community.active).order_by(Community.id)))


def unsubscribed(db: Session, at: datetime) -> set[int]:
    """at 那一刻已退订营销的居民"""
    return set(db.scalars(select(MsgPref.resident_id).where(MsgPref.marketing.is_(False), MsgPref.changed_at <= at)))


def actual_channel(channel: str, r: Resident, on: date) -> tuple[str, str]:
    """实际渠道：75 岁以上老人短信 / App 推送改语音；没用过 App 的 App 推送改短信"""
    if channel in rules.MSG_VOICE_FROM and (growth.age(r, on) or 0) >= rules.MSG_VOICE_AGE:
        return "voice", f"{rules.MSG_VOICE_AGE} 岁以上改语音"
    if channel == "app" and not r.first_use_at:
        return rules.MSG_APP_FALLBACK, "没用过 App 改短信"
    return channel, ""


# ======================= 新建 / 预估 / 审核 =======================


def _validate(db: Session, f: dict, at: datetime) -> None:
    if not f["title"].strip():
        raise FlowError("填标题")
    if f["kind"] not in rules.MSG_KINDS or not rules.MSG_KINDS[f["kind"]]["manual"]:
        raise FlowError("消息类型不对")
    if f["channel"] not in rules.MSG_TASK_CHANNELS:
        raise FlowError("渠道不对")
    if f["audience"] not in rules.MSG_AUDIENCES:
        raise FlowError("受众不对")
    if not f["content"].strip():
        raise FlowError("填发送内容")
    if len(f["content"]) > rules.MSG_MAX_CHARS:
        raise FlowError(f"内容最多 {rules.MSG_MAX_CHARS} 字")
    cid = f.get("community_id")
    if cid:
        c = db.get(Community, cid)
        if not c or not c.active:
            raise FlowError("小区不存在或没开通")
    if f["audience"] == "building" and (not cid or not f.get("building") or f["building"] < 1):
        raise FlowError("按楼栋发要选小区和第几栋")
    if f["audience"] == "category_90d" and f.get("audience_category") not in rules.CATEGORIES:
        raise FlowError("选按哪个品类圈人")
    if f["channel"] == "screen" and f["audience"] != "all":
        raise FlowError("小区大屏按小区播，受众选「全部已注册居民」，再选小区或全部小区")
    if f["kind"] == "marketing" and f["channel"] == "screen":
        raise FlowError("营销推广不上小区大屏")
    if f["kind"] != "urgent" and quiet(f["send_at"]):
        a, b = rules.MSG_QUIET
        raise FlowError(f"{a}:00～{b}:00 是夜间免打扰时段，只有紧急通知能排在这个时间")


def estimate(db: Session, f: dict, at: datetime) -> dict:
    """按此刻的受众预估：圈多少人、退订的会被拦、老人改语音、没用过 App 改短信、短信条数和费用、会不会拖进夜间、敏感词"""
    kind, channel, content = f["kind"], f["channel"], f["content"]
    check = sensitive(db, kind, content)
    text = text_of(kind, channel, content)
    if channel == "screen":
        n = len(screens(db, f.get("community_id")))
        zero = dict.fromkeys(("unsub", "voice", "fallback", "segments", "cost", "minutes"), 0)
        return {"audience": n, "unit": "块屏", **zero, "spill": "", "check": check, "text": text}
    people = audience(db, f["audience"], at, f.get("community_id"), f.get("building"), f.get("audience_category", ""))
    on = cn_date(at)
    off = unsubscribed(db, at) if kind == "marketing" else set()
    chans = [actual_channel(channel, r, on)[0] for r in people if r.id not in off]
    sms = sum(c == "sms" for c in chans)
    voice = sum(c == "voice" for c in chans)
    seg = segments(text_of(kind, "sms", content))
    per = rules.MSG_CHANNELS[channel]["per_min"]
    minutes = math.ceil(len(people) / per) if per else 0
    spill = ""
    if kind != "urgent" and minutes and not quiet(f["send_at"]):
        end = f["send_at"] + timedelta(minutes=minutes)
        if quiet(end):
            spill = f"按每分钟 {per} 条要发约 {minutes} 分钟，{rules.MSG_QUIET[0]}:00 以后排到的人会被夜间免打扰拦下"
    return {
        "audience": len(people),
        "unit": "人",
        "unsub": len([r for r in people if r.id in off]),
        "voice": voice,
        "fallback": sum(1 for r in people if r.id not in off and actual_channel(channel, r, on)[1].endswith("短信")),
        "segments": seg if sms else 0,
        "cost": round(sms * unit_cost(kind, "sms", content) + voice * rules.MSG_CHANNELS["voice"]["cost"], 2),
        "minutes": minutes,
        "spill": spill,
        "check": check,
        "text": text,
    }


FIELDS = ("title", "kind", "channel", "audience", "audience_category", "community_id", "building", "content", "send_at")


def _apply(t: MsgTask, f: dict) -> None:
    t.title, t.kind, t.channel, t.audience = f["title"].strip(), f["kind"], f["channel"], f["audience"]
    t.audience_category = f.get("audience_category", "") if f["audience"] == "category_90d" else ""
    t.community_id = f.get("community_id") or None
    t.building = f.get("building") if f["audience"] == "building" else None
    t.content = f["content"].strip()
    t.digest = digest(t.content)
    t.send_at = f["send_at"]


def create(db: Session, f: dict, actor: str, at: datetime) -> MsgTask:
    _validate(db, f, at)
    if f["send_at"] <= at:
        raise FlowError("发送时间要在现在之后")
    t = MsgTask(no=_no(db, at), creator=actor, created_at=at, status="draft")
    _apply(t, f)
    t.estimate = estimate(db, f, at)
    db.add(t)
    db.flush()
    log(
        db,
        "msg",
        t.id,
        actor,
        "新建触达任务",
        f"{audience_name(t)}，圈到 {t.estimate['audience']} {t.estimate['unit']}",
        at,
    )
    return t


def fields_of(t: MsgTask) -> dict:
    return {k: getattr(t, k) for k in FIELDS}


def _need(t: MsgTask, *status: str) -> None:
    if t.status not in status:
        allowed = "、".join(rules.MSG_STATUS[s] for s in status)
        raise FlowError(f"现在是「{rules.MSG_STATUS[t.status]}」，只有「{allowed}」才能这样操作")


def update(db: Session, t: MsgTask, f: dict, actor: str, at: datetime) -> None:
    _need(t, "draft")
    if t.source != "manual":
        raise FlowError("系统消息不能改")
    _validate(db, f, at)
    _apply(t, f)
    t.estimate = estimate(db, f, at)
    log(db, "msg", t.id, actor, "修改", f"{audience_name(t)}，圈到 {t.estimate['audience']} {t.estimate['unit']}", at)


def submit(db: Session, t: MsgTask, actor: str, at: datetime) -> None:
    _need(t, "draft")
    f = fields_of(t)
    _validate(db, f, at)
    if t.kind != "urgent" and t.send_at < at + timedelta(minutes=rules.MSG_MIN_LEAD_MIN):
        raise FlowError(f"发送时间至少要在 {rules.MSG_MIN_LEAD_MIN} 分钟以后（留出审核时间），改一下时间")
    est = estimate(db, f, at)
    if est["check"]["block"]:
        raise FlowError(f"内容命中敏感词：{hits_text(est['check']['block'])}，改了再提交")
    if not est["audience"]:
        raise FlowError("按这个条件一个人都圈不到，换个条件")
    t.check, t.estimate = est["check"], est
    t.status, t.submitted_at, t.opinion = "review", at, ""
    warn = f"；警告：{hits_text(est['check']['warn'])}" if est["check"]["warn"] else ""
    who = "管理员审批" if t.kind == "marketing" else "审核"
    log(db, "msg", t.id, actor, "提交审核", f"圈到 {est['audience']} {est['unit']}，等{who}{warn}", at)


def decide(db: Session, t: MsgTask, ok: bool, opinion: str, actor: str, role: str, at: datetime) -> None:
    _need(t, "review")
    if t.kind == "marketing" and role not in rules.MSG_MARKETING_APPROVERS:
        raise FlowError("营销推广要管理员审批")
    if role not in rules.WRITE_ROLES:
        raise FlowError("没有审核权限")
    if rules.MSG_NO_SELF_REVIEW and actor == t.creator and role != "admin":
        raise FlowError("不能审核自己建的任务，请其他同事审")
    opinion = opinion.strip()
    if not ok:
        if not opinion:
            raise FlowError("退回要写意见")
        t.status, t.opinion, t.reviewer, t.decided_at = "draft", opinion, actor, at
        log(db, "msg", t.id, actor, "退回修改", opinion, at)
        return
    if t.check.get("warn") and not opinion:
        raise FlowError(f"内容有警告（{hits_text(t.check['warn'])}），通过要写理由")
    note = ""
    if t.send_at <= at:
        if t.kind != "urgent":
            raise FlowError("排期时间已经过了，退回让创建人改时间")
        t.send_at, note = at, "排期时间已到，审核通过立即发送"
    t.status, t.opinion, t.reviewer, t.decided_at = "scheduled", opinion, actor, at
    when = f"{(t.send_at + CN):%m-%d %H:%M} 自动发送"
    log(db, "msg", t.id, actor, "审核通过，已排期", "；".join(x for x in (note or when, opinion) if x), at)


def withdraw(db: Session, t: MsgTask, reason: str, actor: str, at: datetime) -> None:
    _need(t, "scheduled")
    if t.send_at <= at:
        raise FlowError("已经到发送时间了，撤不回来")
    if not reason.strip():
        raise FlowError("撤回要写原因")
    t.status = "draft"
    log(db, "msg", t.id, actor, "撤回排期", f"{reason.strip()}；改好后要重新提交审核", at)


def set_pref(db: Session, r: Resident, marketing: bool, via: str, at: datetime, task_id: int | None = None) -> MsgPref:
    """改营销消息偏好（退订 / 恢复）。客服登记的和模拟居民回 TD 的都走这里"""
    p = db.scalar(select(MsgPref).where(MsgPref.resident_id == r.id))
    now_on = p.marketing if p and p.changed_at <= at else True
    if now_on == marketing:
        raise FlowError("已经退订了" if not marketing else "没有退订过")
    if not p:
        p = MsgPref(resident_id=r.id)
        db.add(p)
    p.marketing, p.changed_at, p.via, p.task_id = marketing, at, via[:40], task_id
    db.flush()
    return p


# ======================= 发送 =======================


def _queue(db: Session, t: MsgTask, people: list[tuple[int | None, int]], at: datetime) -> int:
    """按渠道速度排开每个人的发送时刻（people = [(居民, 小区)]，已经在这个任务里的跳过：同一任务每人只发一次）"""
    have = set(db.scalars(select(MsgSend.resident_id).where(MsgSend.task_id == t.id))) if t.id else set()
    per = rules.MSG_CHANNELS[t.channel]["per_min"]
    rows = []
    for rid, cid in people:
        if rid is not None and rid in have:
            continue
        have.add(rid)
        plan = at + timedelta(seconds=len(rows) * 60 / per) if per else at
        rows.append(MsgSend(task_id=t.id, resident_id=rid, community_id=cid, channel=t.channel, plan_at=plan))
    db.add_all(rows)
    if rows:
        last = rows[-1].plan_at
        t.last_plan_at = max(t.last_plan_at or last, last)
    return len(rows)


def start(db: Session, t: MsgTask) -> int:
    """到排期时间：按此刻的受众圈人、排队"""
    at = t.send_at
    if t.channel == "screen":
        people = [(None, c.id) for c in screens(db, t.community_id)]
    else:
        rs = audience(db, t.audience, at, t.community_id, t.building, t.audience_category)
        people = [(r.id, r.community_id) for r in rs]
    t.status, t.started_at, t.last_plan_at = "sending", at, at
    n = _queue(db, t, people, at)
    per = rules.MSG_CHANNELS[t.channel]["per_min"]
    unit = "块屏" if t.channel == "screen" else "人"
    how = f"，按每分钟 {per} 条约 {math.ceil(n / per)} 分钟发完" if per and n else ""
    log(db, "msg", t.id, SYSTEM, "开始发送", f"按此刻的受众圈到 {n} {unit}{how}", at)
    return n


def _recent(db: Session, rids: set[int], since: datetime) -> dict[int, list[tuple[datetime, str, str]]]:
    """这些居民 since 以后发出去的消息：(发出时刻, 类型, 内容指纹)"""
    out: dict[int, list[tuple[datetime, str, str]]] = defaultdict(list)
    if not rids:
        return out
    rows = db.execute(
        select(MsgSend.resident_id, MsgSend.sent_at, MsgTask.kind, MsgTask.digest)
        .join(MsgTask, MsgTask.id == MsgSend.task_id)
        .where(MsgSend.status == "sent", MsgSend.sent_at >= since, MsgSend.resident_id.is_not(None))
    )
    for rid, at, kind, dg in rows:
        if rid in rids:
            out[rid].append((at, kind, dg))
    return out


def blocked_by(t: MsgTask, at: datetime, hist: list[tuple[datetime, str, str]], pref: MsgPref | None) -> str:
    """发送那一刻的频控：按顺序命中第一条返回原因（空 = 放行）"""
    for c in rules.MSG_KINDS[t.kind]["checks"]:
        if c == "dup":
            since = at - timedelta(days=rules.MSG_DUP_DAYS)
            if any(since < h[0] <= at and h[2] == t.digest for h in hist):
                return c
        elif c == "unsub":
            if pref and not pref.marketing and pref.changed_at <= at:
                return c
        elif c == "night":
            if quiet(at):
                return c
        elif c == "daily":
            day = cn_date(at)
            n = sum(1 for h in hist if h[0] <= at and cn_date(h[0]) == day and rules.MSG_KINDS[h[1]]["counted"])
            if n >= rules.MSG_DAILY_MAX:
                return c
        elif c == "weekly":
            since = at - timedelta(days=rules.MSG_WEEK_DAYS)
            if sum(1 for h in hist if since < h[0] <= at and h[1] == "marketing") >= rules.MSG_WEEKLY_MARKETING_MAX:
                return c
    return ""


def _react(
    db: Session, s: MsgSend, t: MsgTask, r: Resident | None, receipt: datetime, rnd: random.Random, prefs: dict
) -> None:
    """送达之后：模拟居民点开、营销退订（居民端真实居民不模拟）"""
    if r is None or r.hub_id is not None:
        return
    c = rules.MSG_CHANNELS[s.channel]
    end = s.sent_at + timedelta(hours=rules.MSG_CHANNELS[t.channel]["window_h"])
    if c["open"] and rnd.random() < c["open"] * (0.5 + r.stick):
        s.opened_at = min(receipt + timedelta(minutes=rnd.expovariate(1 / 90)), end - timedelta(minutes=1))
    if t.kind == "marketing" and rnd.random() < c["unsub"]:
        s.unsub_at = (s.opened_at or receipt) + timedelta(minutes=rnd.randint(1, 30))
        p = prefs[r.id] if r.id in prefs else db.scalar(select(MsgPref).where(MsgPref.resident_id == r.id))
        if p and not p.marketing and p.changed_at <= s.unsub_at:
            return
        if not p:
            p = MsgPref(resident_id=r.id)
            db.add(p)
        prefs[r.id] = p
        via = "回 TD 退订" if s.channel == "sms" else f"{c['name']}里点了退订"
        p.marketing, p.changed_at, p.via, p.task_id = False, s.unsub_at, via, t.id


def dispatch(db: Session, now: datetime) -> int:
    """到了发送时刻的逐个过频控：拦下记原因，放行的发出并模拟回执。按发送时刻先后处理，多个任务交错也按真实顺序算条数"""
    sends = list(
        db.scalars(
            select(MsgSend)
            .where(MsgSend.status == "queued", MsgSend.plan_at <= now)
            .order_by(MsgSend.plan_at, MsgSend.id)
        )
    )
    if not sends:
        return 0
    tasks = {t.id: t for t in db.scalars(select(MsgTask).where(MsgTask.id.in_({s.task_id for s in sends})))}
    rids = {s.resident_id for s in sends if s.resident_id is not None}
    people = {r.id: r for r in db.scalars(select(Resident).where(Resident.id.in_(rids)))} if rids else {}
    prefs = {p.resident_id: p for p in db.scalars(select(MsgPref).where(MsgPref.resident_id.in_(rids)))}
    since = sends[0].plan_at - timedelta(days=max(rules.MSG_DUP_DAYS, rules.MSG_WEEK_DAYS))
    hist = _recent(db, rids, since)
    for s in sends:
        t = tasks[s.task_id]
        at = s.plan_at
        r = people.get(s.resident_id) if s.resident_id is not None else None
        if r is None:  # 小区大屏：不针对个人，只看夜间
            reason = "night" if "night" in rules.MSG_KINDS[t.kind]["checks"] and quiet(at) else ""
        else:
            reason = blocked_by(t, at, hist[r.id], prefs.get(r.id))
        if reason:
            s.status, s.block = "blocked", reason
            continue
        s.status, s.sent_at = "sent", at
        if r is not None:
            s.channel, s.note = actual_channel(t.channel, r, cn_date(at))
            hist[r.id].append((at, t.kind, t.digest))
        s.cost = unit_cost(t.kind, s.channel, t.content)
        if s.channel == "agent":
            continue  # 居民打开生活助手才弹出，按打开记录补回执（resolve_agent）
        rnd = random.Random(f"msg-{t.id}-{s.resident_id}-{s.community_id}")
        c = rules.MSG_CHANNELS[s.channel]
        s.receipt_at = at + timedelta(seconds=rnd.randint(3, 120))
        s.result = "delivered" if rnd.random() < c["deliver"] else "failed"
        if s.result == "delivered":
            _react(db, s, t, r, s.receipt_at, rnd, prefs)
    db.flush()
    for t in tasks.values():
        left = db.scalar(select(func.count(MsgSend.id)).where(MsgSend.task_id == t.id, MsgSend.status == "queued"))
        if not left:
            st = task_stats(db, [t.id], t.last_plan_at)[t.id]
            blocked = "、".join(f"{rules.MSG_CHECKS[k]} {v}" for k, v in st["blocked_by"].items() if v)
            note = f"发出 {st['sent']}，频控拦下 {st['blocked']}" + (f"（{blocked}）" if blocked else "")
            log(db, "msg", t.id, SYSTEM, "发送完毕", note, t.last_plan_at)
    return len(sends)


def resolve_agent(db: Session, now: datetime) -> int:
    """智能体主动问候：发出后 3 天内（含当天）居民打开过生活助手就算送达（按居民真实的打开记录）；
    3 天都没打开记送达失败。模拟居民的打开记录补到昨天，所以要等这 3 天都模拟完才判失败"""
    pending = db.execute(
        select(MsgSend.id, MsgSend.sent_at, Resident.active)
        .join(Resident, Resident.id == MsgSend.resident_id)
        .where(MsgSend.status == "sent", MsgSend.channel == "agent", MsgSend.result == "")
    ).all()
    today = growth.dnum(cn_date(now))
    due: dict[int, int | None] = {}  # 要出回执的：打开的那天（None = 3 天都没打开）
    for sid, sent_at, active in pending:
        d0 = growth.dnum(cn_date(sent_at))
        last = d0 + rules.MSG_AGENT_DAYS - 1
        day = next((x for x in active if d0 <= x <= min(last, today)), None)
        if day is not None or last < today:  # 3 天都过完了（模拟居民的打开记录 growth.tick 已补到昨天）
            due[sid] = day
    if not due:
        return 0
    prefs: dict[int, MsgPref] = {}
    for s in db.scalars(select(MsgSend).where(MsgSend.id.in_(due)).order_by(MsgSend.id)):
        r, t, day = s.resident, s.task, due[s.id]
        if day is None:
            last = growth.dnum(cn_date(s.sent_at)) + rules.MSG_AGENT_DAYS - 1
            s.result, s.receipt_at = "failed", cn_day_start(growth.dday(last + 1))
            continue
        rnd = random.Random(f"msg-{t.id}-{s.resident_id}-{s.community_id}")
        at = cn_day_start(growth.dday(day)) + timedelta(minutes=rnd.randint(8 * 60, 21 * 60))
        if at <= s.sent_at:
            at = s.sent_at + timedelta(minutes=rnd.randint(5, 90))
        s.result, s.receipt_at = "delivered", min(at, now)
        _react(db, s, t, r, s.receipt_at, rnd, prefs)
    return len(due)


def finish(db: Session, now: datetime) -> int:
    """都发完、回执统计期过了 → 已完成（按回执截止那一刻记）"""
    n = 0
    for t in db.scalars(select(MsgTask).where(MsgTask.status == "sending").order_by(MsgTask.send_at)):
        end = (t.last_plan_at or t.send_at) + timedelta(hours=rules.MSG_CHANNELS[t.channel]["window_h"])
        if end > now:
            continue
        waiting = db.scalar(
            select(func.count(MsgSend.id)).where(
                MsgSend.task_id == t.id,
                (MsgSend.status == "queued") | ((MsgSend.status == "sent") & (MsgSend.result == "")),
            )
        )
        if waiting:
            continue
        t.status, t.done_at = "done", end
        st = task_stats(db, [t.id], end)[t.id]
        opened = f"，打开 {st['opened']}" if st["sim_delivered"] else ""
        unsub = f"，退订 {st['unsub']}" if st["unsub"] else ""
        note = f"送达 {st['delivered']} / 发出 {st['sent']}{opened}{unsub}"
        log(db, "msg", t.id, SYSTEM, "回执截止，已完成", note, end)
        n += 1
    return n


# ======================= 系统消息收录 =======================


def _system_task(
    db: Session, source: str, ref: str, title: str, kind: str, content: str, at: datetime, reviewer: str
) -> MsgTask:
    t = db.scalar(select(MsgTask).where(MsgTask.source == source, MsgTask.source_ref == ref))
    if t:
        if t.status == "done":
            t.status, t.done_at = "sending", None
        return t
    t = MsgTask(
        no=_no(db, at),
        title=title[:60],
        kind=kind,
        channel="app",
        audience="all",
        content=content,
        digest=digest(content),
        send_at=at,
        status="sending",
        source=source,
        source_ref=ref,
        creator=SYSTEM,
        reviewer=reviewer,
        created_at=at,
        submitted_at=at,
        decided_at=at,
        started_at=at,
        last_plan_at=at,
    )
    db.add(t)
    db.flush()
    log(db, "msg", t.id, SYSTEM, "系统自动发送", f"{rules.MSG_SOURCES[source]}；{reviewer}", at)
    return t


def collect(db: Session, now: datetime) -> int:
    """把 (上次收录到, now] 之间系统自动发的消息记成触达任务：营销券开始日推送、NPS 问卷、会员到期提醒、活动评价邀请"""
    cur = get_setting(db, CURSOR)
    if not cur:
        set_setting(db, CURSOR, now.isoformat())
        return 0
    since = datetime.fromisoformat(cur)
    if since >= now:
        return 0
    n = 0

    def people(ids) -> list[tuple[int, int]]:
        ids = list(dict.fromkeys(i for i in ids if i))
        if not ids:
            return []
        rows = db.execute(select(Resident.id, Resident.community_id).where(Resident.id.in_(ids)))
        cid = dict(rows.all())
        return [(i, cid[i]) for i in ids if i in cid]

    for p in db.scalars(select(Promo).where(Promo.issued_at > since, Promo.issued_at <= now).order_by(Promo.issued_at)):
        ids = db.scalars(select(Coupon.resident_id).where(Coupon.promo_id == p.id).order_by(Coupon.id))
        content = f"{promo_rule(p)}，{p.start_on:%m-%d}～{p.end_on:%m-%d} 可用，券已放进您的账户，点开领取"
        reviewer = f"随营销券 {p.no} 审批（{p.decided_by}）"
        t = _system_task(db, "promo", str(p.id), f"营销券推送：{p.name}", "marketing", content, p.issued_at, reviewer)
        n += _queue(db, t, people(ids), p.issued_at)
    nps: dict[str, list[Survey]] = defaultdict(list)
    for s in db.scalars(
        select(Survey).where(Survey.source == "nps", Survey.sent_at > since, Survey.sent_at <= now).order_by(Survey.id)
    ):
        nps[f"{cn_date(s.sent_at):%Y-%m}"].append(s)
    for month, rows in nps.items():
        at = min(s.sent_at for s in rows)
        content = "您愿意把汉阳澍社区服务推荐给亲友吗？花 1 分钟打个分，7 天内有效。"
        t = _system_task(db, "nps", month, f"{month} NPS 满意度问卷", "notice", content, at, "满意度每月 1 日自动推送")
        n += _queue(db, t, people(s.resident_id for s in rows), at)
    renew: dict[date, list[BizEvent]] = defaultdict(list)
    for e in db.scalars(
        select(BizEvent)
        .where(BizEvent.kind == "member", BizEvent.action == "到期提醒", BizEvent.at > since, BizEvent.at <= now)
        .order_by(BizEvent.at, BizEvent.id)
    ):
        renew[cn_date(e.at)].append(e)
    for day, rows in renew.items():
        at = min(e.at for e in rows)
        content = "您的付费会员 7 天内到期：开了自动续费的到期次日自动扣款，没开的到期后恢复普通会员，可在 App 里续费。"
        reviewer = "会员到期前 7 天自动提醒"
        t = _system_task(db, "renew", day.isoformat(), f"会员到期提醒 {day:%m-%d}", "service", content, at, reviewer)
        n += _queue(db, t, people(e.ref_id for e in rows), at)
    for b in db.scalars(
        select(BizEvent)
        .where(BizEvent.kind == "event", BizEvent.action == "活动结束", BizEvent.at > since, BizEvent.at <= now)
        .order_by(BizEvent.at)
    ):
        e = db.get(Event, b.ref_id)
        content = f"感谢参加「{e.name}」，花 1 分钟给活动打个分，帮我们把下次办得更好。"
        reviewer = "活动结束自动邀请到场居民评价"
        t = _system_task(db, "event", str(e.id), f"活动评价邀请：{e.name}", "service", content, b.at, reviewer)
        n += _queue(db, t, people(s.resident_id for s in e.signups if s.status == "arrived"), b.at)
    set_setting(db, CURSOR, now.isoformat())
    return n


# ======================= tick =======================


def tick(db: Session, now: datetime) -> int:
    """收录系统消息 → 到排期的开始发送 → 到点的逐个过频控发出 → 智能体问候按打开记录补回执 → 回执截止的完成"""
    n = collect(db, now)
    for t in db.scalars(
        select(MsgTask).where(MsgTask.status == "scheduled", MsgTask.send_at <= now).order_by(MsgTask.send_at)
    ):
        start(db, t)
        n += 1
    db.flush()
    n += dispatch(db, now)
    n += resolve_agent(db, now)
    n += finish(db, now)
    return n


# ======================= 统计 =======================


def _zero() -> dict:
    return {
        "planned": 0,
        "queued": 0,
        "blocked": 0,
        "sent": 0,
        "delivered": 0,
        "failed": 0,
        "opened": 0,
        "sim_delivered": 0,
        "unsub": 0,
        "cost": 0.0,
        "blocked_by": {k: 0 for k in rules.MSG_CHECKS},
        "by_channel": {},
        "failed_by": {},
        "notes": {},
    }


def task_stats(db: Session, ids: list[int], now: datetime) -> dict[int, dict]:
    """每个任务到 now 为止：圈到、拦下（按原因）、发出（按实际渠道）、送达、失败、打开（只算模拟居民）、退订、费用"""
    out = {i: _zero() for i in ids}
    if not ids:
        return out
    rows = db.execute(
        select(
            MsgSend.task_id,
            MsgSend.status,
            MsgSend.block,
            MsgSend.channel,
            MsgSend.note,
            MsgSend.result,
            MsgSend.receipt_at,
            MsgSend.opened_at,
            MsgSend.unsub_at,
            MsgSend.cost,
            MsgSend.resident_id,
            Resident.hub_id,
        )
        .outerjoin(Resident, Resident.id == MsgSend.resident_id)
        .where(MsgSend.task_id.in_(ids))
    )
    for tid, status, block, ch, note, result, rec, opened, unsub, cost, rid, hub in rows:
        st = out[tid]
        st["planned"] += 1
        if status == "queued":
            st["queued"] += 1
            continue
        if status == "blocked":
            st["blocked"] += 1
            st["blocked_by"][block] += 1
            continue
        st["sent"] += 1
        st["cost"] += cost
        st["by_channel"][ch] = st["by_channel"].get(ch, 0) + 1
        if note:
            st["notes"][note] = st["notes"].get(note, 0) + 1
        if rec and rec <= now:
            if result == "delivered":
                st["delivered"] += 1
                if rid is not None and hub is None:
                    st["sim_delivered"] += 1
            elif result == "failed":
                st["failed"] += 1
                st["failed_by"][ch] = st["failed_by"].get(ch, 0) + 1
        if opened and opened <= now:
            st["opened"] += 1
        if unsub and unsub <= now:
            st["unsub"] += 1
    for st in out.values():
        st["cost"] = round(st["cost"], 2)
    return out


def overview(db: Session, now: datetime) -> dict:
    """本月（北京时间）触达人次、送达率、打开率、费用；本月被频控拦下（按原因）；近 30 天各条规则拦下 / 改发；退订人数"""
    today = cn_date(now)
    m0 = cn_day_start(today.replace(day=1))
    d30 = cn_day_start(today - timedelta(days=29))
    month = list(
        db.execute(
            select(
                MsgSend.resident_id,
                MsgSend.result,
                MsgSend.receipt_at,
                MsgSend.opened_at,
                MsgSend.cost,
                Resident.hub_id,
            )
            .outerjoin(Resident, Resident.id == MsgSend.resident_id)
            .where(MsgSend.status == "sent", MsgSend.sent_at >= m0, MsgSend.sent_at <= now)
        )
    )
    person = [r for r in month if r.resident_id is not None]
    back = [r for r in person if r.receipt_at and r.receipt_at <= now and r.result]
    deliv = [r for r in back if r.result == "delivered"]
    sim = [r for r in deliv if r.hub_id is None]
    blocked = db.execute(
        select(MsgSend.block, func.count(MsgSend.id))
        .where(MsgSend.status == "blocked", MsgSend.plan_at >= m0, MsgSend.plan_at <= now)
        .group_by(MsgSend.block)
    ).all()
    b30 = dict(
        db.execute(
            select(MsgSend.block, func.count(MsgSend.id))
            .where(MsgSend.status == "blocked", MsgSend.plan_at >= d30, MsgSend.plan_at <= now)
            .group_by(MsgSend.block)
        ).all()
    )
    n30 = dict(
        db.execute(
            select(MsgSend.note, func.count(MsgSend.id))
            .where(MsgSend.status == "sent", MsgSend.note != "", MsgSend.sent_at >= d30, MsgSend.sent_at <= now)
            .group_by(MsgSend.note)
        ).all()
    )
    tasks = db.scalar(
        select(func.count(func.distinct(MsgSend.task_id))).where(MsgSend.sent_at >= m0, MsgSend.sent_at <= now)
    )
    return {
        "month": f"{today:%Y-%m}",
        "reach": len(person),
        "tasks": tasks or 0,
        "receipts": len(back),
        "delivered": len(deliv),
        "sim_delivered": len(sim),
        "opened": sum(1 for r in sim if r.opened_at and r.opened_at <= now),
        "cost": round(sum(r.cost for r in month), 2),
        "blocked": {k: 0 for k in rules.MSG_CHECKS} | dict(blocked),
        "blocked_30d": {k: 0 for k in rules.MSG_CHECKS} | b30,
        "voice_30d": sum(v for k, v in n30.items() if "语音" in k),
        "fallback_30d": sum(v for k, v in n30.items() if "短信" in k),
        "unsubscribed": len(unsubscribed(db, now)),
    }
