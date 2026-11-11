"""生活助手 · 居民端：服务目录、会员权益与券、下单、我的订单（D-115、D-212）。居民令牌。

服务、单价、派单履约、会员与券都在运营端（operator/），这里校验居民身份后带着居民编号、称呼、房屋转调运营端开放接口；
运营端按居民编号给这位居民开居民账户（D-212），只给看、只给动他自己的单和券。
"""

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import OPERATOR_COMMUNITY
from ..db import get_db
from ..deps import current_resident
from ..models.elders import Elder
from ..models.houses import Resident
from ..services.operator import OperatorClient, get_operator
from ..timeutil import cn_today

router = APIRouter(prefix="/api/life", tags=["生活助手"])


def _mask(phone: str) -> str:
    return f"{phone[:3]}****{phone[-4:]}" if len(phone) >= 7 else ""


def resident_info(db: Session, me: Resident) -> dict:
    """带给运营端的居民身份（D-212）：居民编号、称呼、打码的手机号、房屋；登记了老人档案的带出生年份（银发关怀看年龄）。
    完整手机号不出中台。"""
    elder = db.scalar(select(Elder).where(Elder.resident_id == me.id))
    return {
        "community": OPERATOR_COMMUNITY,
        "resident_id": me.id,
        "resident": me.name,
        "phone": _mask(me.phone),
        "address": me.house.label,
        "birth_year": cn_today().year - elder.age if elder else None,
    }


@router.get("/services")
def services(me: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    """本社区能下单的服务：available=false 的是还没有服务商入驻覆盖、暂时下不了单的；offer 是这位居民能享受的优惠。"""
    return op.call("GET", "/catalog", params={"community": OPERATOR_COMMUNITY, "resident_id": me.id})


@router.get("/benefits")
def benefits(
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
    op: OperatorClient = Depends(get_operator),
):
    """打开生活助手时调：运营端第一次见到这位居民就开居民账户，记一次打开；返回他的会员权益和推给他的券。"""
    return op.call("POST", "/residents", json=resident_info(db, me))


@router.post("/coupons/{cid}/claim")
def claim_coupon(cid: int, me: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    """领券；金卡体验卡领了直接开通。返回领完之后的会员权益和券。"""
    return op.call("POST", f"/coupons/{cid}/claim", json={"resident_id": me.id})


class OrderIn(BaseModel):
    service: str = Field(min_length=1, max_length=40)
    appointment_at: datetime  # 带时区的约定上门时间；可约的范围由运营端的规则判断


@router.post("/orders", status_code=201)
def create_order(
    body: OrderIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
    op: OperatorClient = Depends(get_operator),
):
    return op.call(
        "POST",
        "/orders",
        json={**resident_info(db, me), "service": body.service, "appointment_at": body.appointment_at.isoformat()},
    )


@router.get("/orders")
def my_orders(me: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    return op.call("GET", "/orders", params={"resident_id": me.id})


@router.get("/orders/{no}")
def my_order(no: str, me: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    return op.call("GET", f"/orders/{no}", params={"resident_id": me.id})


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
    op: OperatorClient = Depends(get_operator),
):
    """act：cancel 取消 / urge 催单 / check 验收 / rate 评价 / complain 投诉；哪些状态能做由运营端判断。"""
    return op.call("POST", f"/orders/{no}/{act}", json={"resident_id": me.id, **body.model_dump()})
