"""周边好店的钱（D-235，docs/rules/shop.md「线上支付」「对账」「结算」）：商户端「钱袋子」用的接口。

- 钱袋子：这段时间线上收了、退了、待结、已结多少，有没有没对上的日子；
- 收银设置：门店开/关线上支付、设佣金、设结算周期（只给店长）；
- 对账：按门店按天看平台账和渠道流水，标差异、点「已核对」；
- 结算：按周期生成结算单、商户确认、看作废的。运营端打款在 merchant_admin 里走内部接口。

店员只能看自己门店的钱袋子、对账、结算；设置只有店长能改。
"""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.merchant import MerchantStore, MerchantUser
from ..models.shop import ShopOrder, ShopRecon, ShopSettlement
from ..rules.shop import (
    COMMISSION_BP_DEFAULT,
    COMMISSION_BP_MAX,
    PAY_MODES,
    RECON_STATUS,
    SETTLE_CYCLES,
    SETTLEMENT_STATUS,
)
from ..services import merchant_log as log
from ..services import shop_money as money
from ..services.merchant import require_merchant
from ..timeutil import cn_today, iso

router = APIRouter(prefix="/api/merchant/shop/money", tags=["周边好店 · 钱"])

anyone = require_merchant("owner", "clerk")
owner = require_merchant("owner")

SUMMARY_DAYS = 30  # 钱袋子默认看最近多少天
RECON_DAYS = 30  # 对账列表默认看最近多少天


def _store(user: MerchantUser, store_id: int) -> MerchantStore:
    """这个账号能看/能改的门店：店员只有自己那家，店长全部门店。"""
    store = next((s for s in user.merchant.stores if s.id == store_id), None)
    if not store or (user.store_id and user.store_id != store.id):
        raise HTTPException(404, "没有这家门店")
    return store


def _store_ids(user: MerchantUser) -> list[int]:
    return [user.store_id] if user.store_id else [s.id for s in user.merchant.stores]


def _stores(user: MerchantUser) -> list[MerchantStore]:
    return [user.store] if user.store_id else list(user.merchant.stores)


# ---------- 钱袋子 ----------


def _store_brief(s: MerchantStore) -> dict:
    return {
        "id": s.id,
        "name": s.name,
        "pay_mode": s.pay_mode,
        "pay_mode_name": PAY_MODES[s.pay_mode],
        "commission_bp": money.commission_bp(s),
        "commission_bp_set": s.commission_bp is not None,
        "settle_cycle": s.settle_cycle,
        "settle_cycle_name": SETTLE_CYCLES[s.settle_cycle],
    }


