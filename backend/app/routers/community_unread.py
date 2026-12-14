"""社区未读汇总（D-254）：给居民端侧边栏和首页提醒用。

一次返回两件事：闲置私信有几条没读（谁发的、哪件东西）、站内信有几条没读。
"""

from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.community import (
    CommunityItem,
    CommunityItemMessage,
    CommunityTalent,
    CommunityTalentMessage,
    CommunityTalentOrder,
)
from ..models.houses import Resident
from ..models.notices import Notice
from ..models.notify import NotifyMessage
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/community/unread", tags=["社区未读"])


@router.get("")
def unread(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    item_count = (
        db.scalar(
            select(func.count())
            .select_from(CommunityItemMessage)
            .where(CommunityItemMessage.to_id == me.id, CommunityItemMessage.read_at.is_(None))
        )
        or 0
    )
    msg_count = (
        db.scalar(
            select(func.count())
            .select_from(NotifyMessage)
            .where(
                NotifyMessage.channel == "app",
                NotifyMessage.target == "resident",
                NotifyMessage.target_id == me.id,
                NotifyMessage.read_at.is_(None),
            )
        )
        or 0
    )
    latest_item = None
    last = db.scalar(
        select(CommunityItemMessage)
        .where(CommunityItemMessage.to_id == me.id, CommunityItemMessage.read_at.is_(None))
        .order_by(CommunityItemMessage.id.desc())
    )
    if last is not None:
        item = db.get(CommunityItem, last.item_id)
        sender = db.get(Resident, last.from_id)
        latest_item = {
            "item_id": last.item_id,
            "item_title": item.title if item else "",
            "from_name": sender.name if sender else "邻居",
            "body": last.body,
            "at": iso(last.created_at),
        }
    # 两小时内开始的活动：侧边栏提醒「活动即将开始」（D-313）
    now = utcnow()
    soon = db.scalars(
        select(Notice)
        .where(
            Notice.published.is_(True),
            Notice.kind == "activity",
            Notice.start_at.is_not(None),
            Notice.start_at > now,
            Notice.start_at <= now + timedelta(hours=2),
        )
        .order_by(Notice.start_at)
    ).all()
    upcoming = [
        {
            "id": n.id,
            "title": n.title,
            "starts_at": iso(n.start_at),
            "minutes": max(1, int((n.start_at - now).total_seconds() // 60)),
        }
        for n in soon
    ]
    return {
        "item_messages": item_count,
        "notices": msg_count,
        "total": item_count + msg_count,
        "latest_item": latest_item,
        "upcoming": upcoming,
    }


@router.get("/inbox")
def inbox(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """统一消息流（D-320）：闲置私信、达人订单聊天合并成会话列表，按最后一条排序。"""
    chats: list[dict] = []

    item_msgs = db.scalars(
        select(CommunityItemMessage)
        .where((CommunityItemMessage.from_id == me.id) | (CommunityItemMessage.to_id == me.id))
        .order_by(CommunityItemMessage.id.desc())
        .limit(300)
    ).all()
    seen: set[int] = set()
    for msg in item_msgs:
        if msg.item_id in seen:
            continue
        seen.add(msg.item_id)
        item = db.get(CommunityItem, msg.item_id)
        other = db.get(Resident, msg.from_id if msg.to_id == me.id else msg.to_id)
        unread = sum(1 for m in item_msgs if m.item_id == msg.item_id and m.to_id == me.id and m.read_at is None)
        chats.append(
            {
                "kind": "item",
                "thread_id": msg.item_id,
                "title": item.title if item else "闲置",
                "from_name": other.name if other else "邻居",
                "preview": msg.body,
                "at": iso(msg.created_at),
                "unread": unread,
            }
        )

    talent_msgs = db.scalars(
        select(CommunityTalentMessage)
        .where((CommunityTalentMessage.from_id == me.id) | (CommunityTalentMessage.to_id == me.id))
        .order_by(CommunityTalentMessage.id.desc())
        .limit(300)
    ).all()
    seen_orders: set[int] = set()
    for msg in talent_msgs:
        if msg.order_id in seen_orders:
            continue
        seen_orders.add(msg.order_id)
        order = db.get(CommunityTalentOrder, msg.order_id)
        talent = db.get(CommunityTalent, order.talent_id) if order else None
        other = db.get(Resident, msg.from_id if msg.to_id == me.id else msg.to_id)
        unread_t = sum(1 for x in talent_msgs if x.order_id == msg.order_id and x.to_id == me.id and x.read_at is None)
        chats.append(
            {
                "kind": "talent",
                "thread_id": msg.order_id,
                "title": (talent.intro if talent else "") or "达人预约",
                "from_name": other.name if other else "邻居",
                "preview": msg.body,
                "at": iso(msg.created_at),
                "unread": unread_t,
            }
        )

    chats.sort(key=lambda c: c["at"] or "", reverse=True)
    return {"chats": chats[:50]}
