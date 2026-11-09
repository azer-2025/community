"""商户（B，docs/merchant.md）：后台审核入驻（B2-34）；商户端登录依赖 current_merchant_user、require_merchant（B2-33，D-201）。

商户令牌由 A 的 security.create_merchant_token 签发（#129）；每次请求都查账号是否启用、商户是否停用，停用立即生效。
"""

from collections.abc import Callable

from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.merchant import Merchant, MerchantUser
from ..models.staff import Staff
from ..rules.merchant import REASON_MAX, REVIEW, ROLES, STATUS
from ..security import read_merchant_token
from ..timeutil import utcnow
from .staff import log_operation


def review(db: Session, request: Request, staff: Staff, merchant: Merchant, action: str, reason: str) -> None:
    """通过、驳回、停用、恢复（docs/rules/merchant.md「后台审核」）。状态不对、该填原因没填时 400。"""
    if action not in REVIEW:
        raise HTTPException(400, "不认识的审核操作")
    name, allowed, to, needs_reason = REVIEW[action]
    if merchant.status not in allowed:
        raise HTTPException(400, f"商户现在是「{STATUS[merchant.status][0]}」，不能{name}")
    reason = reason.strip()
    if needs_reason and not reason:
        raise HTTPException(400, f"请写明{name}原因")
    if len(reason) > REASON_MAX:
        raise HTTPException(400, f"原因不能超过 {REASON_MAX} 字")
    before = merchant.status
    merchant.status = to
    merchant.reviewed_by, merchant.reviewed_at = staff.id, utcnow()
    if action == "reject":
        merchant.reject_reason = reason  # 店长在商户端看得到，照着改资料
    elif action == "approve":
        merchant.reject_reason = ""
    detail = f"{STATUS[before][0]} → {STATUS[to][0]}" + (f"：{reason}" if reason else "")
    log_operation(db, request, staff, f"merchant_{action}", f"{merchant.name}（{merchant.credit_code}）", detail)


def current_merchant_user(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> MerchantUser:
    """商户端接口用：商户令牌。账号停用、商户停用（docs/rules/merchant.md「商户状态」）都要重新登录。"""
    scheme, _, token = authorization.partition(" ")
    user_id = read_merchant_token(token) if scheme.lower() == "bearer" and token else None
    user = db.get(MerchantUser, user_id) if user_id else None
    if not user or not user.active or not STATUS[user.merchant.status][1]:
        raise HTTPException(401, "登录已失效，请重新登录")
    return user


def require_merchant(*roles: str, usable: bool = True) -> Callable[..., MerchantUser]:
    """限定商户角色；usable=True 时商户还要已通过审核（待审核、已驳回只能看审核状态、改资料）。"""

    def checker(user: MerchantUser = Depends(current_merchant_user)) -> MerchantUser:
        if user.role not in roles:
            raise HTTPException(403, f"只有{'、'.join(ROLES[r] for r in roles)}能用这个功能")
        if usable and not STATUS[user.merchant.status][2]:
            raise HTTPException(403, "商户还没通过审核，暂时不能用这个功能")
        return user

    return checker
