"""社区活动（D-249）：发布、报名（原子占名额）、候补、取消、核销。

并发要点：占名额一律用 `update ... where joined < capacity`，不看"先查再改"。
"""

import logging
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..models.community import CommunityEvent, CommunityEventSignup
from ..models.houses import Resident
from ..rules import community as rules
from ..timeutil import utcnow
from . import jobs, notify

log = logging.getLogger(__name__)


def _get(db: Session, event_id: int) -> CommunityEvent:
    event = db.get(CommunityEvent, event_id)
    if event is None:
        raise HTTPException(404, "活动不存在")
    return event


def create(
    db: Session,
    me: Resident,
    *,
    title: str,
    body: str,
    place: str,
    starts_at: datetime,
    ends_at: datetime,
    capacity: int,
    organizer_type: str = "committee",
    organizer_id: int = 0,
    publish: bool = True,
) -> CommunityEvent:
    if organizer_type not in rules.EVENT_ORGANIZERS:
        raise HTTPException(400, "主办方类型不对")
    if ends_at <= starts_at:
        raise HTTPException(400, "结束时间要晚于开始时间")
    event = CommunityEvent(
        organizer_type=organizer_type,
        organizer_id=organizer_id,
        title=title.strip()[: rules.EVENT_TITLE_MAX],
        body=body.strip(),
        place=place.strip()[: rules.EVENT_PLACE_MAX],
        starts_at=starts_at,
        ends_at=ends_at,
        capacity=max(0, capacity),
        joined=0,
        status="published" if publish else "draft",
    )
    db.add(event)
    db.commit()
    return event


def list_events(db: Session, *, before: datetime | None = None, limit: int = 20) -> list[CommunityEvent]:
    stmt = select(CommunityEvent).where(CommunityEvent.status.in_(("published", "full")))
    if before is not None:
        stmt = stmt.where(CommunityEvent.starts_at < before)
    return list(db.scalars(stmt.order_by(CommunityEvent.starts_at).limit(limit)))


def signup(db: Session, me: Resident, event_id: int, *, companions: int = 0, phone: str = "") -> dict:
    """报名：有名额就占，没名额进候补。同一个人重复报名按已报名处理。"""
    event = _get(db, event_id)
    if event.status in ("cancelled", "ended", "draft"):
        raise HTTPException(409, "这个活动现在不能报名")
    if event.signup_deadline and event.signup_deadline < utcnow():
        raise HTTPException(409, "报名已截止")

    exists = db.scalar(
        select(CommunityEventSignup).where(
            CommunityEventSignup.event_id == event_id, CommunityEventSignup.resident_id == me.id
        )
    )
    if exists is not None and exists.status in ("signed", "checked_in", "waitlist"):
        return {"status": exists.status, "joined": event.joined, "already": True}

    # 原子占名额：只有 joined 还小于 capacity 才加得动
    hit = db.execute(
        update(CommunityEvent)
        .where(CommunityEvent.id == event_id, CommunityEvent.joined < CommunityEvent.capacity)
        .values(joined=CommunityEvent.joined + 1)
    ).rowcount
    want_waitlist = hit == 0

    if exists is None:
        row = CommunityEventSignup(
            event_id=event_id,
            resident_id=me.id,
            status="waitlist" if want_waitlist else "signed",
            companions=companions,
            phone=phone,
        )
        db.add(row)
    else:
        exists.status = "waitlist" if want_waitlist else "signed"
        exists.companions = companions
        exists.phone = phone
    if event.capacity and event.joined >= event.capacity and not want_waitlist:
        event.status = "full"
    db.commit()
    db.refresh(event)
    return {"status": "waitlist" if want_waitlist else "signed", "joined": event.joined, "already": False}


def cancel(db: Session, me: Resident, event_id: int) -> dict:
    """取消报名：让出名额，候补第一位自动转正并收到站内信。"""
    event = _get(db, event_id)
    row = db.scalar(
        select(CommunityEventSignup).where(
            CommunityEventSignup.event_id == event_id, CommunityEventSignup.resident_id == me.id
        )
    )
    if row is None or row.status not in ("signed", "checked_in", "waitlist"):
        raise HTTPException(404, "没有报名记录")
    was_signed = row.status in ("signed", "checked_in")
    row.status = "cancelled"
    promoted = None
    if was_signed:
        db.execute(
            update(CommunityEvent)
            .where(CommunityEvent.id == event_id, CommunityEvent.joined > 0)
            .values(joined=CommunityEvent.joined - 1)
        )
        next_one = db.scalar(
            select(CommunityEventSignup)
            .where(CommunityEventSignup.event_id == event_id, CommunityEventSignup.status == "waitlist")
            .order_by(CommunityEventSignup.created_at)
        )
        if next_one is not None:
            db.execute(
                update(CommunityEvent).where(CommunityEvent.id == event_id).values(joined=CommunityEvent.joined + 1)
            )
            next_one.status = "signed"
            promoted = next_one.resident_id
    db.commit()
    if promoted is not None:
        # 通知不该阻塞报名：发不出去只记日志，名额照样转正
        try:
            who = db.get(Resident, promoted)
            if who is not None:
                notify.send(
                    db,
                    biz="community",
                    title="活动有名额了",
                    body=f"「{event.title}」有空位，已把您从候补转成正式报名。",
                    resident=who,
                )
        except Exception:  # noqa: BLE001 - 通知失败不影响业务
            log.warning("候补转正通知没发出去：event=%s resident=%s", event_id, promoted)
    db.refresh(event)
    return {"promoted": promoted, "joined": event.joined}


def signups_of(db: Session, event_id: int) -> list[CommunityEventSignup]:
    return list(
        db.scalars(
            select(CommunityEventSignup)
            .where(CommunityEventSignup.event_id == event_id, CommunityEventSignup.status != "cancelled")
            .order_by(CommunityEventSignup.created_at)
        )
    )


def checkin(db: Session, event_id: int, resident_id: int) -> CommunityEventSignup:
    """核销：把已报名改成已签到。"""
    row = db.scalar(
        select(CommunityEventSignup).where(
            CommunityEventSignup.event_id == event_id, CommunityEventSignup.resident_id == resident_id
        )
    )
    if row is None or row.status != "signed":
        raise HTTPException(404, "没有可核销的报名")
    row.status = "checked_in"
    db.commit()
    return row


def close_due(db: Session, now: datetime) -> int:
    """把结束了的活动置为 ended（定时任务用）。"""
    rows = list(db.scalars(select(CommunityEvent).where(CommunityEvent.status.in_(("published", "full")))))
    n = 0
    for event in rows:
        if event.ends_at <= now:
            event.status = "ended"
            n += 1
    if n:
        db.commit()
    return n


@jobs.every("community.close_events", minutes=30)
def close_due_job(db: Session, now: datetime) -> int:
    """每 30 分钟把结束了的活动归档（状态 ended）。"""
    n = close_due(db, now)
    if n:
        log.info("归档了 %d 场结束的活动", n)
    return n
