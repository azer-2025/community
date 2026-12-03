"""AI 银发守护（A，D-103、D-138）：呼救链路、跌倒、每日报平安与未报平安两段式提醒、外出暂停、设备事件。

规则全在 rules/eldercare.py（docs/rules/eldercare.md），这里只照着执行，不经过大模型。

- 呼救、跌倒：trigger() 建告警 → 立即通知家属（第一联系人电话 + 短信 + 站内信，其余短信 + 站内信）→
  家属在居民端点「我知道了 / 我去处理」算确认；SOS_ESCALATE_AFTER 内没人确认，定时任务 eldercare.escalate 升级值班并建特急工单。
  定时任务线程每 20 秒才看一次，触发时另起一个计时器到点直接跑一次升级任务，保证 30 秒就升级。
- 报平安：checkin()；定时任务 eldercare.checkin 每分钟看一次谁过了时间没报：第一段提醒老人，第二段建「未报平安」告警通知家属。
- 家属 = 老人签了授权书、手机号是档案里登记的家属联系人（同 services/elders.py 的授权家属，D-208）。
"""

import threading
from datetime import date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..config import JOBS_ENABLED
from ..models.alerts import Alert, AlertEvent
from ..models.elders import Elder, FamilyContact
from ..models.houses import Resident
from ..models.notify import NotifyMessage
from ..models.staff import Staff
from ..models.tickets import Ticket
from ..rules import eldercare as rules
from ..rules.family_care import DEMO_STAFF
from ..rules.notify import CHANNELS
from ..timeutil import cn_date, cn_day_start, utcnow
from . import jobs, notify
from .tickets import create_ticket

BIZ = "eldercare"
NOTIFIED = "已通知家属："  # 通知家属那条告警事件的开头，居民端时间线据此判断「通知家属」这一步做了没有
SOS_KINDS = ("sos", "fall")
CLOSED = ("handled", "cancelled")


def _secs(d: timedelta) -> str:
    s = int(d.total_seconds())
    return f"{s} 秒" if s < 60 else f"{s // 60} 分钟"


def _channels_text(channels) -> str:
    return " + ".join(CHANNELS[c] for c in channels)


# ---------- 谁能看、谁是家属 ----------


def elder_of(db: Session, me: Resident) -> Elder | None:
    """我自己的老人档案（我是老人本人）；没有返回 None。"""
    return db.scalar(select(Elder).where(Elder.resident_id == me.id))


def lock_elder(db: Session, elder_id: int) -> Elder | None:
    """锁定并刷新老人记录，SQLite 联调和 PostgreSQL 共用同一写入顺序。"""
    db.execute(update(Elder).where(Elder.id == elder_id).values(id=Elder.id))
    return db.get(Elder, elder_id, populate_existing=True)


def is_family(elder: Elder, me: Resident) -> bool:
    return elder.consent_at is not None and bool(me.phone) and me.phone in {c.phone for c in elder.contacts}


def guarded(db: Session, me: Resident) -> list[Elder]:
    """我守护的老人：签了授权书、档案里登记的家属手机号是我的。"""
    if not me.phone:
        return []
    rows = db.scalars(
        select(Elder)
        .join(FamilyContact, FamilyContact.elder_id == Elder.id)
        .where(FamilyContact.phone == me.phone, Elder.consent_at.is_not(None))
        .order_by(Elder.id)
        .distinct()
    ).all()
    return [e for e in rows if e.resident_id != me.id]


def my_relation(elder: Elder, me: Resident) -> str:
    return next((c.relation for c in elder.contacts if c.phone == me.phone), "")


def viewable_elder(db: Session, me: Resident, elder_id: int) -> Elder:
    """老人本人或授权家属才能看；别人一律当作不存在。"""
    elder = db.get(Elder, elder_id)
    if not elder or not (elder.resident_id == me.id or is_family(elder, me)):
        raise HTTPException(404, "没有找到这位老人，或者您还不是登记的家属")
    return elder


def viewable_alert(db: Session, me: Resident, alert_id: int) -> Alert:
    alert = db.get(Alert, alert_id)
    if not alert:
        raise HTTPException(404, "没有这条告警")
    viewable_elder(db, me, alert.elder_id)
    return alert


