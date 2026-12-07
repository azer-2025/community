"""评价接口（D-256）：一单评一次，评完在对方档案上累计。"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import community as rules
from ..services import community_reviews as svc

router = APIRouter(prefix="/api/community/reviews", tags=["社区评价"])


class ReviewIn(BaseModel):
    target_type: str
    target_id: int
    rating: int = Field(ge=rules.RATING_MIN, le=rules.RATING_MAX)
    text: str = Field("", max_length=rules.REVIEW_TEXT_MAX)


@router.post("")
def create(body: ReviewIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """评价：买到的闲置 / 做完的达人服务 / 参加过的活动。"""
    row = svc.create(db, me, target_type=body.target_type, target_id=body.target_id, rating=body.rating, text=body.text)
    return {"id": row.id, "rating": row.rating}


@router.get("")
def list_reviews(target_type: str, target_id: int, db: Session = Depends(get_db)):
    return {
        "items": svc.list_for(db, target_type, target_id),
        "summary": svc.summary(db, target_type, target_id),
    }
