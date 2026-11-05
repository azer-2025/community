"""网格助手（B）：走访记录查看。网格员只看自己的，物业管家看全部；录入在 B3-63。"""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.grid import GridVisit
from ..models.houses import House, Resident
from ..models.staff import Staff
from ..serial.grid import visit_out

router = APIRouter(prefix="/api/grid", tags=["网格助手"])
viewers = require("grid", "manager")


@router.get("/visits")
def list_visits(
    scope: str = Query("all", pattern="^(all|todo)$"),
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    me: Staff = Depends(viewers),
):
    """scope=todo：还没跟进完的待办，按到期日先后；all：全部，新的在前。"""
    mine = [GridVisit.staff_id == me.id] if me.role == "grid" else []
    pending = [GridVisit.follow_up != "", GridVisit.done_at.is_(None)]
    if scope == "todo":
        conds = mine + pending
        order = [GridVisit.follow_up_on.asc(), GridVisit.id.asc()]
    else:
        conds = mine
        order = [GridVisit.visited_at.desc(), GridVisit.id.desc()]
    count = select(func.count()).select_from(GridVisit)
    total = db.scalar(count.where(*conds)) or 0
    todo = db.scalar(count.where(*mine, *pending)) or 0
    rows = db.execute(
        select(GridVisit, Staff, House, Resident)
        .join(Staff, Staff.id == GridVisit.staff_id)
        .join(House, House.id == GridVisit.house_id)
        .outerjoin(Resident, Resident.id == GridVisit.resident_id)
        .where(*conds)
        .order_by(*order)
        .offset((page - 1) * size)
        .limit(size)
    ).all()
    return {"total": total, "todo": todo, "items": [visit_out(*row) for row in rows]}
