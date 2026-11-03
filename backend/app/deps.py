from collections.abc import Callable

from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from .db import get_db
from .models.staff import Staff
from .security import read_token


def current_staff(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> Staff:
    scheme, _, token = authorization.partition(" ")
    staff_id = read_token(token) if scheme.lower() == "bearer" and token else None
    staff = db.get(Staff, staff_id) if staff_id else None
    if not staff or not staff.active:
        raise HTTPException(401, "登录已失效，请重新登录")
    return staff


def require(*roles: str) -> Callable[..., Staff]:
    """限定角色；admin 总是放行。"""

    def checker(staff: Staff = Depends(current_staff)) -> Staff:
        if staff.role != "admin" and staff.role not in roles:
            raise HTTPException(403, "当前账号没有这个功能的权限")
        return staff

    return checker
