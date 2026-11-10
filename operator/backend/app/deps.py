from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from . import rules
from .db import get_db
from .models import AuditLog, User
from .security import read_token


def current_user(authorization: str = Header(""), db: Session = Depends(get_db)) -> User:
    token = authorization.removeprefix("Bearer ").strip()
    uid = read_token(token) if token else None
    user = db.get(User, uid) if uid else None
    if not user or not user.active:
        raise HTTPException(401, "登录已过期，请重新登录")
    return user


def module(name: str, write: bool = False):
    """能进这个模块的账号；write=True 时还要求能改（测试角色只能看、能调试）。"""

    def dep(user: User = Depends(current_user)) -> User:
        if name not in rules.ROLE_MODULES[user.role]:
            raise HTTPException(403, f"你的账号没有「{rules.MODULES[name]}」的权限")
        if write and user.role not in rules.WRITE_ROLES:
            raise HTTPException(403, "测试账号只能查看和调试，不能修改")
        return user

    return dep


def audit(db: Session, user: User | None, module_name: str, action: str, target: str = "", detail: str = "") -> None:
    """所有上线、修改、下线、巡检、工单操作都留痕（和业务写在同一个事务里提交）。"""
    db.add(
        AuditLog(actor_id=user.id if user else None, module=module_name, action=action, target=target, detail=detail)
    )
