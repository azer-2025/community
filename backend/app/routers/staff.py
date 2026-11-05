from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.staff import OperationLog, Staff
from ..rules.staff import ROLES
from ..security import hash_password
from ..services.staff import OPERATIONS, check_password, is_locked, log_operation
from ..timeutil import cn_day_start, iso

router = APIRouter(prefix="/api/staff", tags=["账号"])
admin = require()


class StaffIn(BaseModel):
    """修改账号。密码不在这里改：重置密码走 POST /{id}/password。"""

    name: str = Field(min_length=1, max_length=40)
    role: str
    phone: str = Field(default="", pattern=r"^(1\d{10})?$")
    active: bool = True


class StaffNew(StaffIn):
    username: str = Field(pattern=r"^[a-zA-Z0-9_.-]{3,40}$")
    password: str


class ResetIn(BaseModel):
    password: str


def staff_out(s: Staff) -> dict:
    return {
        "id": s.id,
        "username": s.username,
        "name": s.name,
        "role": s.role,
        "phone": s.phone,
        "active": s.active,
        "must_change_password": s.must_change_password,
        "locked": is_locked(s),
        "created_at": iso(s.created_at),
    }


def _get(db: Session, staff_id: int) -> Staff:
    staff = db.get(Staff, staff_id)
    if not staff:
        raise HTTPException(404, "账号不存在")
    return staff


def _check_role(role: str) -> None:
    if role not in ROLES:
        raise HTTPException(400, "未知角色")


@router.get("")
def list_staff(db: Session = Depends(get_db), _: Staff = Depends(admin)):
    return [staff_out(s) for s in db.scalars(select(Staff).order_by(Staff.id)).all()]


@router.post("")
def add_staff(body: StaffNew, request: Request, db: Session = Depends(get_db), me: Staff = Depends(admin)):
    _check_role(body.role)
    check_password(body.password)
    if db.scalar(select(Staff).where(Staff.username == body.username)):
        raise HTTPException(400, "账号已存在")
    staff = Staff(
        username=body.username,
        name=body.name,
        role=body.role,
        phone=body.phone,
        active=body.active,
        password_hash=hash_password(body.password),
        must_change_password=True,
    )
    db.add(staff)
    db.flush()
    log_operation(db, request, me, "staff_create", f"账号 {staff.username}", f"{staff.name}，{ROLES[staff.role]}")
    db.commit()
    return staff_out(staff)


@router.put("/{staff_id}")
def update_staff(
    staff_id: int, body: StaffIn, request: Request, db: Session = Depends(get_db), me: Staff = Depends(admin)
):
    staff = _get(db, staff_id)
    _check_role(body.role)
    if staff.id == me.id and (body.role != "admin" or not body.active):
        raise HTTPException(400, "不能停用自己或取消自己的管理员角色")
    changes = []
    if body.name != staff.name:
        changes.append(f"姓名 {staff.name} → {body.name}")
    if body.role != staff.role:
        changes.append(f"角色 {ROLES[staff.role]} → {ROLES[body.role]}")
    if body.phone != staff.phone:
        changes.append(f"手机号 {staff.phone or '空'} → {body.phone or '空'}")
    was_active = staff.active
    staff.name, staff.role, staff.phone, staff.active = body.name, body.role, body.phone, body.active
    if was_active and not body.active:
        staff.token_version += 1  # 停用后再启用，停用前发出的令牌也不再有效
    target = f"账号 {staff.username}"
    if changes:
        log_operation(db, request, me, "staff_update", target, "；".join(changes))
    if was_active != body.active:
        log_operation(db, request, me, "staff_enable" if body.active else "staff_disable", target)
    db.commit()
    return staff_out(staff)


@router.post("/{staff_id}/password")
def reset_password(
    staff_id: int, body: ResetIn, request: Request, db: Session = Depends(get_db), me: Staff = Depends(admin)
):
    """管理员重置员工密码（B2-05）：员工用新密码登录后要先改成自己的密码；顺带解除登录锁定。"""
    staff = _get(db, staff_id)
    if staff.id == me.id:
        raise HTTPException(400, "自己的密码请点左下角「修改密码」修改")
    check_password(body.password)
    staff.password_hash = hash_password(body.password)
    staff.must_change_password = True
    staff.failed_logins, staff.locked_until = 0, None
    staff.token_version += 1  # 重置前已经登录着的也要用新密码重新登录
    log_operation(db, request, me, "password_reset", f"账号 {staff.username}")
    db.commit()
    return staff_out(staff)


@router.get("/logs")
def operation_logs(
    action: str = "",
    staff_id: int | None = None,
    q: str = "",
    start: date | None = None,
    end: date | None = None,
    page: int = Query(1, ge=1),
    size: int = Query(30, ge=1, le=100),
    db: Session = Depends(get_db),
    _: Staff = Depends(admin),
):
    """操作日志（B2-07、B2-08），新的在前。start、end 是北京时间的日期，含当天。"""
    conds = []
    if action:
        conds.append(OperationLog.action == action)
    if staff_id:
        conds.append(OperationLog.staff_id == staff_id)
    if q.strip():
        like = f"%{q.strip()}%"
        conds.append(or_(OperationLog.target.like(like), OperationLog.detail.like(like)))
    if start:
        conds.append(OperationLog.at >= cn_day_start(start))
    if end:
        conds.append(OperationLog.at < cn_day_start(end + timedelta(days=1)))
    total = db.scalar(select(func.count()).select_from(OperationLog).where(*conds)) or 0
    items = db.scalars(
        select(OperationLog).where(*conds).order_by(OperationLog.id.desc()).offset((page - 1) * size).limit(size)
    ).all()
    return {
        "total": total,
        "actions": OPERATIONS,
        "items": [
            {
                "id": x.id,
                "at": iso(x.at),
                "staff_id": x.staff_id,
                "staff": x.staff_name,
                "action": x.action,
                "action_name": OPERATIONS[x.action],
                "target": x.target,
                "detail": x.detail,
                "ip": x.ip,
            }
            for x in items
        ],
    }
