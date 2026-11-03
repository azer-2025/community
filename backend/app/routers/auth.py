from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_staff
from ..models.staff import Staff
from ..rules.staff import ROLES
from ..security import create_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["登录"])


class LoginIn(BaseModel):
    username: str
    password: str


class PasswordIn(BaseModel):
    old_password: str
    new_password: str


def me_out(s: Staff) -> dict:
    return {"id": s.id, "username": s.username, "name": s.name, "role": s.role, "role_name": ROLES[s.role]}


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    staff = db.scalar(select(Staff).where(Staff.username == body.username))
    if not staff or not staff.active or not verify_password(body.password, staff.password_hash):
        raise HTTPException(400, "账号或密码不正确")
    return {"token": create_token(staff.id), "user": me_out(staff)}


@router.get("/me")
def me(staff: Staff = Depends(current_staff)):
    return me_out(staff)


@router.post("/password")
def change_password(body: PasswordIn, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    if not verify_password(body.old_password, staff.password_hash):
        raise HTTPException(400, "原密码不正确")
    if len(body.new_password) < 8:
        raise HTTPException(400, "新密码至少 8 位")
    staff.password_hash = hash_password(body.new_password)
    db.commit()
    return {"ok": True}
