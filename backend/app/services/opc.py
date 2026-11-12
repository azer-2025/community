"""社区 OPC（D-124，docs/rules/opc.md）：主理人主页与入驻审核、共享空间预约、活动报名、扶持政策、数据概览。

需求就是邻里社区的需求帖（community_post，kind=help），发、接、解决都走 services/community.py；这里只拿它来算数。
"""

from datetime import UTC, date, datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..models.community import CommunityPost
from ..models.houses import Resident
from ..models.opc import OpcBooking, OpcEvent, OpcSignup, OpcSpace, OpcStudio
from ..models.policy import Policy
from ..models.staff import Staff
from ..rules.opc import (
    BOOK_ACTIVE_MAX,
    BOOK_DAYS,
    CANCEL_BEFORE_MIN,
    FIELDS,
    INTRO_MAX,
    NAME_MAX,
    POLICY_WORDS,
    SERVICE_NAME_MAX,
    SERVICE_PRICE_MAX,
    SERVICES_MAX,
    SLOTS,
    STUDIO_FLOW,
    STUDIO_STATUS,
    TAG_MAX,
    TAGS_MAX,
)
from ..rules.policy import PUBLISHED
from ..timeutil import CN, cn_date, cn_day_start, utcnow
from . import notify
from .community import check_text

# ---- 主理人主页 ----


def studio_of(db: Session, resident_id: int) -> OpcStudio | None:
    return db.scalar(select(OpcStudio).where(OpcStudio.resident_id == resident_id))


def get_studio(db: Session, studio_id: int, me: Resident | None = None) -> OpcStudio:
    """看别人的主页只能看已入驻的；自己的什么状态都能看。"""
    studio = db.get(OpcStudio, studio_id)
    if studio is None or (studio.status != "approved" and (me is None or studio.resident_id != me.id)):
        raise HTTPException(404, "没有这家工作室")
    return studio


def _clean(text: str, limit: int, label: str, *, required: bool = True) -> str:
    text = text.strip()
    if required and not text:
        raise HTTPException(400, f"{label}要填")
    if len(text) > limit:
        raise HTTPException(400, f"{label}最多 {limit} 字")
    return text


def save_studio(
    db: Session, me: Resident, *, name: str, field: str, intro: str, services: list[dict], tags: list[str]
) -> OpcStudio:
    """提交入驻或改主页：校验、查违禁词，然后回到审核中（STUDIO_FLOW 里主理人能走的那几步）。"""
    if field not in FIELDS:
        raise HTTPException(400, "选一个领域")
    name = _clean(name, NAME_MAX, "工作室名")
    intro = _clean(intro, INTRO_MAX, "简介")
    if not services:
        raise HTTPException(400, "至少写一项能做的服务")
    if len(services) > SERVICES_MAX:
        raise HTTPException(400, f"服务最多 {SERVICES_MAX} 项")
    services = [
        {
            "name": _clean(s.get("name", ""), SERVICE_NAME_MAX, "服务名"),
            "price": _clean(s.get("price", ""), SERVICE_PRICE_MAX, "价格说明", required=False),
        }
        for s in services
    ]
    tags = list(dict.fromkeys(t for t in (_clean(t, TAG_MAX, "标签", required=False) for t in tags) if t))
    if len(tags) > TAGS_MAX:
        raise HTTPException(400, f"标签最多 {TAGS_MAX} 个")
    check_text(name, intro, *(s["name"] for s in services), *(s["price"] for s in services), *tags)

    studio = studio_of(db, me.id)
    if studio is None:
        studio = OpcStudio(resident_id=me.id)
        db.add(studio)
    elif studio.status != "pending" and (studio.status, "pending") not in STUDIO_FLOW:
        raise HTTPException(409, f"现在是「{STUDIO_STATUS[studio.status]}」，不能改")
    studio.name, studio.field, studio.intro, studio.services, studio.tags = name, field, intro, services, tags
    studio.status, studio.reject_reason, studio.updated_at = "pending", "", utcnow()
    db.commit()
    return studio


def review(db: Session, staff: Staff, studio: OpcStudio, approve: bool, reason: str) -> OpcStudio:
    """社区运营审核入驻：通过就展示；不通过要写原因，站内信告诉主理人。"""
    to = "approved" if approve else "rejected"
    if (studio.status, to) not in STUDIO_FLOW:
        raise HTTPException(409, f"现在是「{STUDIO_STATUS[studio.status]}」，不能审核")
    reason = reason.strip()
    if not approve and not reason:
        raise HTTPException(400, "不通过要写原因，主理人照着改")
    now = utcnow()
    studio.status, studio.reject_reason = to, "" if approve else reason[:100]
    studio.reviewed_by, studio.reviewed_at = staff.id, now
    if approve and studio.approved_at is None:
        studio.approved_at = now
    notify.send(
        db,
        biz="opc",
        title=f"「{studio.name}」已入驻社区OPC" if approve else f"「{studio.name}」入驻没通过",
        body="主页已经在社区OPC里展示，邻居能看到你能做的服务了"
        if approve
        else f"原因：{studio.reject_reason}。改好可以再提交",
        link=f"/s/community/opc/studio/{studio.id}" if approve else "/s/community/opc/join",
        resident=studio.owner,
    )
    db.commit()
    return studio