def self_elder(db: Session, me: Resident) -> Elder:
    """老人本人用的接口：要有老人档案、签了授权书（B5-07：未签授权不启用呼救）。"""
    elder = elder_of(db, me)
    if not elder:
        raise HTTPException(403, "您还没有建老人档案，请找物业管家登记后再用")
    if elder.consent_at is None:
        raise HTTPException(403, "还没签银发守护授权书，请找物业管家签好后再用")
    return elder


# ---------- 状态 ----------


def device_online(elder: Elder, now: datetime) -> bool:
    return bool(elder.device_id and elder.device_seen_at and now - elder.device_seen_at <= rules.DEVICE_OFFLINE_AFTER)


def away_on(elder: Elder, day: date) -> bool:
    return bool(elder.away_from and elder.away_to and elder.away_from <= day <= elder.away_to)


def due_at(elder: Elder, day: date) -> datetime:
    """这位老人这一天该报平安的时间（库里的 UTC）。"""
    hh, mm = (int(x) for x in elder.checkin_time.split(":"))
    return cn_day_start(day) + timedelta(hours=hh, minutes=mm)


def active_alert(db: Session, elder: Elder) -> Alert | None:
    return db.scalar(
        select(Alert)
        .where(Alert.elder_id == elder.id, Alert.status.in_(rules.ACTIVE_STATUSES))
        .order_by(Alert.id.desc())
        .limit(1)
    )


def recent_alerts(db: Session, elder: Elder, limit: int = 20) -> list[Alert]:
    return list(db.scalars(select(Alert).where(Alert.elder_id == elder.id).order_by(Alert.id.desc()).limit(limit)))


def ticket_of(db: Session, alert: Alert) -> Ticket | None:
    return db.get(Ticket, alert.ticket_id) if alert.ticket_id else None


# ---------- 通知 ----------


def _bound(db: Session, phone: str) -> Resident | None:
    """用这个手机号绑定了居民端的居民（收站内信）；没绑定的只发短信、打电话。"""
    return db.scalar(select(Resident).where(Resident.phone == phone, Resident.activated).order_by(Resident.id).limit(1))


def notify_family(
    db: Session, alert: Alert, title: str, body: str, first: tuple[str, ...], others: tuple[str, ...]
) -> list[str]:
    """按档案里的先后通知家属，返回「儿子 张三（电话 + 短信 + 站内信）」这样的说明。"""
    elder = alert.elder
    done = []
    for i, c in enumerate(elder.contacts):
        resident = _bound(db, c.phone)
        channels = tuple(ch for ch in (first if i == 0 else others) if resident or ch != "app")
        if not channels:
            continue
        link = f"/s/elder/alert/{alert.id}"
        if resident:
            notify.send(db, biz=BIZ, title=title, body=body, link=link, channels=channels, resident=resident)
        else:
            notify.send(db, biz=BIZ, title=title, body=body, link=link, channels=channels, phone=c.phone)
        done.append(f"{c.relation} {c.name}（{_channels_text(channels)}）")
    return done


def _notify_elder(db: Session, elder: Elder, title: str, body: str, channels: tuple[str, ...]) -> str:
    """给老人本人发：绑定了居民端的发站内信，有手机号的打电话。返回用了哪些渠道（没法联系上返回空串）。"""
    resident = elder.resident if elder.resident and elder.resident.activated else None
    phone = elder.phone or (elder.resident.phone if elder.resident else "")
    used = []
    if resident and "app" in channels:
        notify.send(db, biz=BIZ, title=title, body=body, link="/s/elder/", channels=("app",), resident=resident)
        used.append("app")
    rest = tuple(c for c in channels if c != "app")
    if phone and rest:
        notify.send(db, biz=BIZ, title=title, body=body, channels=rest, phone=phone)
        used += rest
    return _channels_text(used) if used else ""


def _notify_duty(db: Session, alert: Alert, title: str, body: str) -> int:
    staff = db.scalars(select(Staff).where(Staff.role == "duty", Staff.active, Staff.username != DEMO_STAFF)).all()
    for s in staff:
        notify.send(db, biz=BIZ, title=title, body=body, link="/alerts", channels=("app",), staff=s)
    return len(staff)


