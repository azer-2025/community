"""商户入驻审核（B2-34）：物业后台看商户资料，通过、驳回、停用、恢复（docs/rules/merchant.md「后台审核」）。员工令牌。"""

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.merchant import Merchant, MerchantUser
from ..models.staff import Staff
from ..models.storage import StoredFile
from ..rules.merchant import CATEGORIES, REASON_MAX, REVIEW, ROLES, STATUS
from ..serial.merchant import merchant_brief, merchant_detail
from ..services import merchant as svc
from ..services import shop_live
from ..storage import client as storage
from ..storage.buckets import BUCKETS

router = APIRouter(prefix="/api/merchants", tags=["商户审核"])
managers = require("manager")


@router.get("/meta")
def meta(_: Staff = Depends(managers)):
    return {
        "status": {k: v[0] for k, v in STATUS.items()},
        "review": {k: {"name": v[0], "from": v[1], "reason": v[3]} for k, v in REVIEW.items()},
        "roles": ROLES,
        "categories": CATEGORIES,
        "reason_max": REASON_MAX,
    }


@router.get("")
def list_merchants(
    status: str = "",
    q: str = "",
    page: int = Query(1, ge=1),
    size: int = Query(30, ge=1, le=100),
    _: Staff = Depends(managers),
    db: Session = Depends(get_db),
):
    """待审核的排前面，同状态新提交的在前；counts 是各状态的商户数（不受 status 筛选影响）。"""
    query = select(Merchant)
    if q := q.strip():
        like = f"%{q}%"
        query = query.where(
            or_(Merchant.name.like(like), Merchant.credit_code.like(like), Merchant.contact_phone.like(like))
        )
    counts = dict(db.execute(select(Merchant.status, func.count()).group_by(Merchant.status)).all())
    if status:
        query = query.where(Merchant.status == status)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    pending_first = (Merchant.status != "pending").asc()
    rows = db.scalars(query.order_by(pending_first, Merchant.id.desc()).offset((page - 1) * size).limit(size)).all()
    return {
        "total": total,
        "counts": {k: counts.get(k, 0) for k in STATUS},
        "page": page,
        "size": size,
        "items": [merchant_brief(m) for m in rows],
    }


def _detail(db: Session, m: Merchant) -> dict:
    users = db.scalars(
        select(MerchantUser).where(MerchantUser.merchant_id == m.id).order_by(MerchantUser.role.desc(), MerchantUser.id)
    ).all()
    photo = db.get(StoredFile, m.license_file_id) if m.license_file_id else None
    url = storage.temp_link(BUCKETS["merchant"], photo.key) if photo else None
    return merchant_detail(m, list(users), url)


def _get(db: Session, merchant_id: int) -> Merchant:
    m = db.get(Merchant, merchant_id)
    if not m:
        raise HTTPException(404, "没有这家商户")
    return m


@router.get("/{merchant_id}")
def get_merchant(merchant_id: int, _: Staff = Depends(managers), db: Session = Depends(get_db)):
    """资料、营业执照照片（临时链接）、门店、店长与店员。"""
    return _detail(db, _get(db, merchant_id))


class ReviewIn(BaseModel):
    action: str = Field(description="approve 通过 / reject 驳回 / disable 停用 / enable 恢复")
    reason: str = Field("", description="驳回、停用必填")


@router.post("/{merchant_id}/review")
def review_merchant(
    merchant_id: int,
    body: ReviewIn,
    request: Request,
    staff: Staff = Depends(managers),
    db: Session = Depends(get_db),
):
    m = _get(db, merchant_id)
    svc.review(db, request, staff, m, body.action, body.reason)
    db.commit()
    for store in m.stores:
        shop_live.publish("store", store.id)
    return _detail(db, m)