def done_counts(db: Session, resident_ids: list[int]) -> dict[int, int]:
    """每位主理人完成了几条需求：被需求人选中、已解决的需求帖条数。"""
    if not resident_ids:
        return {}
    rows = db.execute(
        select(CommunityPost.helper_id, func.count())
        .where(
            CommunityPost.kind == "help",
            CommunityPost.status == "solved",
            CommunityPost.hidden == "",
            CommunityPost.helper_id.in_(resident_ids),
        )
        .group_by(CommunityPost.helper_id)
    ).all()
    return dict(rows)


def studios(db: Session, field: str = "") -> list[OpcStudio]:
    """已入驻的主理人：完成需求多的在前，一样多的新入驻的在前。"""
    q = select(OpcStudio).where(OpcStudio.status == "approved")
    if field:
        if field not in FIELDS:
            raise HTTPException(400, "没有这个领域")
        q = q.where(OpcStudio.field == field)
    rows = list(db.scalars(q))
    done = done_counts(db, [s.resident_id for s in rows])
    return sorted(rows, key=lambda s: (-done.get(s.resident_id, 0), -(s.approved_at or s.created_at).timestamp()))


def overview(db: Session, now: datetime) -> dict[str, int]:
    """社区OPC一栏顶上的数：入驻主理人、等人接的需求、这个月解决的需求、共享空间个数。"""
    month_start = cn_day_start(cn_date(now).replace(day=1))
    needs = (
        select(func.count()).select_from(CommunityPost).where(CommunityPost.kind == "help", CommunityPost.hidden == "")
    )
    return {
        "studios": db.scalar(select(func.count()).select_from(OpcStudio).where(OpcStudio.status == "approved")) or 0,
        "open_needs": db.scalar(needs.where(CommunityPost.status == "open")) or 0,
        "solved_this_month": db.scalar(
            needs.where(CommunityPost.status == "solved", CommunityPost.solved_at >= month_start)
        )
        or 0,
        "spaces": db.scalar(select(func.count()).select_from(OpcSpace)) or 0,
    }


def pending_studios(db: Session) -> list[OpcStudio]:
    return list(db.scalars(select(OpcStudio).order_by(OpcStudio.status != "pending", OpcStudio.updated_at.desc())))


# ---- 共享空间预约 ----


def _at(day: date, hhmm: str) -> datetime:
    """北京时间某天几点 → 存库用的不带时区 UTC。"""
    return datetime.combine(day, time.fromisoformat(hhmm), CN).astimezone(UTC).replace(tzinfo=None)


def slot_start(day: date, slot: str) -> datetime:
    return _at(day, SLOTS[slot][1])


def slot_end(day: date, slot: str) -> datetime:
    return _at(day, SLOTS[slot][2])


def bookable_days(now: datetime) -> list[date]:
    today = cn_date(now)
    return [today + timedelta(days=i) for i in range(BOOK_DAYS)]


def _booked(db: Session, days: list[date]):
    return select(OpcBooking).where(OpcBooking.day.in_(days), OpcBooking.cancelled_at.is_(None))


def capacity(space: OpcSpace) -> int:
    return space.seats if space.kind == "desk" else 1


def availability(db: Session, me: Resident, now: datetime) -> list[dict]:
    """每个空间、能约的每天每个时段：还剩几个位、我约没约、过没过点。"""
    days = bookable_days(now)
    taken: dict[tuple[int, date, str], int] = {}
    mine: dict[tuple[int, date, str], int] = {}
    for b in db.scalars(_booked(db, days)):
        key = (b.space_id, b.day, b.slot)
        taken[key] = taken.get(key, 0) + 1
        if b.resident_id == me.id:
            mine[key] = b.id
    out = []
    for space in db.scalars(select(OpcSpace).order_by(OpcSpace.sort, OpcSpace.id)):
        cap = capacity(space)
        out.append(
            {
                "space": space,
                "days": [
                    {
                        "day": d,
                        "slots": [
                            {
                                "slot": s,
                                "left": cap - taken.get((space.id, d, s), 0),
                                "mine": mine.get((space.id, d, s)),
                                "past": slot_start(d, s) <= now,
                            }
                            for s in SLOTS
                        ],
                    }
                    for d in days
                ],
            }
        )
    return out


def my_bookings(db: Session, me: Resident, now: datetime) -> list[OpcBooking]:
    """我还没到的预约（今天起、没取消），近的在前。"""
    rows = db.scalars(
        select(OpcBooking)
        .where(OpcBooking.resident_id == me.id, OpcBooking.cancelled_at.is_(None), OpcBooking.day >= cn_date(now))
        .order_by(OpcBooking.day, OpcBooking.slot)
    )
    order = list(SLOTS)
    upcoming = [b for b in rows if slot_end(b.day, b.slot) > now]
    return sorted(upcoming, key=lambda b: (b.day, order.index(b.slot)))


