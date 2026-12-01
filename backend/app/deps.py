import hmac
from collections.abc import Callable

from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy.orm import Session

from . import config
from .config import SERVICE_TOKEN
from .db import get_db
from .models.enterprise import Member
from .models.houses import Resident
from .models.staff import Staff
from .rules.enterprise import ROLES
from .rules.family_care import DEMO_STAFF
from .security import read_enterprise_token, read_resident_token, read_token


def current_staff(request: Request, authorization: str = Header(default=""), db: Session = Depends(get_db)) -> Staff:
    """每次请求都查账号：停用了，或令牌签发后重置过密码、停用过（令牌版本对不上），都要重新登录。"""
    scheme, _, token = authorization.partition(" ")
    claims = read_token(token) if scheme.lower() == "bearer" and token else None
    staff = db.get(Staff, claims[0]) if claims else None
    if not staff or not staff.active or claims[1] != staff.token_version:
        raise HTTPException(401, "登录已失效，请重新登录")
    if staff.username == DEMO_STAFF:
        path = request.url.path.rstrip("/")
        allowed = path in (
            "/api/auth/me",
            "/api/auth/password",
            "/api/meta",
            "/api/family-care/duty",
        ) or path.startswith("/api/family-care/duty/visits/")
        if not (config.DEV_MODE and config.FAMILY_CARE_DEMO and allowed):
            raise HTTPException(403, "演练值班账号只能使用家庭守护演练值班台")
    return staff


def current_resident(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> Resident:
    """居民端接口用：居民会话令牌（A3-05 签发）。居民已从台账移除、还没绑定，或绑定的房屋变了，都要重新登录。"""
    scheme, _, token = authorization.partition(" ")
    claims = read_resident_token(token) if scheme.lower() == "bearer" and token else None
    resident = db.get(Resident, claims[0]) if claims else None
    if not resident or not resident.activated or resident.house_id != claims[1]:
        raise HTTPException(401, "登录已失效，请重新打开")
    return resident


def current_member(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> Member:
    """企业端接口用：企业端令牌（A2-39 签发）。成员停用、企业停用，或令牌里的企业对不上，都要重新登录。"""
    scheme, _, token = authorization.partition(" ")
    claims = read_enterprise_token(token) if scheme.lower() == "bearer" and token else None
    member = db.get(Member, claims[0]) if claims else None
    if not member or not member.active or not member.enterprise.active or member.enterprise_id != claims[1]:
        raise HTTPException(401, "登录已失效，请重新登录")
    return member


def require_enterprise(*roles: str) -> Callable[..., Member]:
    """企业端接口限定角色（rules/enterprise.py 的 ROLES，如只给管理员）。"""

    def checker(member: Member = Depends(current_member)) -> Member:
        if member.role not in roles:
            raise HTTPException(403, f"只有{'、'.join(ROLES[r] for r in roles)}能用这个功能")
        return member

    return checker


def require(*roles: str) -> Callable[..., Staff]:
    """限定角色；admin 总是放行。"""

    def checker(staff: Staff = Depends(current_staff)) -> Staff:
        if staff.role != "admin" and staff.role not in roles:
            raise HTTPException(403, "当前账号没有这个功能的权限")
        return staff

    return checker


def service_caller(authorization: str = Header(default="")) -> None:
    """内部接口（/api/internal/*）只认服务令牌（A2-07）：后台账号的登录令牌也不行。main.py 挂载 internal 时统一加上。"""
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token or not hmac.compare_digest(token.encode(), SERVICE_TOKEN.encode()):
        raise HTTPException(401, "缺少服务令牌或令牌不对：内部接口只给 MCP 网关和业务 MCP 调用")
