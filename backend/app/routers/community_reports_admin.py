"""后台处理社区举报（D-258）：物业看闲置/达人的举报，决定下架还是恢复。"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.staff import Staff
from ..services import community_reports as svc

router = APIRouter(prefix="/api/community/admin/reports", tags=["社区举报（后台）"])
managers = require("manager")


class HandleIn(BaseModel):
    hide: bool = True


@router.get("")
def list_reports(db: Session = Depends(get_db), _: Staff = Depends(managers)):
    return svc.list_reports(db)


@router.post("/{target_type}/{target_id}")
def handle(
    target_type: str, target_id: int, body: HandleIn, db: Session = Depends(get_db), _: Staff = Depends(managers)
):
    """下架（hide=true）或恢复（hide=false）。"""
    return svc.handle(db, target_type=target_type, target_id=target_id, hide=body.hide)
