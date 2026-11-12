"""银发守护演示数据（A，D-138）：设备心跳与电量、今天的报平安时间；演示登录的居民守护两位老人：

- 第一位建了档案、本人也绑定了居民端的老人（和用药提醒演示是同一位，seed/medication.py 已把演示居民登记成家属）：
  有一条走完全程的呼救（通知家属 → 30 秒没人确认升级值班 → 特急工单 → 值班处置）、一条家属点了「是误报」的跌倒、
  一条补报了平安自动解除的未报平安；家属在居民端点「用老人的手机看看」能切到老人本人的大按钮页面。
- 第二位老人这几天外出，暂停了报平安。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.alerts import Alert, AlertEvent
from ..models.elders import Elder, FamilyContact
from ..models.houses import Building, House, Resident
from ..rules import eldercare as rules
from ..services.eldercare import NOTIFIED
from ..services.tickets import create_ticket
from ..timeutil import cn_date, cn_day_start

REQUIRES = ("houses", "elders", "alerts", "medication", "staff", "tickets")
DEMO_BUILDING = "1栋"  # 和 routers/dev_demo.py 的演示楼一致


def _demo(db: Session) -> Resident | None:
    return db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()


def _ensure_contact(elder: Elder, r: Resident, relation: str) -> None:
    if r.phone not in {c.phone for c in elder.contacts}:
        elder.contacts.append(FamilyContact(name=r.name, phone=r.phone, relation=relation, priority=1))
        # 演示居民排第一联系人，呼救时电话先打给他
        for i, c in enumerate(sorted(elder.contacts, key=lambda c: (c.phone != r.phone, c.priority))):
            c.priority = i + 1
        elder.contacts.sort(key=lambda c: c.priority)


def _ev(a: Alert, at: datetime, text: str) -> None:
    a.events.append(AlertEvent(at=at, text=text))


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    today = cn_date(now)
    elders = db.scalars(select(Elder).order_by(Elder.id)).all()
    for e in elders:
        if e.device_id:
            # 大多在线；最后一位设备 1 小时没心跳（离线）
            e.device_seen_at = now - (
                timedelta(hours=1) if e is elders[-1] else timedelta(seconds=rng.randint(20, 280))
            )
            e.device_battery = rng.randint(35, 100)
        if e.last_checkin == today:
            hh, mm = (int(x) for x in e.checkin_time.split(":"))
            at = cn_day_start(today) + timedelta(hours=hh, minutes=mm - rng.randint(5, 50))
            e.last_checkin_at = min(at, now)

    demo = _demo(db)
    mine = [e for e in elders if e.resident_id is not None]
    if demo is None or not mine:
        return
    first = mine[0]
    if first.resident_id == demo.id and len(mine) > 1:
        first = mine[1]
    first.consent_at = first.consent_at or now - timedelta(days=5)
    first.resident.activated = True
    _ensure_contact(first, demo, "子女")
    son = first.contacts[0]

    # 一条走完全程的呼救（3 天前）
    at = now - timedelta(days=3, hours=2)
    a = Alert(elder=first, kind="sos", status="handled", created_at=at, source="device")
    _ev(a, at, f"紧急呼救：{rules.SOS_SOURCES['device']}发起（设备 {first.device_id}）")
    _ev(a, at + timedelta(seconds=2), f"{NOTIFIED}{son.relation} {son.name}（短信 + 语音外呼 + 站内信）")
    esc = at + rules.SOS_ESCALATE_AFTER
    a.escalated_at = esc
    _ev(a, esc, "30 秒内家属没有确认，已升级物业值班")
    ticket = create_ticket(
        db,
        house_id=first.house_id,
        resident_id=None,
        category="其他",
        urgency="critical",
        title=f"银发紧急呼救：{first.name}",
        description=f"{first.house.label} {first.name}（{first.age} 岁）呼救设备紧急呼救，家属未及时确认，请立即上门查看",
        source="alarm",
        actor="规则引擎",
        at=esc,
    )
    ticket.status, ticket.finished_at = "done", esc + timedelta(minutes=14)
    a.ticket_id = ticket.id
    _ev(a, esc, f"已生成特急工单 {ticket.no}")
    a.acked_at, a.acked_by, a.ack_action = esc + timedelta(seconds=40), f"{son.relation} {son.name}", "handle"
    _ev(a, a.acked_at, f"{a.acked_by} 点了「我去处理」（已升级值班，值班员会一起跟进）")
    a.handled_at, a.handled_by, a.outcome = esc + timedelta(minutes=14), "刘值班", "上门查看无碍"
    a.note = "老人起夜头晕按了按钮，量了血压正常，已陪老人休息"
    _ev(a, a.handled_at, f"刘值班 确认已处置：上门查看无碍，{a.note}")
    db.add(a)

    # 家属点了「是误报」的跌倒（昨天）
    at = now - timedelta(days=1, hours=5)
    f = Alert(elder=first, kind="fall", status="cancelled", created_at=at, source="radar")
    _ev(f, at, f"跌倒：{rules.SOS_SOURCES['radar']}发起（设备 {first.device_id}）")
    _ev(f, at, "已问老人本人（站内信 + 语音外呼）：没事请按 1，需要帮忙请按 2")
    _ev(f, at + timedelta(seconds=2), f"{NOTIFIED}{son.relation} {son.name}（短信 + 语音外呼 + 站内信）")
    f.acked_at, f.acked_by, f.ack_action = at + timedelta(seconds=18), f"{son.relation} {son.name}", "false_alarm"
    _ev(f, f.acked_at, f"{f.acked_by} 点了「是误报」，告警解除，不升级值班")
    db.add(f)

    # 补报了平安、自动解除的未报平安（2 天前）
    day = today - timedelta(days=2)
    hh, mm = (int(x) for x in first.checkin_time.split(":"))
    due = cn_day_start(day) + timedelta(hours=hh, minutes=mm)
    n = Alert(elder=first, kind="no_checkin", status="cancelled", created_at=due + timedelta(hours=1), source="")
    _ev(n, due + rules.CHECKIN_REMIND_AFTER, f"今天 {first.checkin_time} 该报平安，过了 30 分钟没报，已提醒老人本人")
    _ev(n, n.created_at, "提醒后 30 分钟仍没报平安")
    _ev(n, n.created_at, f"{NOTIFIED}{son.relation} {son.name}（站内信 + 短信）")
    n.acked_at, n.acked_by, n.ack_action = n.created_at + timedelta(minutes=3), f"{son.relation} {son.name}", "know"
    _ev(n, n.acked_at, f"{n.acked_by} 点了「我知道了」，家属已确认，不再升级值班")
    _ev(n, n.created_at + timedelta(minutes=9), "老人在居民端报了平安，告警解除")
    n.status = "cancelled"
    db.add(n)

    # 第二位老人：外出暂停报平安
    second = next((e for e in elders if e is not first and e.consent_at is not None and e.resident_id != demo.id), None)
    if second:
        _ensure_contact(second, demo, "外孙")
        second.away_from, second.away_to = today - timedelta(days=1), today + timedelta(days=4)
        second.away_note = "去女儿家住几天"
    db.flush()