# ---------- 呼救、跌倒 ----------


def _schedule_escalation() -> None:
    """定时任务线程 20 秒才看一次，这里到点直接跑一次升级任务；测试里不起线程（JOBS_ENABLED=0），直接调 jobs.run。"""
    if not JOBS_ENABLED:
        return
    timer = threading.Timer(rules.SOS_ESCALATE_AFTER.total_seconds() + 1, lambda: jobs.run("eldercare.escalate"))
    timer.daemon = True
    timer.start()


def trigger(db: Session, elder: Elder, kind: str, source: str, now: datetime | None = None) -> Alert:
    """呼救或跌倒：建告警、立即通知家属；已有进行中的呼救 / 跌倒告警时并进去，不重复打电话、不重复建单。不 commit。"""
    if kind not in SOS_KINDS or source not in rules.SOS_SOURCES:
        raise ValueError(f"呼救类型或来源不对：{kind} / {source}")
    now = now or utcnow()
    name = rules.ALERT_KIND[kind]
    current = db.scalar(
        select(Alert)
        .where(Alert.elder_id == elder.id, Alert.kind.in_(SOS_KINDS), Alert.status.in_(rules.ACTIVE_STATUSES))
        .order_by(Alert.id.desc())
        .limit(1)
    )
    if current:
        current.events.append(AlertEvent(at=now, text=f"{rules.SOS_SOURCES[source]}又报了一次{name}，并进这条告警"))
        db.flush()
        return current
    alert = Alert(elder=elder, kind=kind, status="open", created_at=now, source=source)
    alert.events.append(
        AlertEvent(at=now, text=f"{name}：{rules.SOS_SOURCES[source]}发起（设备 {elder.device_id or '—'}）")
    )
    db.add(alert)
    db.flush()
    if kind == "fall":
        # D-103：问老人本人和通知家属同时做，不因为多问一步推迟通知
        asked = _notify_elder(
            db, elder, "检测到您可能摔倒了", "没事请按 1 或在居民端点「我没事」，需要帮忙请按 2", ("app", "voice")
        )
        if asked:
            alert.events.append(AlertEvent(at=now, text=f"已问老人本人（{asked}）：没事请按 1，需要帮忙请按 2"))
    title = f"{elder.name}{'按了紧急呼救' if kind == 'sos' else '可能摔倒了'}"
    body = (
        f"{elder.house.label} {elder.name}{'刚刚按了紧急呼救' if kind == 'sos' else '的跌倒雷达报了跌倒'}，"
        f"请尽快联系老人，并在居民端点「我知道了」或「我去处理」。"
        f"{_secs(rules.SOS_ESCALATE_AFTER)}内没人确认会通知物业值班上门。情况危急请直接拨打 120。"
    )
    done = notify_family(db, alert, title, body, rules.SOS_FIRST_CHANNELS, rules.SOS_OTHER_CHANNELS)
    if done:
        alert.status = "notified"
        alert.events.append(AlertEvent(at=now, text=NOTIFIED + "、".join(done)))
    else:
        alert.events.append(
            AlertEvent(at=now, text=f"档案里没有家属联系人，{_secs(rules.SOS_ESCALATE_AFTER)}后直接升级值班")
        )
    db.flush()
    _schedule_escalation()
    return alert


def ack(db: Session, alert: Alert, me: Resident, action: str, now: datetime | None = None) -> Alert:
    """家属确认：我知道了 / 我去处理；跌倒还能点「是误报」，没升级前点了就解除。"""
    from .vault_emergency import close_alert, lock_alert

    alert = lock_alert(db, alert.id)
    if alert is None or not is_family(alert.elder, me):
        raise HTTPException(404, "没有这条告警")
    if action not in rules.ACK_ACTIONS:
        raise HTTPException(400, "请选「我知道了」或「我去处理」")
    if action == "false_alarm" and alert.kind != "fall":
        raise HTTPException(400, "只有跌倒告警能点「是误报」；按错了的呼救由物业值班核实后结案")
    if alert.status in CLOSED:
        raise HTTPException(400, "这条告警已经结束了")
    now = now or utcnow()
    who = f"{my_relation(alert.elder, me)} {me.name}".strip()
    label = rules.ACK_ACTIONS[action]
    if alert.acked_at is None:
        alert.acked_at, alert.acked_by, alert.ack_action = now, who, action
    if action == "false_alarm" and alert.status != "escalated":
        alert.status = "cancelled"
        alert.events.append(AlertEvent(at=now, text=f"{who} 点了「{label}」，告警解除，不升级值班"))
        close_alert(db, alert.id, now)
    elif alert.status == "escalated":
        alert.events.append(AlertEvent(at=now, text=f"{who} 点了「{label}」（已升级值班，值班员会一起跟进）"))
    else:
        alert.status = "acked"
        alert.events.append(AlertEvent(at=now, text=f"{who} 点了「{label}」，家属已确认，不再升级值班"))
    db.flush()
    return alert


