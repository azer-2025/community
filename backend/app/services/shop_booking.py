"""预约排号（D-222，docs/rules/shop.md「预约排号」「排号操作」「预约操作」）。

- 排号：门店开了排号、正在营业时，居民当天取号，号码每家门店每天从 1 起；商户按号码顺序叫号，标到店、过号。
- 预约：门店开了预约，居民约今天起 BOOK_DAYS 天里的一个时段；时段按营业时间每 slot_minutes 分钟一格，一格最多 slot_capacity 位。
"""

from datetime import date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.merchant import MerchantStore
from ..models.shop import ShopBooking, ShopBookingSetting, ShopQueue
from ..rules.shop import (
    BOOK_DAYS,
    BOOK_NOTE_MAX,
    BOOKING_ACTIONS,
    BOOKING_ON_DAY,
    BOOKING_STATUS,
    QUEUE_ACTIONS,
    QUEUE_OPEN,
    QUEUE_STATUS,
    SLOT_CAPACITY_MAX,
    SLOT_MINUTES,
)
from ..timeutil import CN, cn_today, utcnow
from .shop import HOURS, open_now

# ---------- 设置 ----------


def setting_of(db: Session, store: MerchantStore) -> ShopBookingSetting:
    """门店的设置；还没设过的给一份默认的（都没开），不存。"""
    s = db.scalar(select(ShopBookingSetting).where(ShopBookingSetting.store_id == store.id))
    return s or ShopBookingSetting(
        store_id=store.id, queue_on=False, booking_on=False, slot_minutes=30, slot_capacity=1
    )


def save_setting(
    db: Session, store: MerchantStore, queue_on: bool, booking_on: bool, slot_minutes: int, slot_capacity: int
) -> ShopBookingSetting:
    if slot_minutes not in SLOT_MINUTES:
        raise HTTPException(400, f"一格只能是 {'、'.join(map(str, SLOT_MINUTES))} 分钟")
    if not 1 <= slot_capacity <= SLOT_CAPACITY_MAX:
        raise HTTPException(400, f"一格约 1～{SLOT_CAPACITY_MAX} 位")
    if booking_on and not hours_of(store):
        raise HTTPException(400, "先在「门店与店员」里填好营业时间，才能按时段约")
    s = db.scalar(select(ShopBookingSetting).where(ShopBookingSetting.store_id == store.id))
    if s is None:
        s = ShopBookingSetting(store_id=store.id)
        db.add(s)
    s.queue_on, s.booking_on, s.slot_minutes, s.slot_capacity = queue_on, booking_on, slot_minutes, slot_capacity
    s.updated_at = utcnow()
    db.flush()
    return s


# ---------- 排号 ----------


def queue_today(db: Session, store: MerchantStore) -> list[ShopQueue]:
    return list(
        db.scalars(
            select(ShopQueue).where(ShopQueue.store_id == store.id, ShopQueue.day == cn_today()).order_by(ShopQueue.no)
        )
    )


def ahead(db: Session, t: ShopQueue) -> int:
    """前面还有几位还在排。"""
    return db.scalar(
        select(func.count())
        .select_from(ShopQueue)
        .where(
            ShopQueue.store_id == t.store_id,
            ShopQueue.day == t.day,
            ShopQueue.no < t.no,
            ShopQueue.status.in_(QUEUE_OPEN),
        )
    )


def waiting_count(db: Session, store: MerchantStore) -> int:
    return db.scalar(
        select(func.count())
        .select_from(ShopQueue)
        .where(ShopQueue.store_id == store.id, ShopQueue.day == cn_today(), ShopQueue.status.in_(QUEUE_OPEN))
    )


def my_ticket(db: Session, resident: Resident, store: MerchantStore) -> ShopQueue | None:
    """这位居民今天在这家门店还在排的号。"""
    return db.scalar(
        select(ShopQueue).where(
            ShopQueue.store_id == store.id,
            ShopQueue.resident_id == resident.id,
            ShopQueue.day == cn_today(),
            ShopQueue.status.in_(QUEUE_OPEN),
        )
    )


