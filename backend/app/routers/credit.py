"""商户端积分（D-248，P1-e）：余额、批次（到期日）、最近流水。

只读接口：扣分在业务动作里做（`services/credit.py` 的 `charge`），这里给商户看账。
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.credit import CreditBatch, CreditLedger, MerchantCreditAccount
from ..models.merchant import Merchant, MerchantUser
from ..services import credit as service
from ..services.merchant import require_merchant
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/merchant/credits", tags=["积分"])
owner = require_merchant("owner")


@router.get("")
def summary(user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """余额、每批积分的剩余和到期时间、最近 50 条流水。"""
    merchant_id = user.merchant_id
    batches = db.scalars(
        select(CreditBatch)
        .where(CreditBatch.merchant_id == merchant_id, CreditBatch.remaining > 0)
        .order_by(CreditBatch.expires_at.is_(None), CreditBatch.expires_at, CreditBatch.id)
    ).all()
    ledger = db.scalars(
        select(CreditLedger).where(CreditLedger.merchant_id == merchant_id).order_by(CreditLedger.id.desc()).limit(50)
    ).all()
    return {
        "balance": service.balance(db, merchant_id),
        "batches": [
            {
                "id": b.id,
                "kind": b.kind,
                "amount": b.amount,
                "remaining": b.remaining,
                "expires_at": iso(b.expires_at) if b.expires_at else None,
            }
            for b in batches
        ],
        "ledger": [
            {
                "id": row.id,
                "kind": row.kind,
                "action": row.action,
                "delta": row.delta,
                "status": row.status,
                "at": iso(row.at),
                "note": row.note,
            }
            for row in ledger
        ],
    }


@router.get("/prices")
def prices(user: MerchantUser = Depends(owner)):
    """各动作要多少分，商户端展示「做一次花多少」用。"""
    from ..rules.credit import PRICES

    return [{"action": action, "points": points} for action, points in PRICES.items()]


# ---- 给运营端用的内部接口（只认服务令牌，A2-07/D-110）----

internal = APIRouter(prefix="/credit", tags=["积分"])


class GrantIn(BaseModel):
    merchant_id: int
    amount: int = Field(gt=0, le=100000)
    days: int | None = Field(None, gt=0, le=3650, description="多少天后过期；不填 = 不过期")
    note: str = Field("", max_length=100)


class OpenIn(BaseModel):
    merchant_id: int


@internal.post("/open")
def open_account(body: OpenIn, db: Session = Depends(get_db)):
    """给商户开通积分账户（此后他的 AI 调用才会计费）。重复调用不报错。"""
    account = db.scalar(select(MerchantCreditAccount).where(MerchantCreditAccount.merchant_id == body.merchant_id))
    if account is None:
        db.add(MerchantCreditAccount(merchant_id=body.merchant_id, granted_at=utcnow(), updated_at=utcnow()))
        db.commit()
        return {"opened": True, "merchant_id": body.merchant_id}
    return {"opened": False, "merchant_id": body.merchant_id}


@internal.post("/grant")
def grant_points(body: GrantIn, db: Session = Depends(get_db)):
    """运营送分（投诉补偿、活动赠送）。这批默认 12 个月有效，可以指定天数或不限期。"""
    batch = service.grant(
        db,
        body.merchant_id,
        kind="grant_promo",
        amount=body.amount,
        period=None,
        days=body.days if body.days is not None else 365,
    )
    return {"batch_id": batch.id, "amount": batch.amount, "balance": service.balance(db, body.merchant_id)}


@internal.get("/merchants")
def merchants(q: str = "", db: Session = Depends(get_db)):
    """商户列表 + 余额，给运营端选人用。只返回开通了积分账户的。"""
    rows = db.execute(
        select(Merchant.id, Merchant.name, MerchantCreditAccount.month_grant)
        .join(MerchantCreditAccount, MerchantCreditAccount.merchant_id == Merchant.id)
        .where(Merchant.name.like(f"%{q}%") if q else True)
        .order_by(Merchant.id)
        .limit(200)
    ).all()
    return [{"merchant_id": r[0], "name": r[1], "balance": service.balance(db, r[0])} for r in rows]
