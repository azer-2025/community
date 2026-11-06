"""商户（B，docs/merchant.md）：后台审核入驻（B2-34）。商户端登录依赖 current_merchant_user 等在 B2-33 加。"""

from fastapi import HTTPException, Request
from sqlalchemy.orm import Session

from ..models.merchant import Merchant
from ..models.staff import Staff
from ..rules.merchant import REASON_MAX, REVIEW, STATUS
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