def book(db: Session, me: Resident, space_id: int, day: date, slot: str, now: datetime) -> OpcBooking:
    space = db.get(OpcSpace, space_id)
    if space is None:
        raise HTTPException(404, "没有这个空间")
    if slot not in SLOTS:
        raise HTTPException(400, "没有这个时段")
    if day not in bookable_days(now):
        raise HTTPException(400, f"只能约今天起 {BOOK_DAYS} 天内的")
    if slot_start(day, slot) <= now:
        raise HTTPException(409, "这个时段已经开始了，约后面的吧")
    rows = list(db.scalars(_booked(db, [day]).where(OpcBooking.space_id == space_id, OpcBooking.slot == slot)))
    if any(b.resident_id == me.id for b in rows):
        raise HTTPException(409, "这个时段你已经约了")
    if len(rows) >= capacity(space):
        raise HTTPException(409, "这个时段约满了，换一个时段")
    if len(my_bookings(db, me, now)) >= BOOK_ACTIVE_MAX:
        raise HTTPException(409, f"同时最多留着 {BOOK_ACTIVE_MAX} 个预约，用完或取消一个再约")
    booking = OpcBooking(space_id=space_id, resident_id=me.id, day=day, slot=slot)
    db.add(booking)
    db.commit()
    return booking


def cancel_booking(db: Session, me: Resident, booking_id: int, now: datetime) -> None:
    booking = db.get(OpcBooking, booking_id)
    if booking is None or booking.resident_id != me.id or booking.cancelled_at is not None:
        raise HTTPException(404, "没有这个预约")
    if slot_start(booking.day, booking.slot) - timedelta(minutes=CANCEL_BEFORE_MIN) <= now:
        raise HTTPException(409, f"开始前 {CANCEL_BEFORE_MIN} 分钟内不能取消了，用不上就跟前台说一声")
    booking.cancelled_at = now
    db.commit()


def bookings_on(db: Session, days: list[date]) -> list[OpcBooking]:
    """后台看的预约：这几天没取消的。"""
    order = list(SLOTS)
    rows = list(db.scalars(_booked(db, days)))
    return sorted(rows, key=lambda b: (b.day, order.index(b.slot), b.space_id))


# ---- 活动 ----


def events(db: Session, now: datetime) -> list[OpcEvent]:
    """还没结束的活动，近的在前。"""
    return list(db.scalars(select(OpcEvent).where(OpcEvent.ends_at > now).order_by(OpcEvent.starts_at)))


def signup_counts(db: Session, event_ids: list[int]) -> dict[int, int]:
    if not event_ids:
        return {}
    rows = db.execute(
        select(OpcSignup.event_id, func.count()).where(OpcSignup.event_id.in_(event_ids)).group_by(OpcSignup.event_id)
    ).all()
    return dict(rows)


def my_signups(db: Session, me: Resident, event_ids: list[int]) -> set[int]:
    if not event_ids:
        return set()
    q = select(OpcSignup.event_id).where(OpcSignup.resident_id == me.id, OpcSignup.event_id.in_(event_ids))
    return set(db.scalars(q))


def _event(db: Session, event_id: int, now: datetime) -> OpcEvent:
    event = db.get(OpcEvent, event_id)
    if event is None:
        raise HTTPException(404, "没有这个活动")
    if event.starts_at <= now:
        raise HTTPException(409, "活动已经开始了")
    return event


def signup(db: Session, me: Resident, event_id: int, now: datetime) -> None:
    event = _event(db, event_id, now)
    if signup_counts(db, [event.id]).get(event.id, 0) >= event.capacity:
        raise HTTPException(409, "报名满了，下次早点来")
    db.add(OpcSignup(event_id=event.id, resident_id=me.id))
    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        raise HTTPException(409, "你已经报过名了") from e


def cancel_signup(db: Session, me: Resident, event_id: int, now: datetime) -> None:
    _event(db, event_id, now)
    row = db.scalar(select(OpcSignup).where(OpcSignup.event_id == event_id, OpcSignup.resident_id == me.id))
    if row is None:
        raise HTTPException(404, "你没报这个活动")
    db.delete(row)
    db.commit()


def signups_of(db: Session, event_id: int) -> list[OpcSignup]:
    return list(db.scalars(select(OpcSignup).where(OpcSignup.event_id == event_id).order_by(OpcSignup.created_at)))


# ---- 扶持政策 ----


def policies(db: Session) -> list[Policy]:
    """惠民政策库里给居民、已上架、名称或摘要带 POLICY_WORDS 的（D-231 的库，不另存一份）。"""
    hit = or_(*(or_(Policy.name.contains(w), Policy.summary.contains(w)) for w in POLICY_WORDS))
    q = select(Policy).where(Policy.audience == "居民", Policy.status == PUBLISHED, hit).order_by(Policy.code)
    return list(db.scalars(q))
