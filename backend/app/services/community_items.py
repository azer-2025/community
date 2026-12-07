"""闲置物品短借（D-249 第二档）：发布、申请、同意/拒绝、借出、归还。

一期不收押金、不做资金托管；价格只是参考，钱线下一手交。
并发：借还状态迁移一律用 `update ... where status=期望值`，同一个人抢不到第二次。
"""

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..models.community import CommunityItem, CommunityRentOrder
from ..models.houses import Resident
from ..rules import community as rules
from ..timeutil import utcnow
from . import notify


def create(
    db: Session,
    me: Resident,
    *,
    title: str,
    category: str,
    description: str,
    price_fen: int,
    photos: list | None = None,
) -> CommunityItem:
    if category not in rules.ITEM_CATEGORIES:
        raise HTTPException(400, "分类不对")
    item = CommunityItem(
        owner_id=me.id,
        title=title.strip()[:40],
        category=category,
        description=description.strip(),
        price_fen=max(0, price_fen),
        photos=photos or [],
        status="available",
    )
    db.add(item)
    db.commit()
    return item


def list_items(db: Session, *, category: str = "", limit: int = 40) -> list[CommunityItem]:
    stmt = select(CommunityItem).where(CommunityItem.status != "off")
    if category:
        if category not in rules.ITEM_CATEGORIES:
            raise HTTPException(400, "分类不对")
        stmt = stmt.where(CommunityItem.category == category)
    return list(db.scalars(stmt.order_by(CommunityItem.id.desc()).limit(limit)))


def _item(db: Session, item_id: int) -> CommunityItem:
    item = db.get(CommunityItem, item_id)
    if item is None:
        raise HTTPException(404, "这件东西不在了")
    return item


def request(db: Session, me: Resident, item_id: int, *, note: str = "") -> CommunityRentOrder:
    """申请借用：把物品从 available 抢成 requested，只有一个申请能成功。"""
    item = _item(db, item_id)
    if item.owner_id == me.id:
        raise HTTPException(409, "自己的东西不用申请")
    hit = db.execute(
        update(CommunityItem)
        .where(CommunityItem.id == item_id, CommunityItem.status == "available")
        .values(status="requested")
    ).rowcount
    if hit == 0:
        raise HTTPException(409, "已经有人先申请了")
    order = CommunityRentOrder(item_id=item_id, borrower_id=me.id, status="requested", note=note[:200])
    db.add(order)
    db.commit()
    try:
        owner = db.get(Resident, item.owner_id)
        if owner is not None:
            notify.send(
                db, biz="community", title="有人想借你的东西", body=f"「{item.title}」有人申请借用", resident=owner
            )
    except Exception:  # noqa: BLE001 - 通知失败不影响申请
        pass
    return order


def agree(db: Session, me: Resident, order_id: int) -> CommunityRentOrder:
    order = db.get(CommunityRentOrder, order_id)
    if order is None:
        raise HTTPException(404, "申请不存在")
    item = _item(db, order.item_id)
    if item.owner_id != me.id:
        raise HTTPException(403, "只有主人家能同意")
    hit = db.execute(
        update(CommunityItem)
        .where(CommunityItem.id == item.id, CommunityItem.status == "requested")
        .values(status="agreed")
    ).rowcount
    if hit == 0:
        raise HTTPException(409, "这个申请状态变了")
    order.status = "agreed"
    db.commit()
    return order


def reject(db: Session, me: Resident, order_id: int) -> CommunityRentOrder:
    order = db.get(CommunityRentOrder, order_id)
    if order is None:
        raise HTTPException(404, "申请不存在")
    item = _item(db, order.item_id)
    if item.owner_id != me.id:
        raise HTTPException(403, "只有主人家能拒绝")
    order.status = "declined"
    # 退回可借，别人还能申请
    db.execute(
        update(CommunityItem)
        .where(CommunityItem.id == item.id, CommunityItem.status.in_(("requested", "agreed")))
        .values(status="available")
    )
    db.commit()
    return order


def _move(db: Session, order: CommunityRentOrder, frm: str, to: str, item_status: str) -> CommunityRentOrder:
    hit = db.execute(
        update(CommunityRentOrder)
        .where(CommunityRentOrder.id == order.id, CommunityRentOrder.status == frm)
        .values(status=to)
    ).rowcount
    if hit == 0:
        raise HTTPException(409, "状态变了，刷新看看")
    db.execute(update(CommunityItem).where(CommunityItem.id == order.item_id).values(status=item_status))
    db.commit()
    db.refresh(order)
    return order


def mark_borrowed(db: Session, me: Resident, order_id: int) -> CommunityRentOrder:
    order = db.get(CommunityRentOrder, order_id)
    if order is None:
        raise HTTPException(404, "申请不存在")
    item = _item(db, order.item_id)
    if me.id not in (item.owner_id, order.borrower_id):
        raise HTTPException(403, "跟你没关系")
    return _move(db, order, "agreed", "borrowed", "borrowed")


def mark_returned(db: Session, me: Resident, order_id: int) -> CommunityRentOrder:
    order = db.get(CommunityRentOrder, order_id)
    if order is None:
        raise HTTPException(404, "申请不存在")
    item = _item(db, order.item_id)
    if me.id not in (item.owner_id, order.borrower_id):
        raise HTTPException(403, "跟你没关系")
    # 归还后物品回到"可借"，别人还能申请
    return _move(db, order, "borrowed", "returned", "available")


def orders_of(db: Session, me: Resident) -> dict:
    mine = list(
        db.scalars(select(CommunityItem).where(CommunityItem.owner_id == me.id).order_by(CommunityItem.id.desc()))
    )
    borrowed = list(
        db.scalars(
            select(CommunityRentOrder)
            .where(CommunityRentOrder.borrower_id == me.id)
            .order_by(CommunityRentOrder.id.desc())
        )
    )
    incoming = []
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
        "mine": [{"id": i.id, "title": i.title, "status": i.status, "price_fen": i.price_fen} for i in mine],
        "borrowed": [
            {"id": o.id, "item_id": o.item_id, "status": o.status, "at": o.created_at.isoformat()} for o in borrowed
        ],
        "incoming": [
            {
                "id": o.id,
                "item_id": o.item_id,
                "borrower_id": o.borrower_id,
                "status": o.status,
                "at": o.created_at.isoformat(),
            }
            for o in incoming
        ],
        "now": utcnow().isoformat(),
    }
