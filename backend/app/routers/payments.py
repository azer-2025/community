"""支付接口（A2-45～A2-47，D-117）：居民查支付单、模拟收银台确认支付，渠道回调。

下单不在这里：由各业务在自己的接口里建业务单和支付单（如 `POST /api/drawing/prints`），金额服务端算。
"""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.payments import PayOrder
from ..models.shop import ShopOrder
from ..serial.payments import order_out
from ..services import payments, shop_live

router = APIRouter(prefix="/api/payments", tags=["支付"])


class WechatCheckout(BaseModel):
    mode: Literal["h5", "jsapi"]
    code: str | None = Field(default=None, min_length=1, max_length=128)
    state: str | None = Field(default=None, min_length=1, max_length=128)

    @model_validator(mode="after")
    def validate_oauth(self):
        if self.code is None and self.state is None:
            return self
        if self.mode != "jsapi" or self.code is None or self.state is None:
            raise ValueError("微信授权需要同时提供 code 和 state")
        return self


def _mine(db: Session, no: str, me: Resident) -> PayOrder:
    order = payments.by_no(db, no)
    if order is None or order.resident_id != me.id:
        raise HTTPException(404, "没有这张支付单")
    return order


def _publish_shop_order(db: Session, pay: PayOrder) -> None:
    """周边好店的支付单付好后通知打开着的商户端 / 居民端。"""
    if pay.biz != "shop":
        return
    order = db.get(ShopOrder, pay.biz_id)
    if order:
        shop_live.publish("order", order.store_id)


@router.post("/notify/{channel}")
async def notify(channel: str, request: Request, db: Session = Depends(get_db)):
    """支付渠道回调：验签 → 同一笔交易只记一次 → 改支付单状态、通知业务。验签不过、金额不对返回 400。"""
    body = await request.body()
    try:
        pay = payments.notify(db, channel, body, request.headers)
    except payments.BadNotice as e:
        db.rollback()
        raise HTTPException(400, str(e)) from e
    _publish_shop_order(db, pay)
    return {"code": "SUCCESS"}


@router.get("/{no}")
def get_order(no: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """查一张自己的支付单：付好没有。过了付款期限没付的这时关闭。"""
    return order_out(payments.expire(db, _mine(db, no, me)))


@router.post("/{no}/mock-pay")
def mock_pay(no: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """模拟收银台的「确认支付」（只在测试环境）：中台模拟渠道回调，走和真实回调一样的验签、记账。"""
    pay = payments.mock_pay(db, _mine(db, no, me))
    _publish_shop_order(db, pay)
    return order_out(pay)


@router.post("/{no}/wechat")
def wechat_checkout(
    no: str,
    body: WechatCheckout,
    request: Request,
    response: Response,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    return payments.wechat_checkout(
        db,
        _mine(db, no, me),
        mode=body.mode,
        code=body.code,
        state=body.state,
        client_ip=(
            request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            or request.headers.get("x-real-ip", "").strip()
            or (request.client.host if request.client else "")
        ),
    )


@router.post("/{no}/app-prepay")
def app_prepay(no: str, response: Response, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "private, no-store"
    return payments.app_prepay(db, _mine(db, no, me))


@router.post("/{no}/refresh")
def refresh(no: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    try:
        return order_out(payments.refresh_wechat_payment(db, _mine(db, no, me)))
    except payments.BadNotice as exc:
        db.rollback()
        raise HTTPException(502, "渠道账单待核对") from exc
