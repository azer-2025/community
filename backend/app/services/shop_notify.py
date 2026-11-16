"""周边好店给居民发的站内信（D-229，docs/rules/shop.md「居民收到的消息」）。

商户端办了跟居民有关的事（接单、备好、取消、叫号、取消预约、回复评价、推送营销内容），居民端「消息」里收到一条，
点进去是对应的订单或店铺页；预约当天早上再提醒一次（定时任务 shop.booking_remind）。
都走 services/notify.send 的站内信渠道，不 commit，跟调用方的事务一起提交。
"""

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.marketing import MarketingContent
from ..models.merchant import Merchant, MerchantStore
from ..models.nearby import NearbyReview
from ..models.shop import ShopBooking, ShopOrder, ShopQueue, ShopReview
from ..rules.shop import BOOKING_REMIND_AT, RESIDENT_NOTICES
from ..timeutil import cn_date
from . import jobs, notify

BIZ = "shops"  # 居民端服务目录名：「消息」里显示成「周边好店」的图标和名字
BASE = "/s/shops"


def _send(db: Session, event: str, resident: Resident, title: str, body: str, link: str) -> None:
    if event not in RESIDENT_NOTICES:
        raise ValueError(f"rules/shop.py 的 RESIDENT_NOTICES 里没有：{event}")
    notify.send(db, biz=BIZ, title=title, body=body, link=link, resident=resident)


def _when(day, slot: str) -> str:
    return f"{day.month}月{day.day}日 {slot}"


def order_changed(db: Session, order: ShopOrder, action: str) -> None:
    """商户点了接单、备好了、取消订单之后调；「完成」不发。"""
    store, no = order.store, f"{order.day_no} 号"
    link = f"{BASE}/orders/{order.id}"
    things = "、".join(f"{x.name}×{x.quantity}" for x in order.items)
    if action == "accept":
        _send(db, "order_accept", order.resident, f"{store.name}接单了", f"{no}：{things}，店里正在备货。", link)
    elif action == "ready" and order.mode == "delivery":
        _send(db, "order_ready", order.resident, f"{store.name}出发送货了", f"{no}：{things}，正在送过来。", link)
    elif action == "ready":
        where = f"，地址：{store.address}" if store.address else ""
        _send(db, "order_ready", order.resident, f"{store.name}：可以来取了", f"到店报「{no}」取货{where}。", link)
    elif action == "cancel":
        body = f"{no}：{things}。原因：{order.cancel_reason}"
        _send(db, "order_cancel", order.resident, f"{store.name}取消了你的订单", body, link)


def queue_called(db: Session, ticket: ShopQueue) -> None:
    store = ticket.store
    _send(
        db,
        "queue_call",
        ticket.resident,
        f"{store.name}叫到你了",
        f"{ticket.no} 号，请到店里。过号了可以在店铺页重新取号。",
        f"{BASE}/store/{store.id}",
    )


def booking_cancelled(db: Session, b: ShopBooking) -> None:
    """商户取消预约之后调（居民自己取消不发）。"""
    body = f"{_when(b.day, b.slot)} 的预约，原因：{b.cancel_reason}"
    _send(db, "booking_cancel", b.resident, f"{b.store.name}取消了你的预约", body, f"{BASE}/store/{b.store_id}")


def review_replied(db: Session, review: ShopReview | NearbyReview, first: bool) -> None:
    """店长回复评价之后调；first=False（改回复）不发。线上下单的评价链到那一单，到店买单的链到「社区 → 附近」的店铺页。"""
    if not first:
        return
    if isinstance(review, ShopReview):
        store, link = review.store, f"{BASE}/orders/{review.order_id}"
    else:
        store, link = review.shop.store, f"/s/community/shop/{review.shop_id}"
    resident = db.get(Resident, review.resident_id)
    _send(db, "review_reply", resident, f"{store.name}回复了你的评价", review.reply[:120], link)


def content_pushed(db: Session, content: MarketingContent, residents: list[Resident]) -> None:
    """营销内容推给这些居民（已经按「接收周边商户消息」和每户每周的条数筛过）。"""
    who = (
        db.get(MerchantStore, content.store_id).name if content.store_id else db.get(Merchant, content.merchant_id).name
    )
    first = content.body.strip().splitlines()[0] if content.body.strip() else ""
    title = f"{who}：{content.title or first[:30]}"
    for r in residents:
        _send(db, "content_push", r, title, content.body[:120], f"{BASE}/post/{content.id}")


def remind_today(db: Session, day) -> int:
    """今天还是「已预约」的每个预约提醒一次，返回几条。"""
    rows = db.scalars(
        select(ShopBooking).where(ShopBooking.day == day, ShopBooking.status == "booked").order_by(ShopBooking.slot)
    ).all()
    for b in rows:
        store: MerchantStore = b.store
        where = f"地址：{store.address}。" if store.address else ""
        _send(
            db,
            "booking_today",
            b.resident,
            f"今天 {b.slot} 在{store.name}有预约",
            f"{where}去不了可以在店铺页取消，店里好安排。",
            f"{BASE}/store/{store.id}",
        )
    return len(rows)


@jobs.daily("shop.booking_remind", BOOKING_REMIND_AT)
def remind_job(db: Session, now: datetime) -> int:
    """预约当天早上提醒居民今天几点去哪家店（D-229）。"""
    return remind_today(db, cn_date(now))
