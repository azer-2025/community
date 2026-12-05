"""建单、派单与时限（报修建单、自动派单，A）。"""

from datetime import datetime
from typing import Literal

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.tickets import Ticket, TicketEvent
from ..models.workers import Worker
from ..rules.tickets import CATEGORIES, DUE_SOON_RATIO, OPEN_STATUSES, URGENCY, URGENCY_LIMIT
from ..timeutil import utcnow
from . import resident as resident_svc
from . import ticket_photos


def next_ticket_no(db: Session, at: datetime) -> str:
    prefix = "T" + at.strftime("%y%m%d")
    count = db.scalar(select(func.count()).select_from(Ticket).where(Ticket.no.like(prefix + "%"))) or 0
    return f"{prefix}{count + 1:03d}"


def due_soon_at(urgency: str, now: datetime) -> datetime:
    """截止时间早于这个时刻即「快到期」：剩余不足处理时限的 DUE_SOON_RATIO（docs/rules/tickets.md 紧急度与处理时限）。"""
    return now + URGENCY_LIMIT[urgency] * DUE_SOON_RATIO


def open_ticket_counts(db: Session) -> dict[int, int]:
    rows = db.execute(
        select(Ticket.worker_id, func.count())
        .where(Ticket.status.in_(OPEN_STATUSES), Ticket.worker_id.is_not(None))
        .group_by(Ticket.worker_id)
    ).all()
    return {wid: n for wid, n in rows}


def recommend_workers(db: Session, category: str) -> list[tuple[Worker, int]]:
    """按技能匹配 → 今天在岗 → 手上未完成工单少的排前面。"""
    skill = CATEGORIES.get(category, "综合")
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
    number: str | None = None,
) -> Ticket:
    if category not in CATEGORIES:
        raise HTTPException(400, f"报修分类只能是：{'、'.join(CATEGORIES)}，没有「{category}」")
    if urgency not in URGENCY:
        choices = "、".join(f"{key}（{label}）" for key, label in URGENCY.items())
        raise HTTPException(400, f"紧急度只能是：{choices}，没有「{urgency}」")
    at = at or utcnow()
    ticket = Ticket(
        no=number or next_ticket_no(db, at),
        house_id=house_id,
        resident_id=resident_id,
        category=category,
        urgency=urgency,
        title=title,
        description=description,
        source=source,
        created_at=at,
        due_at=at + URGENCY_LIMIT[urgency],
    )
    ticket.events.append(TicketEvent(at=at, actor=actor, action="建单", note=f"{URGENCY[urgency]} · {category}"))
    db.add(ticket)
    db.flush()
    return ticket


# 居民报修的输入上限：标题是 ticket.title 的列宽；描述是防止一次塞进过多内容的技术上限，不是业务规则。
# 照片张数是业务规则，见 rules.REPAIR_PHOTOS_MAX
TITLE_LENGTH = (2, 100)
DESCRIPTION_MAX = 2000


def create_resident_ticket(
    db: Session,
    *,
    resident_id: int,
    house_id: int,
    category: str,
    urgency: str,
    title: str,
    description: str,
    photos: list[int],
    source: Literal["ai", "manual"] = "ai",
) -> Ticket:
    """居民报修建单：只能给自己已绑定的当前房屋建单，照片记在「建单」这条处理记录上。

    photos 是居民自己传好的照片 file_id（POST /api/resident/uploads，D-129）。

    居民和房屋来自登录会话或智能体上下文，这里再核对一次绑定关系：
    居民不存在、没绑定、或现在绑的不是这套房，都按 403 拒绝。
    """
    resident = db.get(Resident, resident_id)
    if resident is None or not resident.activated or resident.house_id != house_id:
        raise HTTPException(403, "您还没有绑定这套房屋，绑定后才能报修")
    title = title.strip()
    low, high = TITLE_LENGTH
    if not low <= len(title) <= high:
        raise HTTPException(400, f"标题要写 {low}～{high} 个字，说清是什么坏了")
    if len(description) > DESCRIPTION_MAX:
        raise HTTPException(400, f"问题描述最多 {DESCRIPTION_MAX} 个字")
    ticket = create_ticket(
        db,
        house_id=house_id,
        resident_id=resident.id,
        category=category,
        urgency=urgency,
        title=title,
        description=description.strip(),
        source=source,
        actor=resident.name,
    )
    ticket_photos.attach(db, ticket.events[0], photos, resident_svc.uploader_of(resident))
    return ticket


def assign_ticket(
    db: Session, ticket: Ticket, worker: Worker, actor: str, note: str = "", at: datetime | None = None
) -> None:
    if ticket.status not in OPEN_STATUSES:
        raise HTTPException(400, f"工单 {ticket.no} 已结束，不能派单")
    # 用 ticket.worker 而不是 worker_id 判断：同一会话里刚派过、还没写库的单，worker_id 仍是空的
    previous = ticket.worker
    if previous and not note.strip():  # docs/rules/tickets.md「派单」：改派原因记入处理记录
        raise HTTPException(400, f"工单 {ticket.no} 已派给{previous.name}，改派需要填写原因")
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
