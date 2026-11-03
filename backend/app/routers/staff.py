from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.staff import Staff
from ..rules.staff import ROLES
from ..security import hash_password
from ..timeutil import iso

router = APIRouter(prefix="/api/staff", tags=["账号"])
admin = require()


class StaffIn(BaseModel):
    username: str = Field(pattern=r"^[a-zA-Z0-9_.-]{3,40}$")
    name: str = Field(min_length=1, max_length=40)
    role: str
    phone: str = ""
    password: str = ""
    active: bool = True


def staff_out(s: Staff) -> dict:
    return {
        "id": s.id,
        "username": s.username,
        "name": s.name,
        "role": s.role,
        "phone": s.phone,
        "active": s.active,
        "created_at": iso(s.created_at),
    }


@router.get("")
def list_staff(db: Session = Depends(get_db), _: Staff = Depends(admin)):
    return [staff_out(s) for s in db.scalars(select(Staff).order_by(Staff.id)).all()]


@router.post("")
def add_staff(body: StaffIn, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    if body.role not in ROLES:
        raise HTTPException(400, "未知角色")
    if len(body.password) < 8:
        raise HTTPException(400, "初始密码至少 8 位")
    if db.scalar(select(Staff).where(Staff.username == body.username)):
        raise HTTPException(400, "账号已存在")
    staff = Staff(
        username=body.username,
        name=body.name,
        role=body.role,
        phone=body.phone,
        active=body.active,
        password_hash=hash_password(body.password),
    )
    db.add(staff)
    db.commit()
    return staff_out(staff)


@router.put("/{staff_id}")
def update_staff(staff_id: int, body: StaffIn, db: Session = Depends(get_db), me: Staff = Depends(admin)):
    staff = db.get(Staff, staff_id)
    if not staff:
        raise HTTPException(404, "账号不存在")
    if body.role not in ROLES:
        raise HTTPException(400, "未知角色")
    if staff.id == me.id and (body.role != "admin" or not body.active):
        raise HTTPException(400, "不能停用自己或取消自己的管理员角色")
    staff.name, staff.role, staff.phone, staff.active = body.name, body.role, body.phone, body.active
    if body.password:
        if len(body.password) < 8:
            raise HTTPException(400, "密码至少 8 位")
        staff.password_hash = hash_password(body.password)
    db.commit()
    return staff_out(staff)
