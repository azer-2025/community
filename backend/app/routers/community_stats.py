"""社区运营统计（D-323）：物业后台看社区的整体数字。"""

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.community import (
    CommunityFavorite,
    CommunityItem,
    CommunityItemMessage,
    CommunityRentOrder,
    CommunityTalent,
    CommunityTalentOrder,
    CommunityTargetReport,
)
from ..models.houses import Resident
from ..models.notices import Notice, Signup
from ..models.staff import Staff

router = APIRouter(prefix="/api/community/admin/stats", tags=["社区运营统计"])
managers = require("manager")


def _count(db: Session, model, *where) -> int:
    return db.scalar(select(func.count()).select_from(model).where(*where)) or 0


@router.get("")
def stats(db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """总数清单（D-323）：闲置/达人/活动/订单/举报/收藏。"""
    return {
        "items": _count(db, CommunityItem, CommunityItem.status.in_(("available", "requested", "agreed", "sold"))),
        "items_total": _count(db, CommunityItem),
        "talents": _count(db, CommunityTalent, CommunityTalent.status == "active"),
        "talents_total": _count(db, CommunityTalent),
        "rent_orders": _count(db, CommunityRentOrder),
        "rent_orders_done": _count(db, CommunityRentOrder, CommunityRentOrder.status == "sold"),
        "talent_orders": _count(db, CommunityTalentOrder),
        "talent_orders_done": _count(db, CommunityTalentOrder, CommunityTalentOrder.status == "done"),
        "activities": _count(db, Notice, Notice.kind == "activity", Notice.published.is_(True)),
        "signups": _count(db, Signup, Signup.waitlisted.is_(False)),
        "checked_in": _count(db, Signup, Signup.checked_in_at.is_not(None)),
        "waitlisted": _count(db, Signup, Signup.waitlisted.is_(True)),
        "item_messages": _count(db, CommunityItemMessage),
        "favorites": _count(db, CommunityFavorite),
        "reports": _count(db, CommunityTargetReport),
        "residents": _count(db, Resident),
    }
