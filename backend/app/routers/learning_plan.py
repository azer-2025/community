"""儿童学习规划。"""

from datetime import date

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..agent import llm
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.learning_plan import LearningPlan
from ..rules import learning_plan as rules
from ..services import education_demo
from ..services import learning_plan as svc
from ..services.resident_points import charge
from ..services.writing import chat
from ..timeutil import cn_today, iso

router = APIRouter(prefix="/api/learning-plans", tags=["学习规划"])
LLM_TIMEOUT = 90


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def plan_out(row: LearningPlan) -> dict:
    return {
        "id": row.id,
        "child_id": row.child_id,
        "child_name": row.child.nickname,
        "grade": row.child.grade,
        "title": row.title,
        "goal": row.goal,
        "deadline": row.deadline.isoformat(),
        "daily_minutes": row.daily_minutes,
        "content": row.content,
        "created_at": iso(row.created_at),
        "updated_at": iso(row.updated_at),
    }


@router.get("/children")
def children(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    education_demo.ensure_education_demo(db, me)
    return [
        {"id": child.id, "nickname": child.nickname, "grade": child.grade} for child in svc.accessible_children(db, me)
    ]


@router.get("")
def list_plans(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    education_demo.ensure_education_demo(db, me)
    return {"items": [plan_out(row) for row in svc.list_plans(db, me)]}


class GenerateIn(BaseModel):
    child_id: int
    goal: str = Field(min_length=1, max_length=rules.GOAL_MAX)
    deadline: date
    daily_minutes: int = Field(ge=rules.DAILY_MINUTES_MIN, le=rules.DAILY_MINUTES_MAX)


@router.post("/generate", status_code=201)
async def generate_plan(
    request: Request,
    response: Response,
    body: GenerateIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    if body.deadline < cn_today():
        raise HTTPException(400, "期限不能早于今天")
    child = svc.child_of(db, me, body.child_id)
    goal = body.goal.strip()
    if not goal:
        raise HTTPException(400, "请填写学习目标")
    with charge(request, response, me, "plan"):
        reply, _ = await chat(
            db, _complete, "learning_plan", svc.prompt(child, goal, body.deadline, body.daily_minutes)
        )
        try:
            title, content = svc.parse_plan(reply)
        except ValueError as exc:
            raise HTTPException(502, "这份计划没有生成完整，请重试") from exc
        return plan_out(
            svc.save_generated(
                db,
                me,
                child_id=child.id,
                goal=goal,
                deadline=body.deadline,
                daily_minutes=body.daily_minutes,
                title=title,
                content=content,
            )
        )


@router.get("/{plan_id}")
def get_plan(plan_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return plan_out(svc.plan_of(db, me, plan_id))


class UpdateIn(BaseModel):
    title: str = Field(min_length=1, max_length=rules.TITLE_MAX)
    content: str = Field(min_length=1, max_length=rules.CONTENT_MAX)
    deadline: date
    daily_minutes: int = Field(ge=rules.DAILY_MINUTES_MIN, le=rules.DAILY_MINUTES_MAX)


@router.put("/{plan_id}")
def update_plan(
    plan_id: int,
    body: UpdateIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    return plan_out(svc.update(db, me, plan_id, **body.model_dump()))


@router.delete("/{plan_id}", status_code=204)
def delete_plan(plan_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.remove(db, me, plan_id)
