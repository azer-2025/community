"""闲置转让（D-251）：直接卖断，标价大于 0 的订单下单时走平台线上支付（暂不做自动打款）。

- 物品：在售 → 有人想要 → 已谈好 → 已卖出
- 私信：买家和卖家在「某件东西」下直接聊，**手机号互不可见**
- 并发：抢物品用 `where status='available'`，只有一个人抢得到
"""

import logging

from fastapi import HTTPException
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from ..models.community import (
    CommunityFavorite,
    CommunityItem,
    CommunityItemMessage,
    CommunityRentOrder,
)
from ..models.houses import Resident
from ..rules import community as rules
from ..timeutil import iso, utcnow
from . import community as community_svc
from . import community_money, community_reports, notify, photos

log = logging.getLogger(__name__)


def _uploaded(db, me, photos_in):
    ids: list[int] = []
    for fid in (photos_in or [])[: rules.ITEM_PHOTOS_MAX]:
        try:
            photo = photos.from_upload(db, "community", int(fid), community_svc.uploader_of(me))
            ids.append(photo.large.id)
        except HTTPException:
            raise
        except Exception as e:  # noqa: BLE001 - 图片存不上就明确报错，不静默丢图
            raise HTTPException(400, f"照片没存上：{type(e).__name__}: {e}") from e
    return ids


def create(
    db: Session,
    me: Resident,
    *,
    title: str,
    category: str,
    description: str,
    price_fen: int,
    photos_in: list | None = None,
    delivery: str = "自提",
    kind: str = "goods",
    unit: str = "次",
) -> CommunityItem:
    if category not in rules.ITEM_CATEGORIES:
        raise HTTPException(400, "分类不对")
    community_reports.check_text(title, description)
    ids = _uploaded(db, me, photos_in)
    item = CommunityItem(
        owner_id=me.id,
        title=title.strip()[:40],
        category=category,
        description=description.strip(),
        price_fen=max(0, price_fen),
        photos=ids,
        place=(me.house.label if getattr(me, "house", None) is not None else ""),
        delivery=delivery if delivery in ("自提", "包邮") else "自提",
        kind=kind if kind in ("goods", "house") else "goods",
        unit=unit[:6] or "次",
        status="pending",
        review_version=1,
    )
    db.add(item)
    db.commit()
    return item


def list_items(
    db: Session,
    *,
    category: str = "",
    kind: str = "",
    q: str = "",
    sort: str = "",
    cursor: int | None = None,
    limit: int = 10,
) -> list[CommunityItem]:
    """列表（D-321）：分类/类型/关键词，排序 latest/cheap/expensive，游标为 id。"""
    stmt = select(CommunityItem).where(CommunityItem.status.in_(("available", "requested", "agreed", "sold")))
    if category:
        if category not in rules.ITEM_CATEGORIES:
            raise HTTPException(400, "分类不对")
        stmt = stmt.where(CommunityItem.category == category)
    if kind in ("goods", "house"):
        stmt = stmt.where(CommunityItem.kind == kind)
    if q:
        like = f"%{q.strip()[:40]}%"
        stmt = stmt.where(or_(CommunityItem.title.like(like), CommunityItem.description.like(like)))
    # 仍传末条 ID，在服务端恢复排序键，同值按 ID 降序续取。
    key = CommunityItem.price_fen if sort in ("cheap", "expensive") else None
    if key is None:
        if cursor:
            stmt = stmt.where(CommunityItem.id < cursor)
        stmt = stmt.order_by(CommunityItem.id.desc())
    else:
        if cursor:
            value = db.scalar(select(key).where(CommunityItem.id == cursor))
            if value is None:
                raise HTTPException(400, "分页位置失效，请刷新列表")
            later = key > value if sort == "cheap" else key < value
            stmt = stmt.where(later | ((key == value) & (CommunityItem.id < cursor)))
        stmt = stmt.order_by(key.asc() if sort == "cheap" else key.desc(), CommunityItem.id.desc())
    return list(db.scalars(stmt.limit(limit)))