def elder_safe(db: Session, alert: Alert, now: datetime | None = None) -> Alert:
    """老人本人点「我没事」：只对跌倒，升级值班前点了就解除（D-103 老人按 1）。"""
    from .vault_emergency import close_alert, lock_alert

    alert = lock_alert(db, alert.id)
    if alert is None:
        raise HTTPException(404, "没有这条告警")
    if alert.kind != "fall":
        raise HTTPException(400, "呼救不能自己取消，物业值班会打电话跟您核实")
    if alert.status in CLOSED:
        raise HTTPException(400, "这条告警已经结束了")
    if alert.status == "escalated":
        raise HTTPException(400, "已经通知物业值班了，值班员会打电话跟您核实")
    now = now or utcnow()
    alert.status = "cancelled"
    close_alert(db, alert.id, now)
    alert.events.append(AlertEvent(at=now, text="老人本人点了「我没事」，告警解除"))
    for r in [_bound(db, c.phone) for c in alert.elder.contacts]:
        if r:
            notify.send(db, biz=BIZ, title=f"{alert.elder.name}说没事", body="跌倒告警已解除。", resident=r)
    db.flush()
    return alert


def escalate(db: Session, alert: Alert, now: datetime) -> None:
    elder = alert.elder
    alert.status, alert.escalated_at = "escalated", now
    if alert.kind in SOS_KINDS:
        alert.events.append(AlertEvent(at=now, text=f"{_secs(rules.SOS_ESCALATE_AFTER)}内家属没有确认，已升级物业值班"))
        ticket = create_ticket(
            db,
            house_id=elder.house_id,
            resident_id=None,
            category="其他",
            urgency="critical",
            title=f"银发{rules.ALERT_KIND[alert.kind]}：{elder.name}",
            description=f"{elder.house.label} {elder.name}（{elder.age} 岁）{rules.SOS_SOURCES.get(alert.source, '')}"
            f"{rules.ALERT_KIND[alert.kind]}，家属未及时确认，请立即上门查看",
            source="alarm",
            actor="规则引擎",
            at=now,
        )
        alert.ticket_id = ticket.id
        alert.events.append(AlertEvent(at=now, text=f"已生成特急工单 {ticket.no}"))
    else:
        alert.events.append(
            AlertEvent(at=now, text=f"通知家属 {_secs(rules.CHECKIN_ESCALATE_AFTER)}没人确认，已升级物业值班")
        )
    n = _notify_duty(
        db, alert, f"{rules.ALERT_KIND[alert.kind]}：{elder.name}", f"{elder.house.label} {elder.name}，请尽快处置"
    )
    if n:
        alert.events.append(AlertEvent(at=now, text=f"已通知值班员 {n} 人"))


@jobs.every("eldercare.escalate", minutes=0.25)
def escalate_due(db: Session, now: datetime) -> int:
    """呼救、跌倒 30 秒没人确认升级值班并建特急工单；未报平安通知家属后没人确认升级值班。"""
    from .vault_emergency import lock_alert

    sos = db.scalars(
        select(Alert).where(
            Alert.kind.in_(SOS_KINDS),
            Alert.status.in_(("open", "notified")),
            Alert.created_at <= now - rules.SOS_ESCALATE_AFTER,
        )
    ).all()
    quiet = db.scalars(
        select(Alert).where(
            Alert.kind == "no_checkin",
            Alert.status.in_(("open", "notified")),
            Alert.created_at <= now - rules.CHECKIN_ESCALATE_AFTER,
        )
    ).all()
    total = 0
    for alert_id in sorted(a.id for a in [*sos, *quiet]):
        a = lock_alert(db, alert_id)
        if a is not None and a.status in ("open", "notified"):
            escalate(db, a, now)
            db.flush()
            total += 1
    return total


