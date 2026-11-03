from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import rules
from .models import Alert, AlertEvent, Elder, Ticket, TicketEvent, Worker
from .timeutil import utcnow


def next_ticket_no(db: Session, at: datetime) -> str:
    prefix = "T" + at.strftime("%y%m%d")
    count = db.scalar(select(func.count()).select_from(Ticket).where(Ticket.no.like(prefix + "%"))) or 0
    return f"{prefix}{count + 1:03d}"


def due_soon_at(urgency: str, now: datetime) -> datetime:
    """截止时间早于这个时刻即「快到期」：剩余不足处理时限的 1/4（docs/rules.md 紧急度与处理时限）。"""
    return now + rules.URGENCY_LIMIT[urgency] / 4


def open_ticket_counts(db: Session) -> dict[int, int]:
    rows = db.execute(
        select(Ticket.worker_id, func.count())
        .where(Ticket.status.in_(rules.OPEN_STATUSES), Ticket.worker_id.is_not(None))
        .group_by(Ticket.worker_id)
    ).all()
    return {wid: n for wid, n in rows}


def recommend_workers(db: Session, category: str) -> list[tuple[Worker, int]]:
    """按技能匹配 → 今天在岗 → 手上未完成工单少的排前面。"""
    skill = rules.CATEGORIES.get(category, "综合")
    weekday = str(utcnow().isoweekday())
    counts = open_ticket_counts(db)
    workers = db.scalars(select(Worker).where(Worker.on_duty.is_(True))).all()
    fit = [w for w in workers if skill in w.skills.split(",") and weekday in w.shift_days]
    fit.sort(key=lambda w: counts.get(w.id, 0))
    return [(w, counts.get(w.id, 0)) for w in fit]


def create_ticket(
    db: Session,
    *,
    house_id: int,
    resident_id: int | None,
    category: str,
    urgency: str,
    title: str,
    description: str,
    source: str,
    actor: str,
    at: datetime | None = None,
) -> Ticket:
    if category not in rules.CATEGORIES:
        raise HTTPException(400, f"未知的报修分类：{category}")
    if urgency not in rules.URGENCY:
        raise HTTPException(400, f"未知的紧急度：{urgency}")
    at = at or utcnow()
    ticket = Ticket(
        no=next_ticket_no(db, at),
        house_id=house_id,
        resident_id=resident_id,
        category=category,
        urgency=urgency,
        title=title,
        description=description,
        source=source,
        created_at=at,
        due_at=at + rules.URGENCY_LIMIT[urgency],
    )
    ticket.events.append(TicketEvent(at=at, actor=actor, action="建单", note=f"{rules.URGENCY[urgency]} · {category}"))
    db.add(ticket)
    db.flush()
    return ticket


def assign_ticket(
    db: Session, ticket: Ticket, worker: Worker, actor: str, note: str = "", at: datetime | None = None
) -> None:
    if ticket.status not in rules.OPEN_STATUSES:
        raise HTTPException(400, f"工单 {ticket.no} 已结束，不能派单")
    # 用 ticket.worker 而不是 worker_id 判断：同一会话里刚派过、还没写库的单，worker_id 仍是空的
    previous = ticket.worker
    if previous and not note.strip():
        raise HTTPException(400, f"工单 {ticket.no} 已派给{previous.name}，改派需要填写原因")  # docs/rules.md 改派
    if previous is worker:
        raise HTTPException(400, f"工单 {ticket.no} 已经是{worker.name}在处理")
    at = at or utcnow()
    action = "改派" if previous else "派单"
    ticket.worker = worker
    ticket.assigned_at = at
    if ticket.status == "pending":
        ticket.status = "assigned"
    detail = f"{previous.name} → {worker.name}" if previous else worker.name
    ticket.events.append(TicketEvent(at=at, actor=actor, action=action, note=f"{detail}{'；' + note if note else ''}"))


def raise_sos(db: Session, elder: Elder, kind: str = "sos") -> Alert:
    """W5 规则引擎的后台侧落库：建告警 + 特急工单。真正的外呼/短信由规则引擎调用通知 MCP。"""
    now = utcnow()
    alert = Alert(elder=elder, kind=kind, status="open", created_at=now)
    alert.events.append(AlertEvent(at=now, text=f"{rules.ALERT_KIND[kind]}触发（设备 {elder.device_id or '—'}）"))
    if kind == "sos":
        primary = elder.contacts[0] if elder.contacts else None
        if primary:
            alert.status = "notified"
            alert.events.append(
                AlertEvent(at=now, text=f"已电话 + 短信通知 {primary.relation} {primary.name} {primary.phone}")
            )
        ticket = create_ticket(
            db,
            house_id=elder.house_id,
            resident_id=None,
            category="其他",
            urgency="critical",
            title=f"银发呼救：{elder.name}",
            description=f"{elder.house.label} {elder.name}（{elder.age} 岁）按下呼救按钮",
            source="alarm",
            actor="规则引擎",
            at=now,
        )
        alert.ticket_id = ticket.id
        alert.events.append(AlertEvent(at=now, text=f"已生成特急工单 {ticket.no}"))
    db.add(alert)
    db.flush()
    return alert
