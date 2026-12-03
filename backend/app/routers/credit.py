"""商户端积分（D-248，P1-e）：余额、批次（到期日）、最近流水。

只读接口：扣分在业务动作里做（`services/credit.py` 的 `charge`），这里给商户看账。
"""

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.credit import CreditBatch, CreditLedger
from ..models.merchant import MerchantUser
from ..services import credit as service
from ..services.merchant import require_merchant
from ..timeutil import iso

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
