"""支付接口（A2-45～A2-47，D-117）：居民查支付单、模拟收银台确认支付，渠道回调。

下单不在这里：由各业务在自己的接口里建业务单和支付单（如 `POST /api/drawing/prints`），金额服务端算。
"""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.payments import PayOrder
from ..serial.payments import order_out
from ..services import payments

router = APIRouter(prefix="/api/payments", tags=["支付"])


def _mine(db: Session, no: str, me: Resident) -> PayOrder:
    order = payments.by_no(db, no)
    if order is None or order.resident_id != me.id:
        raise HTTPException(404, "没有这张支付单")
    return order


@router.get("/{no}")
def get_order(no: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """查一张自己的支付单：付好没有。过了付款期限没付的这时关闭；微信渠道主动查单同步。"""
    return order_out(payments.sync_status(db, _mine(db, no, me)))


@router.post("/{no}/wechat/native")
def wechat_native(no: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """生成微信 Native 扫码支付链接（code_url）。"""
    order = payments.expire(db, _mine(db, no, me))
    if order.status != "unpaid":
        raise HTTPException(409, "这笔已经付过了" if order.status == "paid" else "订单已关闭，请重新下单")
    if order.channel != "wechat":
        raise HTTPException(400, "这张单不是微信支付")
    wx = payments.channel_of("wechat")
    code_url = wx.create_native(order)
    qr_svg = ""
    try:
        import segno

        qr_svg = segno.make(code_url, error="m").svg_data_uri(scale=6, border=2, dark="#111114", light="#ffffff")
    except Exception:
        pass
    return {"code_url": code_url, "qr_svg": qr_svg, "order_no": order.no}


@router.post("/{no}/wechat/h5")
def wechat_h5(no: str, request: Request, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """生成微信 H5 支付跳转链接（h5_url，供手机浏览器拉起微信客户端）。"""
    order = payments.expire(db, _mine(db, no, me))
    if order.status != "unpaid":
        raise HTTPException(409, "这笔已经付过了" if order.status == "paid" else "订单已关闭，请重新下单")
    if order.channel != "wechat":
        raise HTTPException(400, "这张单不是微信支付")
    xff = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    client_ip = xff or (request.client.host if request.client else "127.0.0.1")
    wx = payments.channel_of("wechat")
    h5_url = wx.create_h5(order, client_ip)
    return {"h5_url": h5_url, "order_no": order.no}


@router.post("/{no}/mock-pay")
def mock_pay(no: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """模拟收银台的「确认支付」（只在测试环境）：中台模拟渠道回调，走和真实回调一样的验签、记账。"""
    return order_out(payments.mock_pay(db, _mine(db, no, me)))


@router.post("/notify/{channel}")
async def notify(channel: str, request: Request, db: Session = Depends(get_db)):
    """支付渠道回调：验签 → 同一笔交易只记一次 → 改支付单状态、通知业务。验签不过、金额不对返回 400。"""
    body = await request.body()
    headers = {k.lower(): v for k, v in request.headers.items()}
    try:
        payments.notify(db, channel, body, headers)
    except payments.BadNotice as e:
        db.rollback()
        raise HTTPException(400, str(e)) from e
    return {"code": "SUCCESS"}
