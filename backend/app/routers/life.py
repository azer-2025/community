"""生活助手 · 居民端：服务目录、比价、预约时段、会员权益与券、下单付款、我的订单（D-115、D-212、D-216）。居民令牌。

服务、单价、派单履约、取消规则、会员与券都在运营端（operator/），这里校验居民身份后带着居民编号、称呼、房屋转调运营端开放接口；
运营端按居民编号给这位居民开居民账户（D-212），只给看、只给动他自己的单和券。付款、退款走中台的支付（D-216）。

另有内部接口 `internal`（/api/internal/life/*）给生活服务 MCP（mcp/hys_life，B3-42）用：查服务、比价、生成预约草稿。
"""

from datetime import date, datetime
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import OPERATOR_COMMUNITY
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.life import LifeOrder
from ..serial.payments import order_out
from ..services import life, payments
from ..services.operator import OperatorClient, get_operator
from ..timeutil import CN

router = APIRouter(prefix="/api/life", tags=["生活助手"])


@router.get("/services")
def services(sort: str = "", me: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    """本社区能下单的服务：available=false 的是还没有服务商入驻覆盖、暂时下不了单的；offer 是这位居民能享受的优惠。
    sort：空 = 推荐（评分高的在前）/ rating / price_asc / price_desc（B5-40）。"""
    return op.call("GET", "/catalog", params={"community": OPERATOR_COMMUNITY, "resident_id": me.id, "sort": sort})


@router.get("/compare")
def compare(category: str, me: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    """比价页（B3-38）：同一品类的服务价目（平台统一价、每小时折算价、我的优惠）+ 能接单的服务商口碑（按评分排）。"""
    return op.call(
        "GET", "/compare", params={"community": OPERATOR_COMMUNITY, "category": category, "resident_id": me.id}
    )


@router.get("/slots")
def slots(
    service: str,
    day: date | None = None,
    _: Resident = Depends(current_resident),
    op: OperatorClient = Depends(get_operator),
):
    """预约时段（B3-39）：带 day 给那天每个整点还剩几个位；不带给 7 天里每天还有几个能约的钟点。"""
    params = {"community": OPERATOR_COMMUNITY, "service": service}
    if day:
        params["day"] = day.isoformat()
    return op.call("GET", "/slots", params=params)


@router.get("/benefits")
def benefits(
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
    op: OperatorClient = Depends(get_operator),
):
    """打开生活助手时调：运营端第一次见到这位居民就开居民账户，记一次打开；返回他的会员权益和推给他的券。"""
    return op.call("POST", "/residents", json=life.resident_info(db, me))


@router.post("/coupons/{cid}/claim")
def claim_coupon(cid: int, me: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    """领券；金卡体验卡领了直接开通。返回领完之后的会员权益和券。"""
    return op.call("POST", f"/coupons/{cid}/claim", json={"resident_id": me.id})


class OrderIn(BaseModel):
    service: str = Field(min_length=1, max_length=40)
    appointment_at: datetime  # 带时区的约定上门时间，整点；可约的范围、时段满没满由运营端的规则判断


def _pay_out(pay) -> dict:
    return {**order_out(pay), "prepay": payments.prepay(pay)}


@router.post("/orders", status_code=201)
def create_order(
    body: OrderIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
    op: OperatorClient = Depends(get_operator),
):
    """下单（B3-40）：运营端占住时段、出一张待付款的单，中台建支付单；居民付好了运营端才派单。返回订单和付款参数。"""
    lo, data, pay = life.create_order(db, op, me, body.service, body.appointment_at)
    return {"order": life.out(db, lo, data), "pay": _pay_out(pay)}


@router.get("/orders/{no}/pay")
def order_pay(no: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """待付款的单重新打开收银台。过了付款期限的支付单已关闭，提示重新下单。"""
    lo = life.mine(db, me, no)
    pay = payments.expire(db, payments.by_no(db, lo.pay_no))
    if pay.status != "unpaid":
        raise HTTPException(409, "这单已经付过了" if pay.status in ("paid", "refunded") else "付款已过期，请重新下单")
    return _pay_out(pay)


@router.get("/orders")
def my_orders(
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
    op: OperatorClient = Depends(get_operator),
):
    data = op.call("GET", "/orders", params={"resident_id": me.id})
    mine = {lo.no: lo for lo in db.scalars(select(LifeOrder).where(LifeOrder.resident_id == me.id))}
    items = []
    for o in data["items"]:
        lo = mine.get(o["no"])
        # 没结束的顺手同步（状态变了发站内信、该退的款退掉）；以前没走中台付款的老单原样给
        items.append(life.apply(db, op, lo, o) if lo and not lo.done else life.out(db, lo, o) if lo else o)
    return {"items": items}


@router.get("/orders/{no}")
def my_order(
    no: str,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
    op: OperatorClient = Depends(get_operator),
):
    lo = db.scalar(select(LifeOrder).where(LifeOrder.no == no, LifeOrder.resident_id == me.id))
    data = op.call("GET", f"/orders/{no}", params={"resident_id": me.id})
    return life.apply(db, op, lo, data) if lo else data


class ActIn(BaseModel):
    reason: str = Field("", max_length=200)  # 取消原因、验收不通过原因、评价内容、投诉内容
    passed: bool = True  # 验收：通过 / 不通过
    stars: int = 0  # 评价：1～5 星


@router.post("/orders/{no}/{act}")
def order_act(
    no: str,
    act: str,
    body: ActIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
    op: OperatorClient = Depends(get_operator),
):
    """act：cancel 取消 / urge 催单 / check 验收 / rate 评价 / complain 投诉；哪些状态能做、取消退多少由运营端判断。
    取消后运营端给出应退金额，这里当场原路退款（B4-33）。"""
    data = op.call("POST", f"/orders/{no}/{act}", json={"resident_id": me.id, **body.model_dump()})
    lo = db.scalar(select(LifeOrder).where(LifeOrder.no == no, LifeOrder.resident_id == me.id))
    return life.apply(db, op, lo, data) if lo else data


# ---------------- 内部接口：生活服务 MCP（B3-42，docs/mcp-tools/life.md） ----------------

internal = APIRouter(prefix="/life")


def _resident(db: Session, resident_id: int) -> Resident:
    me = db.get(Resident, resident_id)
    if not me or not me.activated:
        raise HTTPException(403, "这位居民还没有激活，绑定房屋后才能约生活服务")
    return me


@internal.get("/services")
def internal_services(
    resident_id: int,
    category: str = "",
    sort: str = "",
    db: Session = Depends(get_db),
    op: OperatorClient = Depends(get_operator),
):
    me = _resident(db, resident_id)
    data = op.call("GET", "/catalog", params={"community": OPERATOR_COMMUNITY, "resident_id": me.id, "sort": sort})
    if category and category not in data["categories"]:
        raise HTTPException(400, f"没有「{category}」这类服务，能选的有：{'、'.join(data['categories'])}")
    items = [i for i in data["items"] if not category or i["category"] == category]
    return {"categories": data["categories"], "items": items}


@internal.get("/compare")
def internal_compare(
    resident_id: int, category: str, db: Session = Depends(get_db), op: OperatorClient = Depends(get_operator)
):
    me = _resident(db, resident_id)
    return op.call(
        "GET", "/compare", params={"community": OPERATOR_COMMUNITY, "category": category, "resident_id": me.id}
    )


class DraftIn(BaseModel):
    resident_id: int
    service: str = Field(min_length=1, max_length=40)
    appointment_at: datetime


@internal.post("/drafts")
def internal_draft(body: DraftIn, db: Session = Depends(get_db), op: OperatorClient = Depends(get_operator)):
    """预约草稿：核对服务能下单、这个钟点还有位、算出这位居民的实付，给一个居民端预约页的地址；
    不下单、不扣钱，居民在页面上确认付款（付款不在对话里做）。
    错误码给 MCP 区分：400 参数不对、404 服务没开通、409 这个钟点约不了。"""
    me = _resident(db, body.resident_id)
    if body.appointment_at.tzinfo is None:
        raise HTTPException(400, "上门时间要带时区，如 2026-11-12T10:00:00+08:00")
    catalog = op.call("GET", "/catalog", params={"community": OPERATOR_COMMUNITY, "resident_id": me.id})
    item = next((i for i in catalog["items"] if i["service"] == body.service), None)
    if not item:
        raise HTTPException(404, f"没有「{body.service}」这项服务")
    if not item["available"]:
        raise HTTPException(404, f"「{body.service}」还没有服务商入驻，暂时约不了")
    local = body.appointment_at.astimezone(CN)
    day = op.call(
        "GET",
        "/slots",
        params={"community": OPERATOR_COMMUNITY, "service": body.service, "day": local.date().isoformat()},
    )
    slot = next((s for s in day["slots"] if s["hour"] == local.hour and local.minute == 0), None)
    if not slot:
        raise HTTPException(409, "上门时间按整点约，早 8 点到晚 8 点")
    if not slot["ok"]:
        why = slot["reason"] or "这个钟点约满了"
        raise HTTPException(409, f"{local:%m月%d日 %H:%M} 约不了：{why}")
    pay = item["offer"]["pay"] if item["offer"] else item["price"]
    when = local.isoformat(timespec="minutes")
    return {
        "service": item["service"],
        "category": item["category"],
        "appointment_at": when,
        "address": me.house.label,
        "price": item["price"],
        "pay": pay,
        "offer": item["offer"]["note"] if item["offer"] else None,
        "left": slot["left"],
        "link": "/r/s/life/book?" + urlencode({"service": item["service"], "at": when}),
        "note": "这是预约草稿，还没下单；请居民打开链接确认时间、付款，付好了平台才派单",
    }