def remove_photo(db: Session, me: Resident, item_id: int, index: int) -> CommunityItem:
    """删一张图（D-322）。"""
    item = _item(db, item_id)
    if item.owner_id != me.id:
        raise HTTPException(403, "只能改自己发布的")
    photos = list(item.photos or [])
    if index < 0 or index >= len(photos):
        raise HTTPException(404, "没有这张图")
    _submit(item)
    photos.pop(index)
    item.photos = photos
    db.commit()
    db.refresh(item)
    return item


def _submit(item):
    if item.status in ("requested", "agreed", "sold"):
        raise HTTPException(409, "交易商品不能修改")
    item.status = "pending"
    item.review_version = (item.review_version or 0) + 1
    item.reviewed_by = None
    item.review_note = None


def _item(db: Session, item_id: int) -> CommunityItem:
    item = db.get(CommunityItem, item_id, with_for_update=True)
    if item is None:
        raise HTTPException(404, "这件东西不在了")
    return item


def order_of(db: Session, item_id: int, resident_id: int) -> CommunityRentOrder | None:
    return db.scalar(
        select(CommunityRentOrder)
        .where(CommunityRentOrder.item_id == item_id, CommunityRentOrder.borrower_id == resident_id)
        .order_by(CommunityRentOrder.id.desc())
    )


def request(db: Session, me: Resident, item_id: int, *, note: str = "") -> CommunityRentOrder:
    """我想要：把物品从在售抢成「有人想要」，同时建一条订单。"""
    item = _item(db, item_id)
    if item.owner_id == me.id:
        raise HTTPException(409, "自己的东西不用想要")
    hit = db.execute(
        update(CommunityItem)
        .where(CommunityItem.id == item_id, CommunityItem.status == "available")
        .values(status="requested")
    ).rowcount
    if hit == 0:
        raise HTTPException(409, "已经有人先要了")
    order = CommunityRentOrder(
        item_id=item_id,
        borrower_id=me.id,
        status="requested",
        price_fen=item.price_fen or 0,
        title=item.title[:60],
        note=note[:200],
    )
    db.add(order)
    db.flush()
    pay = community_money.open_payment(
        db,
        biz="community_item",
        order_id=order.id,
        title=f"闲置 · {item.title}",
        amount_fen=order.price_fen,
        resident_id=me.id,
    )
    if pay is not None:
        order.pay_status, order.pay_no = "unpaid", pay.no
    db.commit()
    try:
        owner = db.get(Resident, item.owner_id)
        if owner is not None:
            notify.send(db, biz="community", title="有人想要你的闲置", body=f"「{item.title}」有人想要", resident=owner)
            db.commit()
    except Exception:  # noqa: BLE001 - 通知失败不影响下单
        log.warning("闲置通知没发出去：item=%s", item_id)
    return order


def buyer_order(db: Session, me: Resident, order_id: int) -> CommunityRentOrder:
    order = db.get(CommunityRentOrder, order_id)
    if order is None or order.borrower_id != me.id:
        raise HTTPException(404, "订单不存在")
    return order


def _owner_order(db: Session, me: Resident, order_id: int) -> tuple[CommunityRentOrder, CommunityItem]:
    order = db.get(CommunityRentOrder, order_id)
    if order is None:
        raise HTTPException(404, "订单不存在")
    item = _item(db, order.item_id)
    if item.owner_id != me.id:
        raise HTTPException(403, "只有卖家能操作")
    return order, item


def agree(db: Session, me: Resident, order_id: int) -> CommunityRentOrder:
    order, item = _owner_order(db, me, order_id)
    community_money.ensure_payable(db, order)
    if order.pay_status == "unpaid":
        raise HTTPException(409, "买家还没付款，等付了再同意")
    if order.pay_status == "refunded":
        raise HTTPException(409, "这单已经退款了")
    hit = db.execute(
        update(CommunityItem)
        .where(CommunityItem.id == item.id, CommunityItem.status == "requested")
        .values(status="agreed")
    ).rowcount
    if hit == 0:
        raise HTTPException(409, "这个订单状态变了")
    order.status = "agreed"
    db.commit()
    return order