# ---------- 报平安 ----------


def checkin(db: Session, elder: Elder, how: str, now: datetime | None = None) -> Elder:
    resident_id = elder.resident_id
    locked = lock_elder(db, elder.id)
    if locked is None or locked.consent_at is None or locked.resident_id != resident_id:
        raise HTTPException(404, "没有找到已启用报平安的老人档案")
    record_checkin(db, locked, how, now)
    return locked


def record_checkin(db: Session, elder: Elder, how: str, now: datetime | None = None) -> None:
    """在老人行锁内推进最新确认时间，同一告警的解除和家属通知只处理一次。"""
    received_at = utcnow()
    now = now or received_at
    if now > received_at:
        raise HTTPException(400, "报平安时间不能晚于当前时间")
    today = cn_date(now)
    last_day, last_at = elder.last_checkin, elder.last_checkin_at
    if last_day is not None and today < last_day <= cn_date(received_at):
        return
    if last_at is not None and now <= last_at <= received_at and cn_date(last_at) == last_day:
        return

    elder.last_checkin, elder.last_checkin_at, elder.last_checkin_source = today, now, how
    opened = db.scalars(
        select(Alert).where(
            Alert.elder_id == elder.id,
            Alert.kind == "no_checkin",
            Alert.status.in_(rules.ACTIVE_STATUSES),
            Alert.created_at >= cn_day_start(today),
            Alert.created_at < cn_day_start(today + timedelta(days=1)),
        )
    ).all()
    for a in opened:
        a.status = "cancelled"
        a.events.append(AlertEvent(at=now, text=f"老人{how}报了平安，告警解除"))
        notify_family(db, a, f"{elder.name}报平安了", f"{elder.name}刚刚{how}报了平安，不用担心。", ("app",), ("app",))
    db.flush()


def confirm_voice_checkin(db: Session, call_id: str, key: str, at: datetime) -> None:
    """收到语音服务按键确认，只使用原外呼记录绑定的居民身份。"""
    if key != rules.VOICE_CHECKIN_KEY:
        raise HTTPException(400, "报平安请按确认键")
    call = db.scalar(
        select(NotifyMessage).where(
            NotifyMessage.biz == rules.MANUAL_FAMILY_REMINDER_BIZ,
            NotifyMessage.channel == "voice",
            NotifyMessage.target == "resident",
            NotifyMessage.provider == "aliyun",
            NotifyMessage.result == "sent",
            NotifyMessage.provider_msg_id == call_id,
        )
    )
    if call is None:
        raise HTTPException(404, "没有这条报平安外呼记录")
    started = call.created_at.replace(microsecond=0)
    if not started <= at <= min(utcnow(), started + rules.VOICE_CHECKIN_WINDOW):
        raise HTTPException(400, "外呼按键时间不在有效确认范围内")
    elder_id = db.scalar(select(Elder.id).where(Elder.resident_id == call.target_id))
    elder = lock_elder(db, elder_id) if elder_id is not None else None
    resident = db.get(Resident, call.target_id, populate_existing=True) if call.target_id is not None else None
    if not (
        elder
        and resident
        and resident.activated
        and resident.phone == call.phone
        and elder.consent_at is not None
        and elder.resident_id == resident.id
        and elder.house_id == resident.house_id
    ):
        raise HTTPException(404, "外呼对应的老人住户已失效")
    record_checkin(db, elder, "电话按键", at)


def set_away(db: Session, elder: Elder, start: date, end: date, note: str, who: str, today: date) -> Elder:
    if end < start:
        raise HTTPException(400, "回来的日子不能早于出门的日子")
    if end < today:
        raise HTTPException(400, "回来的日子已经过了")
    if (end - start).days + 1 > rules.AWAY_MAX_DAYS:
        raise HTTPException(400, f"一次最长暂停 {rules.AWAY_MAX_DAYS} 天，回来后再续")
    elder.away_from, elder.away_to, elder.away_note = start, end, note.strip()[:60]
    db.flush()
    return elder


