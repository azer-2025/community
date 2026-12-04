"""居民端家庭规划。"""

from datetime import date

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.family_plan import FamilyPlan
from ..models.houses import Resident
from ..rules import family_plan as rules
from ..services import family_plan as svc
from ..timeutil import iso

router = APIRouter(prefix="/api/family-plans", tags=["家庭规划"])


def plan_out(row: FamilyPlan) -> dict:
    return {
        "id": row.id,
        "plan_on": row.plan_on.isoformat(),
        "title": row.title,
        "content": row.content,
        "created_at": iso(row.created_at),
        "updated_at": iso(row.updated_at),
    }


class PlanIn(BaseModel):
    plan_on: date
    title: str = Field(min_length=1, max_length=rules.TITLE_MAX)
    content: str = Field(min_length=1, max_length=rules.CONTENT_MAX)


class NewPlanIn(PlanIn):
    request_key: str = Field(min_length=1, max_length=rules.REQUEST_KEY_MAX)


@router.get("")
def list_plans(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return {"items": [plan_out(row) for row in svc.list_plans(db, me)]}


@router.post("", status_code=201)
def create_plan(body: NewPlanIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return plan_out(
        svc.create(
            db,
            me,
            plan_on=body.plan_on,
            title=body.title,
            content=body.content,
            request_key=body.request_key,
        )
    )


@router.get("/{plan_id}")
def get_plan(plan_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return plan_out(svc.plan_of(db, me, plan_id))


@router.put("/{plan_id}")
def update_plan(
    plan_id: int,
    body: PlanIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    return plan_out(svc.update(db, me, plan_id, plan_on=body.plan_on, title=body.title, content=body.content))


@router.delete("/{plan_id}", status_code=204)
def delete_plan(plan_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.remove(db, me, plan_id)