def take(db: Session, resident: Resident, store: MerchantStore) -> ShopQueue:
    if not setting_of(db, store).queue_on:
        raise HTTPException(409, "这家店没开排号")
    if not open_now(store):
        raise HTTPException(409, "店里现在没在营业，营业时再来取号")
    if my_ticket(db, resident, store):
        raise HTTPException(409, "你已经在排了，过号或到店以后才能再取")
    today = cn_today()
    last = db.scalar(select(func.max(ShopQueue.no)).where(ShopQueue.store_id == store.id, ShopQueue.day == today))
    t = ShopQueue(store_id=store.id, day=today, no=(last or 0) + 1, resident_id=resident.id, status="waiting")
    db.add(t)
    db.flush()
    return t


def resident_leave(t: ShopQueue) -> None:
    if t.status not in QUEUE_OPEN:
        raise HTTPException(409, f"这个号已经{QUEUE_STATUS[t.status]}了")
    t.status, t.done_at = "cancelled", utcnow()


def call_next(db: Session, store: MerchantStore) -> ShopQueue:
    """叫下一位：号码最小的「等叫号」。"""
    t = db.scalar(
        select(ShopQueue)
        .where(ShopQueue.store_id == store.id, ShopQueue.day == cn_today(), ShopQueue.status == "waiting")
        .order_by(ShopQueue.no)
        .limit(1)
    )
    if t is None:
        raise HTTPException(409, "没有等着的号了")
    queue_act(t, "call")
    return t


def queue_act(t: ShopQueue, action: str) -> None:
    if action not in QUEUE_ACTIONS:
        raise HTTPException(400, "不认识的排号操作")
    label, allowed, to = QUEUE_ACTIONS[action]
    if t.status not in allowed:
        raise HTTPException(409, f"这个号现在是「{QUEUE_STATUS[t.status]}」，不能{label}")
    now = utcnow()
    if to == "called":
        t.called_at = now
    else:
        t.done_at = now
    t.status = to


# ---------- 预约 ----------


def hours_of(store: MerchantStore) -> tuple[int, int] | None:
    """营业时间 → (开门分钟, 关门分钟)；跨夜的关门算到 24:00。认不出来返回 None。"""
    m = HOURS.search(store.hours or "")
    if not m:
        return None
    start, end = int(m[1]) * 60 + int(m[2]), int(m[3]) * 60 + int(m[4])
    return start, end if end > start else 24 * 60


def slots(store: MerchantStore, minutes: int) -> list[str]:
    """一天的时段：从开门起每 minutes 分钟一格，最后一格在关门前结束。"""
    hours = hours_of(store)
    if not hours:
        return []
    start, end = hours
    return [f"{t // 60:02d}:{t % 60:02d}" for t in range(start, end - minutes + 1, minutes)]


def book_days() -> list[date]:
    today = cn_today()
    return [today + timedelta(days=i) for i in range(BOOK_DAYS)]


def _taken(db: Session, store: MerchantStore, day: date) -> dict[str, int]:
    rows = db.execute(
        select(ShopBooking.slot, func.count())
        .where(ShopBooking.store_id == store.id, ShopBooking.day == day, ShopBooking.status != "cancelled")
        .group_by(ShopBooking.slot)
    ).all()
    return dict(rows)


def _past(day: date, slot: str, now: datetime | None = None) -> bool:
    t = (now or datetime.now(CN)).astimezone(CN)
    return day < t.date() or (day == t.date() and slot <= f"{t.hour:02d}:{t.minute:02d}")


def availability(db: Session, store: MerchantStore, day: date) -> list[dict]:
    """这一天每格还能约几位；过了的格 past=True。"""
    s = setting_of(db, store)
    taken = _taken(db, store, day)
    return [
        {"slot": x, "left": max(0, s.slot_capacity - taken.get(x, 0)), "past": _past(day, x)}
        for x in slots(store, s.slot_minutes)
    ]


