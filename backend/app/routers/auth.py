from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_staff
from ..models.staff import Staff
from ..rules.staff import PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, ROLES
from ..security import create_token, hash_password, verify_password
from ..services.staff import authenticate, check_password, log_operation

router = APIRouter(prefix="/api/auth", tags=["登录"])


class LoginIn(BaseModel):
    username: str
    password: str


class PasswordIn(BaseModel):
    old_password: str
    new_password: str


class FirstPasswordIn(BaseModel):
    username: str
    old_password: str
    new_password: str


def me_out(s: Staff) -> dict:
    return {"id": s.id, "username": s.username, "name": s.name, "role": s.role, "role_name": ROLES[s.role]}


def _signed_in(staff: Staff) -> dict:
    return {"token": create_token(staff.id, staff.token_version), "user": me_out(staff)}


def _set_password(staff: Staff, old: str, new: str) -> None:
    check_password(new)
    if new == old:
        raise HTTPException(400, "新密码不能和原密码相同")
    staff.password_hash = hash_password(new)
    staff.must_change_password = False


@router.get("/password-rule")
def password_rule():
    """密码规则，给登录页和改密码表单提示用（登录前也能取）。"""
    return {
        "min_length": PASSWORD_MIN_LENGTH,
        "max_length": PASSWORD_MAX_LENGTH,
        "text": f"{PASSWORD_MIN_LENGTH}～{PASSWORD_MAX_LENGTH} 位，同时有字母和数字",
    }


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    """账号密码对了才发令牌。管理员新建或重置过密码的账号不发令牌，前端转到改密码（B2-09）。"""
    staff = authenticate(db, body.username, body.password)
    db.commit()
    if staff.must_change_password:
        return {"must_change_password": True}
    return _signed_in(staff)


@router.post("/first-password")
def first_password(body: FirstPasswordIn, request: Request, db: Session = Depends(get_db)):
    """首次登录（或被重置密码后）改密码：用管理员给的密码换成自己的，改好了才发令牌。"""
    staff = authenticate(db, body.username, body.old_password)
    if not staff.must_change_password:
        raise HTTPException(400, "这个账号不需要改密码，请直接登录")
    _set_password(staff, body.old_password, body.new_password)
    log_operation(db, request, staff, "password_change", f"账号 {staff.username}", "首次登录改密码")
    db.commit()
    return _signed_in(staff)


@router.get("/me")
def me(staff: Staff = Depends(current_staff)):
    return me_out(staff)


@router.post("/password")
def change_password(
    body: PasswordIn, request: Request, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)
):
    if not verify_password(body.old_password, staff.password_hash):
        raise HTTPException(400, "原密码不正确")
    _set_password(staff, body.old_password, body.new_password)
    log_operation(db, request, staff, "password_change", f"账号 {staff.username}")
    db.commit()
    return {"ok": True}