def reject(db: Session, me: Resident, order_id: int) -> CommunityRentOrder:
    order, item = _owner_order(db, me, order_id)
    community_money.ensure_payable(db, order)
    if order.status not in ("requested", "agreed"):
        raise HTTPException(409, "这个订单状态变了")
    community_money.settle_for_cancel(db, order, reason="卖家拒绝", by="owner")
    order.status = "declined"
    db.execute(
        update(CommunityItem)
        .where(CommunityItem.id == item.id, CommunityItem.status.in_(("requested", "agreed")))
        .values(status="available")
    )
    db.commit()
    return order


def complete(db: Session, me: Resident, order_id: int) -> CommunityRentOrder:
    """成交（卖断）：卖家或买家都能点，物品置为已卖出。"""
    order = db.get(CommunityRentOrder, order_id)
    if order is None:
        raise HTTPException(404, "订单不存在")
    item = _item(db, order.item_id)
    if me.id not in (item.owner_id, order.borrower_id):
        raise HTTPException(403, "跟你没关系")
    community_money.ensure_payable(db, order)
    if order.pay_status == "unpaid":
        raise HTTPException(409, "买家还没付款，付了才能成交")
    if order.pay_status == "refunded":
        raise HTTPException(409, "这单已经退款了")
    hit = db.execute(
        update(CommunityRentOrder)
        .where(CommunityRentOrder.id == order_id, CommunityRentOrder.status == "agreed")
        .values(status="sold")
    ).rowcount
    if hit == 0:
        raise HTTPException(409, "还没谈好或已经卖出")
    db.execute(update(CommunityItem).where(CommunityItem.id == item.id).values(status="sold"))
    db.commit()
    db.refresh(order)
    return order


def cancel(db: Session, me: Resident, order_id: int) -> CommunityRentOrder:
    """买家反悔：订单取消，物品回到在售。"""
    order = db.get(CommunityRentOrder, order_id)
    if order is None:
        raise HTTPException(404, "订单不存在")
    if order.borrower_id != me.id:
        raise HTTPException(403, "只有买家能取消")
    community_money.ensure_payable(db, order)
    if order.status not in ("requested", "agreed"):
        raise HTTPException(409, "这个订单取消不了")
    community_money.settle_for_cancel(db, order, reason="买家取消", by="buyer")
    order.status = "cancelled"
    db.execute(
        update(CommunityItem)
        .where(CommunityItem.id == order.item_id, CommunityItem.status.in_(("requested", "agreed")))
        .values(status="available")
    )
    db.commit()
    return order


def take_off(db: Session, me: Resident, item_id: int) -> CommunityItem:
    """卖家下架：卖掉了不想留、或者不卖了，都从列表里消失（记录还在）。"""
    item = _item(db, item_id)
    if item.owner_id != me.id:
        raise HTTPException(403, "只有卖家能下架")
    if item.status in ("requested", "agreed", "sold"):
        raise HTTPException(409, "交易中的商品不能下架")
    item.status = "off"
    db.commit()
    return item


# ---- 站内私信（不暴露手机号） ----


def send_message(db: Session, me: Resident, item_id: int, body: str) -> CommunityItemMessage:
    item = _item(db, item_id)
    if item.owner_id != me.id and item.status in ("pending", "rejected", "off"):
        raise HTTPException(404, "该商品暂不可见")
    text = body.strip()
    if not text:
        raise HTTPException(400, "说点什么吧")
    if me.id == item.owner_id:
        # 卖家回谁：回最后一个找他的买家
        last = db.scalar(
            select(CommunityItemMessage)
            .where(CommunityItemMessage.item_id == item_id, CommunityItemMessage.to_id == me.id)
            .order_by(CommunityItemMessage.id.desc())
        )
        if last is None:
            raise HTTPException(409, "还没有人给你发消息")
        to_id = last.from_id
    else:
        to_id = item.owner_id
    row = CommunityItemMessage(item_id=item_id, from_id=me.id, to_id=to_id, body=text[:300])
    db.add(row)
    db.commit()
    try:
        who = db.get(Resident, to_id)
        if who is not None:
            notify.send(db, biz="community", title="闲置有新消息", body=f"「{item.title}」收到一条新消息", resident=who)
            db.commit()
    except Exception:  # noqa: BLE001 - 通知失败不影响消息
        log.warning("私信通知没发出去：item=%s", item_id)
    return row