def book(db: Session, resident: Resident, store: MerchantStore, day: date, slot: str, note: str) -> ShopBooking:
    s = setting_of(db, store)
    if not s.booking_on:
        raise HTTPException(409, "这家店没开预约")
    if not store.is_open:
        raise HTTPException(409, "这家店暂停营业了，先约不了")
    if day not in book_days():
        raise HTTPException(400, f"只能约今天起 {BOOK_DAYS} 天里的")
    if slot not in slots(store, s.slot_minutes):
        raise HTTPException(400, "没有这个时段")
    if _past(day, slot):
        raise HTTPException(409, "这个时段已经过了")
    if _taken(db, store, day).get(slot, 0) >= s.slot_capacity:
        raise HTTPException(409, "这个时段约满了，换一个吧")
    note = note.strip()
    if len(note) > BOOK_NOTE_MAX:
        raise HTTPException(400, f"备注不超过 {BOOK_NOTE_MAX} 字")
    same = db.scalar(
        select(ShopBooking).where(
            ShopBooking.store_id == store.id,
            ShopBooking.resident_id == resident.id,
            ShopBooking.day == day,
            ShopBooking.status == "booked",
        )
    )
    if same:
        raise HTTPException(409, f"这天已经约了 {same.slot}，要换时段先取消那个")
    b = ShopBooking(store_id=store.id, resident_id=resident.id, day=day, slot=slot, note=note, status="booked")
    db.add(b)
    db.flush()
    return b


def resident_cancel(b: ShopBooking) -> None:
    if b.status != "booked":
        raise HTTPException(409, f"这个预约{BOOKING_STATUS[b.status]}，取消不了")
    b.status, b.cancelled_by, b.done_at = "cancelled", "resident", utcnow()


def booking_act(b: ShopBooking, action: str, reason: str = "") -> None:
    if action not in BOOKING_ACTIONS:
        raise HTTPException(400, "不认识的预约操作")
    label, allowed, to = BOOKING_ACTIONS[action]
    if b.status not in allowed:
        raise HTTPException(409, f"这个预约现在是「{BOOKING_STATUS[b.status]}」，不能{label}")
    if action in BOOKING_ON_DAY and b.day > cn_today():
        raise HTTPException(409, f"这是 {b.day.month} 月 {b.day.day} 日的预约，到那天才能点「{label}」")
    if to == "cancelled":
        reason = reason.strip()
        if not reason:
            raise HTTPException(400, "请写明取消原因，居民会看到")
        if len(reason) > BOOK_NOTE_MAX:
            raise HTTPException(400, f"原因不超过 {BOOK_NOTE_MAX} 字")
        b.cancelled_by, b.cancel_reason = "merchant", reason
    b.status, b.done_at = to, utcnow()


def bookings_on(db: Session, store: MerchantStore, day: date) -> list[ShopBooking]:
    return list(
        db.scalars(
            select(ShopBooking)
            .where(ShopBooking.store_id == store.id, ShopBooking.day == day)
            .order_by(ShopBooking.slot, ShopBooking.id)
        )
    )


def my_tickets_today(db: Session, resident: Resident) -> list[ShopQueue]:
    """这位居民今天在各家门店取的号（还在排的、叫过的、不排了的都要），新取的在前。"""
    return list(
        db.scalars(
            select(ShopQueue)
            .where(ShopQueue.resident_id == resident.id, ShopQueue.day == cn_today())
            .order_by(ShopQueue.created_at.desc())
        )
    )


def past_bookings(db: Session, resident: Resident, limit: int = 30) -> list[ShopBooking]:
    """这位居民今天以前的预约，和今天起自己取消的（店里取消的在 upcoming 里），近的在前。"""
    q = select(ShopBooking).where(
        ShopBooking.resident_id == resident.id,
        (ShopBooking.day < cn_today())
        | ((ShopBooking.status == "cancelled") & (ShopBooking.cancelled_by == "resident")),
    )
    return list(db.scalars(q.order_by(ShopBooking.day.desc(), ShopBooking.slot.desc()).limit(limit)))


def upcoming(db: Session, resident: Resident, store: MerchantStore | None = None) -> list[ShopBooking]:
    """这位居民今天起的预约：还没到的，和被店里取消的（居民要看到原因），近的在前。"""
    q = select(ShopBooking).where(
        ShopBooking.resident_id == resident.id,
        ShopBooking.day >= cn_today(),
        (ShopBooking.status == "booked")
        | ((ShopBooking.status == "cancelled") & (ShopBooking.cancelled_by == "merchant")),
    )
    if store is not None:
        q = q.where(ShopBooking.store_id == store.id)
    return list(db.scalars(q.order_by(ShopBooking.day, ShopBooking.slot)))