def clear_away(db: Session, elder: Elder) -> Elder:
    elder.away_from = elder.away_to = None
    elder.away_note = ""
    db.flush()
    return elder


@jobs.every("eldercare.checkin", minutes=1)
def checkin_due(db: Session, now: datetime) -> int:
    """未报平安两段式：过了报平安时间先提醒老人本人，再过一段还没报建告警通知家属；外出暂停期间跳过。"""
    today = cn_date(now)
    day_start = cn_day_start(today)
    count = 0
    for e in db.scalars(select(Elder).where(Elder.consent_at.is_not(None)).order_by(Elder.id)).all():
        if e.last_checkin == today or away_on(e, today):
            continue
        due = due_at(e, today)
        if now < due + rules.CHECKIN_REMIND_AFTER:
            continue
        reminded = e.checkin_reminded_at if e.checkin_reminded_at and e.checkin_reminded_at >= day_start else None
        if reminded is None:
            _notify_elder(
                db,
                e,
                "今天还没报平安",
                f"{e.name}，今天还没报平安哦。身体好的话，在居民端点一下「今天我很好」。",
                rules.CHECKIN_REMIND_CHANNELS,
            )
            e.checkin_reminded_at = now
            count += 1
            continue
        if now < reminded + rules.CHECKIN_FAMILY_AFTER:
            continue
        exists = db.scalar(
            select(Alert.id).where(Alert.elder_id == e.id, Alert.kind == "no_checkin", Alert.created_at >= day_start)
        )
        if exists:
            continue
        alert = Alert(elder=e, kind="no_checkin", status="open", created_at=now, source="")
        alert.events.append(
            AlertEvent(
                at=reminded,
                text=f"今天 {e.checkin_time} 该报平安，过了 {_secs(rules.CHECKIN_REMIND_AFTER)}没报，已提醒老人本人",
            )
        )
        alert.events.append(AlertEvent(at=now, text=f"提醒后 {_secs(rules.CHECKIN_FAMILY_AFTER)}仍没报平安"))
        db.add(alert)
        db.flush()
        done = notify_family(
            db,
            alert,
            f"{e.name}今天还没报平安",
            f"{e.name}今天到 {e.checkin_time} 该报平安，提醒过也还没报。方便的话打个电话问问，并在居民端点「我知道了」。",
            rules.CHECKIN_FAMILY_CHANNELS,
            rules.CHECKIN_FAMILY_CHANNELS,
        )
        if done:
            alert.status = "notified"
            alert.events.append(AlertEvent(at=now, text=NOTIFIED + "、".join(done)))
        count += 1
    return count


# ---------- 设备 ----------


def device_event(
    db: Session, device_id: str, kind: str, at: datetime | None, battery: int | None
) -> tuple[Elder, Alert | None]:
    """设备统一事件（A2-57）：sos 按键、fall 跌倒、checkin 短按报平安、heartbeat 心跳；每个事件都算一次心跳。"""
    if kind not in rules.DEVICE_EVENTS:
        raise HTTPException(400, f"事件类型只能是：{'、'.join(rules.DEVICE_EVENTS)}")
    elder = db.scalar(select(Elder).where(Elder.device_id == device_id)) if device_id else None
    if not elder:
        raise HTTPException(404, f"设备 {device_id} 没有绑定老人")
    now = at or utcnow()
    if kind == "checkin":
        elder = lock_elder(db, elder.id)
        if elder is None or elder.device_id != device_id:
            raise HTTPException(404, f"设备 {device_id} 没有绑定老人")
        if elder.consent_at is None:
            raise HTTPException(403, "还没签银发守护授权书，无法报平安")
        record_checkin(db, elder, "按设备", now)
    if elder.device_seen_at is None or now >= elder.device_seen_at:
        elder.device_seen_at = now
        if battery is not None:
            elder.device_battery = battery
    alert = None
    if kind == "sos":
        alert = trigger(db, elder, "sos", "device", now)
    elif kind == "fall":
        alert = trigger(db, elder, "fall", "radar", now)
    db.flush()
    return elder, alert