def messages_of(db: Session, me: Resident, item_id: int) -> list[CommunityItemMessage]:
    """这件东西下我参与的所有消息；顺手把发给我的标成已读。"""
    item = _item(db, item_id)
    if item.owner_id != me.id and item.status in ("pending", "rejected", "off"):
        raise HTTPException(404, "该商品暂不可见")
    if me.id != item.owner_id:
        order = order_of(db, item_id, me.id)
        any_msg = db.scalar(
            select(CommunityItemMessage).where(
                CommunityItemMessage.item_id == item_id,
                (CommunityItemMessage.from_id == me.id) | (CommunityItemMessage.to_id == me.id),
            )
        )
        if order is None and any_msg is None:
            raise HTTPException(403, "先跟卖家说句话吧")
    rows = list(
        db.scalars(
            select(CommunityItemMessage)
            .where(
                CommunityItemMessage.item_id == item_id,
                (CommunityItemMessage.from_id == me.id) | (CommunityItemMessage.to_id == me.id),
            )
            .order_by(CommunityItemMessage.id)
        )
    )
    dirty = False
    for row in rows:
        if row.to_id == me.id and row.read_at is None:
            row.read_at = utcnow()
            dirty = True
    if dirty:
        db.commit()
    return rows


def messages_out(rows: list[CommunityItemMessage], me_id: int) -> list[dict]:
    return [
        {
            "id": r.id,
            "from_me": r.from_id == me_id,
            "body": r.body,
            "at": iso(r.created_at),
            "read": r.read_at is not None,
        }
        for r in rows
    ]


def threads(db: Session, me: Resident) -> list[dict]:
    """我的闲置私信：按东西分组，显示对方最后一句和未读数。"""
    rows = list(
        db.scalars(
            select(CommunityItemMessage)
            .where((CommunityItemMessage.from_id == me.id) | (CommunityItemMessage.to_id == me.id))
            .order_by(CommunityItemMessage.id.desc())
        )
    )
    seen: dict[int, dict] = {}
    for row in rows:
        if row.item_id in seen:
            continue
        item = db.get(CommunityItem, row.item_id)
        partner = db.get(Resident, row.to_id if row.from_id == me.id else row.from_id)
        seen[row.item_id] = {
            "item_id": row.item_id,
            "item_title": item.title if item and item.status not in ("pending", "rejected", "off") else "暂不可见",
            "partner_name": partner.name if partner else "邻居",
            "last": row.body,
            "at": iso(row.created_at),
            "unread": 0,
        }
    for row in db.scalars(
        select(CommunityItemMessage).where(CommunityItemMessage.to_id == me.id, CommunityItemMessage.read_at.is_(None))
    ):
        if row.item_id in seen:
            seen[row.item_id]["unread"] += 1
    return list(seen.values())


def orders_of(db: Session, me: Resident) -> dict:
    mine = list(
        db.scalars(select(CommunityItem).where(CommunityItem.owner_id == me.id).order_by(CommunityItem.id.desc()))
    )
    bought = list(
        db.scalars(
            select(CommunityRentOrder)
            .where(CommunityRentOrder.borrower_id == me.id)
            .order_by(CommunityRentOrder.id.desc())
        )
    )
    incoming: list[CommunityRentOrder] = []
    if mine:
        ids = [i.id for i in mine]
        incoming = list(
            db.scalars(
                select(CommunityRentOrder)
                .where(CommunityRentOrder.item_id.in_(ids))
                .order_by(CommunityRentOrder.id.desc())
            )
        )
    return {
        "mine": [
            {"id": i.id, "title": i.title, "status": i.status, "review_note": i.review_note, "price_fen": i.price_fen}
            for i in mine
        ],
        "bought": [
            {
                "id": o.id,
                "item_id": o.item_id,
                "status": o.status,
                "title": o.title,
                "price_fen": o.price_fen,
                "pay_status": o.pay_status,
                "pay_status_name": rules.ORDER_PAY_STATUS.get(o.pay_status, o.pay_status),
                "need_pay": o.pay_status == "unpaid",
                "at": iso(o.created_at),
            }
            for o in bought
        ],
        "incoming": [
            {
                "id": o.id,
                "item_id": o.item_id,
                "buyer_id": o.borrower_id,
                "status": o.status,
                "title": o.title,
                "price_fen": o.price_fen,
                "pay_status": o.pay_status,
                "pay_status_name": rules.ORDER_PAY_STATUS.get(o.pay_status, o.pay_status),
                "at": iso(o.created_at),
            }
            for o in incoming
        ],
    }