@router.get("")
def wallet(
    days: int = Query(SUMMARY_DAYS, ge=1, le=180),
    store_id: int | None = None,
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    """钱袋子首页：线上收款汇总、每家门店的收银设置、待确认的结算单。"""
    stores = [_store(user, store_id)] if store_id else _stores(user)
    ids = [s.id for s in stores]
    end = cn_today()
    start = end - timedelta(days=days - 1)
    summary = money.money_summary(db, ids, start, end)
    pending = list(
        db.scalars(
            select(ShopSettlement)
            .where(ShopSettlement.store_id.in_(ids), ShopSettlement.status == "calc")
            .order_by(ShopSettlement.id.desc())
        )
    )
    return {
        "from": start.isoformat(),
        "to": end.isoformat(),
        **summary,
        "stores": [_store_brief(s) for s in stores],
        "pending_settlements": [_settlement_out(s) for s in pending],
        "commission_default_bp": COMMISSION_BP_DEFAULT,
        "commission_max_bp": COMMISSION_BP_MAX,
        "online": any(s.pay_mode == "online" for s in stores),
    }


class PaySettingIn(BaseModel):
    pay_mode: str | None = None
    commission_bp: int | None = None
    settle_cycle: str | None = None
    # commission_bp 想改回默认值：前端传 clear_commission=true
    clear_commission: bool = False


@router.put("/stores/{store_id}")
def put_setting(
    store_id: int,
    body: PaySettingIn,
    user: MerchantUser = Depends(owner),
    db: Session = Depends(get_db),
):
    """改一家门店的收银方式、佣金、结算周期（只给店长）。改了就记一条操作日志。"""
    store = _store(user, store_id)
    changed = []
    if body.pay_mode is not None and body.pay_mode != store.pay_mode:
        money.set_pay_mode(store, body.pay_mode)
        changed.append(f"收银方式改成「{PAY_MODES[body.pay_mode]}」")
        log.add(db, user, "pay_mode", store.name, PAY_MODES[body.pay_mode], store.id)
    if body.clear_commission or body.commission_bp is not None:
        bp = None if body.clear_commission else body.commission_bp
        money.set_commission(store, bp)
        text = "用默认值" if bp is None else f"{bp / 100:g}%"
        changed.append(f"佣金设成 {text}")
        log.add(db, user, "commission_edit", store.name, text, store.id)
    if body.settle_cycle is not None and body.settle_cycle != store.settle_cycle:
        money.set_settle_cycle(store, body.settle_cycle)
        changed.append(f"结算周期改成「{SETTLE_CYCLES[body.settle_cycle]}」")
        log.add(db, user, "settle_cycle", store.name, SETTLE_CYCLES[body.settle_cycle], store.id)
    db.commit()
    return {"store": _store_brief(store), "changed": changed}


# ---------- 对账 ----------


def _recon_out(r: ShopRecon) -> dict:
    return {
        "id": r.id,
        "day": r.day.isoformat(),
        "orders": r.orders,
        "orders_fen": r.orders_fen,
        "channel_fen": r.channel_fen,
        "refund_fen": r.refund_fen,
        "gap_fen": r.orders_fen - r.channel_fen,
        "status": r.status,
        "status_name": RECON_STATUS[r.status],
        "note": r.note,
        "checked_at": iso(r.checked_at),
        "check_note": r.check_note,
    }


@router.get("/recon")
def recon_list(
    store_id: int,
    days: int = Query(RECON_DAYS, ge=1, le=180),
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    """一家门店最近几天的对账单，新的在前；线上收过款的日子就地算一遍。"""
    store = _store(user, store_id)
    end = cn_today()
    rows = money.recon_range(db, store, end - timedelta(days=days - 1), end)
    return {"store": store.name, "items": [_recon_out(r) for r in rows]}


class CheckIn(BaseModel):
    note: str = Field(default="", max_length=200)


@router.post("/recon/{recon_id}/check")
def recon_check(recon_id: int, body: CheckIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """商户点「已核对」：有差异的必须写一句怎么处理的。"""
    row = db.get(ShopRecon, recon_id)
    if not row or row.store_id not in _store_ids(user):
        raise HTTPException(404, "没有这张对账单")
    money.mark_checked(db, row, body.note)
    return _recon_out(row)


# ---------- 结算 ----------


def _settlement_out(s: ShopSettlement) -> dict:
    return {
        "id": s.id,
        "no": s.no,
        "store_id": s.store_id,
        "store": s.store.name,
        "period": s.period,
        "start_day": s.start_day.isoformat(),
        "end_day": s.end_day.isoformat(),
        "orders": s.orders,
        "gross_fen": s.gross_fen,
        "refund_fen": s.refund_fen,
        "commission_fen": s.commission_fen,
        "net_fen": s.net_fen,
        "status": s.status,
        "status_name": SETTLEMENT_STATUS[s.status],
        "note": s.note,
        "pay_ref": s.pay_ref,
        "created_at": iso(s.created_at),
        "confirmed_at": iso(s.confirmed_at),
        "paid_at": iso(s.paid_at),
    }


@router.get("/settlements")
def settlement_list(
    store_id: int | None = None,
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    """结算单列表，新的在前；店长看全部门店，店员只看自己门店的。"""
    stores = [_store(user, store_id)] if store_id else _stores(user)
    ids = [s.id for s in stores]
    rows = list(
        db.scalars(select(ShopSettlement).where(ShopSettlement.store_id.in_(ids)).order_by(ShopSettlement.id.desc()))
    )
    return {"items": [_settlement_out(s) for s in rows]}


@router.post("/settlements/refresh")
def settlement_refresh(store_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """按门店周期重新算一遍结算单（店长点「算一算」）：没确认的重算，已确认的不动。"""
    store = _store(user, store_id)
    if store.pay_mode != "online":
        raise HTTPException(400, "这家门店还没开线上支付，没有要结的钱")
    made = money.run_settlements(db, [store])
    return {"items": [_settlement_out(s) for s in made]}


@router.get("/settlements/{settlement_id}")
def settlement_detail(settlement_id: int, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """一张结算单的明细：算进来的是哪几单（线上付过的、完成了的）。"""
    s = db.get(ShopSettlement, settlement_id)
    if not s or s.store_id not in _store_ids(user):
        raise HTTPException(404, "没有这张结算单")
    orders = list(db.scalars(select(ShopOrder).where(ShopOrder.settlement_id == s.id).order_by(ShopOrder.id)))
    return {
        **_settlement_out(s),
        "items": [
            {
                "id": o.id,
                "no": f"{o.day_no} 号",
                "day": o.day.isoformat(),
                "pay_fen": o.pay_fen,
                "paid_fen": o.paid_fen,
                "refunded_fen": o.refunded_fen,
                "done_at": iso(o.done_at),
            }
            for o in orders
        ],
    }


class ConfirmIn(BaseModel):
    note: str = Field(default="", max_length=200)


@router.post("/settlements/{settlement_id}/confirm")
def settlement_confirm(
    settlement_id: int, body: ConfirmIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)
):
    """商户确认结算金额（有异议在备注里写，运营端打款前看）。"""
    s = db.get(ShopSettlement, settlement_id)
    if not s or s.store_id not in _store_ids(user):
        raise HTTPException(404, "没有这张结算单")
    money.confirm(db, s, body.note)
    log.add(db, user, "settle_confirm", s.no, f"¥{s.net_fen / 100:g}", s.store_id)
    db.commit()
    return _settlement_out(s)
