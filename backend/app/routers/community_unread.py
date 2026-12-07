"""社区未读汇总（D-254）：给居民端侧边栏和首页提醒用。

一次返回两件事：闲置私信有几条没读（谁发的、哪件东西）、站内信有几条没读。
"""

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.community import CommunityItem, CommunityItemMessage
from ..models.houses import Resident
from ..models.notify import NotifyMessage
from ..timeutil import iso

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
    return {
        "item_messages": item_count,
        "notices": msg_count,
        "total": item_count + msg_count,
        "latest_item": latest_item,
    }