def toggle_favorite(db: Session, me: Resident, item_id: int) -> dict:
    """收藏 / 取消收藏（D-297）。"""
    item = _item(db, item_id)
    if item.owner_id != me.id and item.status in ("pending", "rejected", "off"):
        raise HTTPException(404, "该商品暂不可见")
    row = db.scalar(
        select(CommunityFavorite).where(
            CommunityFavorite.resident_id == me.id,
            CommunityFavorite.item_id == item_id,
        )
    )
    if row is not None:
        db.delete(row)
        db.commit()
        return {"favorited": False}
    db.add(CommunityFavorite(resident_id=me.id, item_id=item_id))
    db.commit()
    return {"favorited": True}


def list_favorites(db: Session, me: Resident, limit: int = 60) -> list[CommunityItem]:
    """我收藏的闲置。"""
    rows = db.scalars(
        select(CommunityFavorite)
        .where(CommunityFavorite.resident_id == me.id)
        .order_by(CommunityFavorite.id.desc())
        .limit(limit)
    )
    ids = [r.item_id for r in rows]
    if not ids:
        return []
    items = list(
        db.scalars(
            select(CommunityItem).where(
                CommunityItem.id.in_(ids), CommunityItem.status.not_in(("pending", "rejected", "off"))
            )
        )
    )
    order = {iid: idx for idx, iid in enumerate(ids)}
    return sorted(items, key=lambda x: order.get(x.id, 999))


def detail(db: Session, me: Resident, item_id: int) -> dict:
    """单品详情（D-316）：顺手把浏览数 +1。"""
    item = _item(db, item_id)
    if item.owner_id != me.id and item.status in ("pending", "rejected", "off"):
        raise HTTPException(404, "该商品暂不可见")
    item.view_count = (item.view_count or 0) + 1
    db.commit()
    db.refresh(item)
    fav = db.scalar(
        select(CommunityFavorite).where(CommunityFavorite.resident_id == me.id, CommunityFavorite.item_id == item_id)
    )
    order = order_of(db, item_id, me.id) if me.id != item.owner_id else None
    return {
        "item": item,
        "favorited": fav is not None,
        "my_order": order.status if order is not None else None,
        "is_owner": me.id == item.owner_id,
    }


def edit_item(db: Session, me: Resident, item_id: int, data: dict) -> CommunityItem:
    """编辑自己的闲置（D-318）：改完重新上架，别人能再看到。"""
    item = _item(db, item_id)
    if item.owner_id != me.id:
        raise HTTPException(403, "只能改自己发布的")
    if item.status in ("requested", "agreed", "sold"):
        raise HTTPException(409, "已经有人想要了，先处理订单")
    community_reports.check_text(data.get("title") or "", data.get("description") or "")
    if data.get("photos") is not None:
        item.photos = _uploaded(db, me, data["photos"])
    for key in ("title", "category", "description", "price_fen", "delivery", "kind", "unit"):
        if key in data and data[key] is not None:
            setattr(item, key, data[key])
    if item.kind not in ("goods", "house"):
        item.kind = "goods"
    _submit(item)
    db.commit()
    db.refresh(item)
    return item


def relist(db: Session, me: Resident, item_id: int) -> CommunityItem:
    """重新上架（D-318）：已下架 → 待审核。"""
    item = _item(db, item_id)
    if item.owner_id != me.id:
        raise HTTPException(403, "只能上架自己发布的")
    if item.status in ("requested", "agreed", "sold"):
        raise HTTPException(409, "已经有人想要了，先处理订单")
    _submit(item)
    db.commit()
    db.refresh(item)
    return item
