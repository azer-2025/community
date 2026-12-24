"""居民积分中心。微信支付开通后可真实购买会员和积分；开发环境仍可用模拟支付。"""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.payments import PayOrder
from ..models.resident_points import PointEntry as Entry
from ..rules.resident_points import PLANS, PRICES, TOP_UP
from ..serial.payments import order_out
from ..services import household, payments
from ..services import resident_points as svc
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/resident/points", tags=["居民积分"])


def packages():
    out = [
        {
            "sku": f"top-{fen}",
            "title": f"充值 {fen} 积分",
            "fen": fen,
            "points": fen,
            "gift": gift,
            "months": 0,
            "seats": 1,
        }
        for fen, gift in TOP_UP.items()
    ]
    for code, (title, monthly, yearly, points, seats) in PLANS.items():
        for months, fen in [(1, monthly), (12, yearly)]:
            out.append(
                {
                    "sku": f"{code}-{months}",
                    "title": title + "会员" + ("月卡" if months == 1 else "年卡"),
                    "fen": fen,
                    "points": points,
                    "months": months,
                    "seats": seats,
                    "gift": 0,
                }
            )
    return out


def can_mock_buy() -> bool:
    return config.DEV_MODE and config.PAYMENT_CHANNEL == "mock"


def can_buy() -> bool:
    return can_mock_buy() or payments.wechat_enabled_for("resident_points")


@router.get("")
def wallet(
    before: int | None = Query(None, gt=0), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    plan = svc.refresh(db, me.id)
    batches = svc.lots(db, me.id)
    q = select(Entry).where(Entry.resident_id == me.id, Entry.kind.notin_(["pending", "closed"]))
    if before:
        q = q.where(Entry.id < before)
    rows = list(db.scalars(q.order_by(Entry.id.desc()).limit(31)))
    members = []
    if plan and plan.data["seats"] > 1:
        members = [{"id": r.id, "name": r.name} for r in household.members(db, me) if r.id != me.id]
    result = {
        "balance": sum(b.remaining for b in batches) / 1000,
        "batches": [svc.public(b) for b in batches],
        "entries": [svc.public(e) for e in rows[:30]],
        "next": rows[29].id if len(rows) > 30 else None,
        "prices": [{"code": k, "title": n, "price": v} for k, (n, v) in PRICES.items()],
        "packages": packages(),
        "mock": can_mock_buy(),
        "payable": can_buy(),
        "members": members,
        "plan": {"title": plan.title, "expires": iso(plan.expires), "seats": plan.data["seats"]} if plan else None,
    }
    db.commit()
    return result


class Buy(BaseModel):
    sku: str
    key: str = Field(pattern=r"^[a-zA-Z0-9-]{16,64}$")


@router.post("/orders")
def order(body: Buy, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    if not can_buy():
        raise HTTPException(503, "积分购买渠道暂未开通")
    product = next((p for p in packages() if p["sku"] == body.sku), None)
    if not product:
        raise HTTPException(400, "无效档位")
    plan = svc.refresh(db, me.id)
    ref = "order:" + body.key
    row = svc.find(db, me.id, ref)
    if row:
        if row.data["sku"] != body.sku:
            raise HTTPException(409, "订单档位不一致")
        pay = db.scalar(select(PayOrder).filter_by(biz="resident_points", biz_id=row.id))
    else:
        if product["months"]:
            if plan:
                raise HTTPException(409, "会员尚未到期，请勿重复购买")
            pending = db.scalars(
                select(Entry).filter_by(resident_id=me.id, kind="pending").where(Entry.expires > utcnow())
            )
            for item in pending:
                if item.data["months"]:
                    if item.data["sku"] != body.sku:
                        raise HTTPException(409, "已有待支付会员订单，30 分钟后可更换套餐")
                    pay = db.scalar(select(PayOrder).filter_by(biz="resident_points", biz_id=item.id))
                    return {**order_out(pay), "prepay": payments.prepay(pay)}
        row = svc.grant(db, me.id, ref, product["title"], "pending", 0, data=product)
        pay = payments.create(
            db, biz="resident_points", biz_id=row.id, subject=row.title, amount_fen=product["fen"], resident_id=me.id
        )
        row.expires = pay.expires_at
    if pay.status != "unpaid" or pay.expires_at <= utcnow():
        raise HTTPException(409, "订单已处理或过期")
    out = {**order_out(pay), "prepay": payments.prepay(pay)}
    db.commit()
    return out


@payments.on_paid("resident_points")
def paid(db: Session, pay: PayOrder):
    svc.lock(db, pay.resident_id)
    row = db.get(Entry, pay.biz_id)
    if not row or row.resident_id != pay.resident_id or row.data["fen"] != pay.amount_fen:
        raise HTTPException(409, "积分订单待核对")
    if row.kind != "pending":
        return
    row.created = utcnow()
    if row.data["months"]:
        row.kind = "plan"
        row.expires = svc.month_after(row.created, row.data["months"])
    else:
        row.kind = "topup"
        row.remaining = row.amount = row.data["points"] * 1000
        row.expires = None
        if row.data["gift"]:
            svc.grant(
                db,
                row.resident_id,
                f"gift:{row.id}",
                "充值赠送",
                "gift",
                row.data["gift"],
                row.created + timedelta(days=90),
            )
    db.flush()


class Share(BaseModel):
    member: int
    points: int = Field(gt=0, le=6000)
    key: str = Field(pattern=r"^[a-zA-Z0-9-]{16,64}$")


@router.post("/share")
def share(body: Share, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    if body.member == me.id or body.member not in {r.id for r in household.members(db, me)}:
        raise HTTPException(403, "只能分配给已绑定的同户成员")
    for uid in sorted([me.id, body.member]):
        svc.lock(db, uid)
    plan = svc.refresh(db, me.id)
    if not plan or plan.data["seats"] <= 1:
        raise HTTPException(403, "需要家庭或尊享会员")
    if svc.find(db, me.id, "share:" + body.key):
        raise HTTPException(409, "本次已分配")
    batch = next((b for b in svc.lots(db, me.id) if b.kind == "member"), None)
    if not batch or batch.remaining < body.points * 1000:
        raise HTTPException(400, "本期会员额度不足")
    used = set(batch.data.get("shared", []))
    used.add(body.member)
    if len(used) >= plan.data["seats"]:
        raise HTTPException(400, "已达到本期共享人数上限")
    batch.data = {"shared": sorted(used)}
    batch.remaining -= body.points * 1000
    sent = svc.grant(db, me.id, "share:" + body.key, "分配家庭额度", "share", 0, data={"member": body.member})
    sent.amount = -body.points * 1000
    svc.grant(db, body.member, f"family:{sent.id}", "家庭共享额度", "family", body.points, batch.expires)
    db.commit()
    return {"ok": True}
