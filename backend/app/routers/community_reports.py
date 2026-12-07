"""举报接口（D-258）：居民举报闲置/达人，物业在后台处理。"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import community as rules
from ..services import community_reports as svc

router = APIRouter(prefix="/api/community/reports", tags=["社区举报"])


class ReportIn(BaseModel):
    target_type: str
    target_id: int
    reason: str = Field(default="other")


@router.post("")
def create(body: ReportIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """举报。闲置满 3 次自动下架；达人只提醒物业。"""
    return svc.report(db, me, target_type=body.target_type, target_id=body.target_id, reason=body.reason)


@router.get("/reasons")
def reasons():
    return rules.REPORT_REASONS
