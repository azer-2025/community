"""家庭规划 CRUD，按同房同住户组共享。"""

from datetime import date

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..models.family_plan import FamilyPlan
from ..models.houses import Resident
from ..rules import family_plan as rules
from ..timeutil import utcnow
from . import household


def home_of(me: Resident) -> tuple[int, str]:
    return me.house_id, household.group_of(me)


def _scope(me: Resident):
    house_id, group = home_of(me)
    return FamilyPlan.house_id == house_id, FamilyPlan.house_group == group


def list_plans(db: Session, me: Resident) -> list[FamilyPlan]:
    return list(
        db.scalars(
            select(FamilyPlan)
            .where(*_scope(me))
            .order_by(FamilyPlan.plan_on.desc(), FamilyPlan.id.desc())
            .limit(rules.LIST_LIMIT)
        )
    )


def plan_of(db: Session, me: Resident, plan_id: int) -> FamilyPlan:
    row = db.scalar(select(FamilyPlan).where(FamilyPlan.id == plan_id, *_scope(me)))
    if row is None:
        raise HTTPException(404, "没有这条家庭计划")
    return row


def _check(title: str, content: str, request_key: str = "") -> tuple[str, str, str]:
    title = title.strip()
    content = content.strip()
    request_key = request_key.strip()
    if not title:
        raise HTTPException(400, "请填写计划标题")
    if len(title) > rules.TITLE_MAX:
        raise HTTPException(400, f"标题不能超过 {rules.TITLE_MAX} 个字")
    if not content:
        raise HTTPException(400, "请填写计划内容")
    if len(content) > rules.CONTENT_MAX:
        raise HTTPException(400, f"计划内容不能超过 {rules.CONTENT_MAX} 个字")
    if request_key and len(request_key) > rules.REQUEST_KEY_MAX:
        raise HTTPException(400, "请求编号格式不正确")
    return title, content, request_key


def create(
    db: Session,
    me: Resident,
    *,
    plan_on: date,
    title: str,
    content: str,
    request_key: str,
) -> FamilyPlan:
    title, content, request_key = _check(title, content, request_key)
    if not request_key:
        raise HTTPException(400, "缺少请求编号")
    existing = db.scalar(select(FamilyPlan).where(FamilyPlan.request_key == request_key, *_scope(me)))
    if existing is not None:
        return existing
    house_id, group = home_of(me)
    row = FamilyPlan(
        house_id=house_id,
        house_group=group,
        plan_on=plan_on,
        title=title,
        content=content,
        request_key=request_key,
        created_by=me.id,
        updated_by=me.id,
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(FamilyPlan).where(FamilyPlan.request_key == request_key, *_scope(me)))
        if existing is None:
            raise
        return existing
    return row


def update(
    db: Session,
    me: Resident,
    plan_id: int,
    *,
    plan_on: date,
    title: str,
    content: str,
) -> FamilyPlan:
    row = plan_of(db, me, plan_id)
    title, content, _ = _check(title, content)
    row.plan_on = plan_on
    row.title = title
    row.content = content
    row.updated_by = me.id
    row.updated_at = utcnow()
    db.commit()
    return row


def remove(db: Session, me: Resident, plan_id: int) -> None:
    db.delete(plan_of(db, me, plan_id))
    db.commit()
