"""儿童学习规划存取与模型生成。"""

import json
import re
from datetime import date

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from ..models.houses import Resident
from ..models.learning_plan import LearningPlan
from ..models.study import ChildGuardian, ChildProfile
from ..rules import learning_plan as rules
from ..timeutil import cn_today, utcnow

PLAN_SYSTEM = """你是社区家庭学习规划助手。根据孩子的年级、目标和每天可用时间，写一份可执行的中文学习计划。
- 不制造焦虑，不安排超出每天可用时间的任务，不推荐具体培训机构或付费产品。
- 计划要分阶段、写清每天或每周做什么、如何检查和调整。
- 只输出 JSON，不要 Markdown 代码块：{"title":"计划标题","content":"完整计划正文"}"""


def accessible_children(db: Session, me: Resident) -> list[ChildProfile]:
    return list(
        db.scalars(
            select(ChildProfile)
            .join(ChildGuardian)
            .where(ChildGuardian.resident_id == me.id, ChildProfile.house_id == me.house_id)
            .order_by(ChildProfile.id)
        )
    )


def child_of(db: Session, me: Resident, child_id: int) -> ChildProfile:
    child = db.get(ChildProfile, child_id)
    if (
        child is None
        or child.house_id != me.house_id
        or db.scalar(
            select(ChildGuardian.id).where(ChildGuardian.child_id == child_id, ChildGuardian.resident_id == me.id)
        )
        is None
    ):
        raise HTTPException(404, "没有这个儿童档案")
    return child


def list_plans(db: Session, me: Resident) -> list[LearningPlan]:
    child_ids = [child.id for child in accessible_children(db, me)]
    if not child_ids:
        return []
    return list(
        db.scalars(
            select(LearningPlan)
            .where(LearningPlan.child_id.in_(child_ids))
            .options(joinedload(LearningPlan.child))
            .order_by(LearningPlan.updated_at.desc(), LearningPlan.id.desc())
            .limit(100)
        )
    )


def plan_of(db: Session, me: Resident, plan_id: int) -> LearningPlan:
    row = db.scalar(select(LearningPlan).where(LearningPlan.id == plan_id).options(joinedload(LearningPlan.child)))
    if row is None:
        raise HTTPException(404, "没有这份学习规划")
    child_of(db, me, row.child_id)
    return row


def prompt(child: ChildProfile, goal: str, deadline: date, daily_minutes: int) -> list[dict[str, str]]:
    remaining = (deadline - cn_today()).days + 1
    return [
        {"role": "system", "content": PLAN_SYSTEM},
        {
            "role": "user",
            "content": (
                f"孩子称呼：{child.nickname}\n年级：{child.grade}\n目标：{goal.strip()}\n"
                f"期限：{deadline.isoformat()}（约 {remaining} 天）\n每天可安排：{daily_minutes} 分钟"
            ),
        },
    ]


def parse_plan(reply: str) -> tuple[str, str]:
    match = re.search(r"\{.*\}", reply or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else {}
    except json.JSONDecodeError:
        data = {}
    title = str(data.get("title") or "").strip()
    content = str(data.get("content") or "").strip()
    if not title or not content:
        raise ValueError("模型没有返回完整的学习规划")
    return title[: rules.TITLE_MAX], content[: rules.CONTENT_MAX]


def save_generated(
    db: Session,
    me: Resident,
    *,
    child_id: int,
    goal: str,
    deadline: date,
    daily_minutes: int,
    title: str,
    content: str,
) -> LearningPlan:
    child_of(db, me, child_id)
    row = LearningPlan(
        child_id=child_id,
        created_by=me.id,
        title=title,
        goal=goal.strip(),
        deadline=deadline,
        daily_minutes=daily_minutes,
        content=content,
    )
    db.add(row)
    db.commit()
    return row


def update(
    db: Session,
    me: Resident,
    plan_id: int,
    *,
    title: str,
    content: str,
    deadline: date,
    daily_minutes: int,
) -> LearningPlan:
    row = plan_of(db, me, plan_id)
    title = title.strip()
    content = content.strip()
    if not title or len(title) > rules.TITLE_MAX:
        raise HTTPException(400, "请填写有效的计划标题")
    if not content or len(content) > rules.CONTENT_MAX:
        raise HTTPException(400, "请填写计划内容")
    if not rules.DAILY_MINUTES_MIN <= daily_minutes <= rules.DAILY_MINUTES_MAX:
        raise HTTPException(400, "每天可用时间超出范围")
    row.title, row.content, row.deadline, row.daily_minutes = title, content, deadline, daily_minutes
    row.updated_at = utcnow()
    db.commit()
    return row


def remove(db: Session, me: Resident, plan_id: int) -> None:
    db.delete(plan_of(db, me, plan_id))
    db.commit()
