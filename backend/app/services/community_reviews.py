"""评价（D-256）：买到的闲置、做完的达人服务、参加过的活动。

规矩：一单只能评一次；评价达人会把分数累计到达人档案上（列表里显示）。
"""

import logging

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..models.community import (
    CommunityItem,
    CommunityRentOrder,
    CommunityReview,
    CommunityTalent,
    CommunityTalentOrder,
)
from ..models.houses import Resident
from ..models.notices import Notice, Signup
from ..rules import community as rules
from ..timeutil import iso

log = logging.getLogger(__name__)


def _check_target(db: Session, me: Resident, target_type: str, target_id: int) -> int | None:
    """校验「我确实买过/做过/参加过」，返回被评价人（活动没有）。"""
    if target_type == "item":
        order = db.get(CommunityRentOrder, target_id)
        if order is None or order.borrower_id != me.id:
            raise HTTPException(403, "只能评价自己买到的")
        if order.status != "sold":
            raise HTTPException(409, "还没成交，评价不了")
        item = db.get(CommunityItem, order.item_id)
        return item.owner_id if item else None
    if target_type == "talent":
        order = db.get(CommunityTalentOrder, target_id)
        if order is None or order.resident_id != me.id:
            raise HTTPException(403, "只能评价自己约的")
        if order.status != "done":
            raise HTTPException(409, "还没完成，评价不了")
        talent = db.get(CommunityTalent, order.talent_id)
        return talent.resident_id if talent else None
    if target_type == "activity":
        row = db.scalar(select(Signup).where(Signup.notice_id == target_id, Signup.resident_id == me.id))
        notice = db.get(Notice, target_id)
        if row is None or notice is None:
            raise HTTPException(403, "没报名，评价不了")
        return None
    raise HTTPException(400, "评价对象不对")


def create(db: Session, me: Resident, *, target_type: str, target_id: int, rating: int, text: str) -> CommunityReview:
    if target_type not in rules.REVIEW_TARGETS:
        raise HTTPException(400, "评价对象不对")
    if not rules.RATING_MIN <= rating <= rules.RATING_MAX:
        raise HTTPException(400, "评分要 1～5 星")
    to_id = _check_target(db, me, target_type, target_id)
    row = CommunityReview(
        target_type=target_type,
        target_id=target_id,
        from_id=me.id,
        to_id=to_id,
        rating=rating,
        text=text.strip()[: rules.REVIEW_TEXT_MAX],
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "已经评价过了") from None
    if target_type == "talent" and to_id is not None:
        talent = db.scalar(select(CommunityTalent).where(CommunityTalent.resident_id == to_id))
        if talent is not None:
            talent.rating_sum += rating
            talent.rating_count += 1
            db.commit()
    return row


def out(row: CommunityReview, author: Resident | None) -> dict:
    return {
        "id": row.id,
        "target_type": row.target_type,
        "target_id": row.target_id,
        "rating": row.rating,
        "text": row.text,
        "at": iso(row.created_at),
        "from_name": author.name if author else "邻居",
    }


def list_for(db: Session, target_type: str, target_id: int) -> list[dict]:
    rows = list(
        db.scalars(
            select(CommunityReview)
            .where(CommunityReview.target_type == target_type, CommunityReview.target_id == target_id)
            .order_by(CommunityReview.id.desc())
        )
    )
    return [out(r, db.get(Resident, r.from_id)) for r in rows]


def summary(db: Session, target_type: str, target_id: int) -> dict:
    avg, count = db.execute(
        select(func.avg(CommunityReview.rating), func.count()).where(
            CommunityReview.target_type == target_type, CommunityReview.target_id == target_id
        )
    ).one()
    return {"count": count or 0, "rating": round(float(avg), 2) if avg else None}
