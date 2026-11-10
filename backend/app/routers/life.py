"""生活助手 · 居民端：服务目录、下单、我的订单（D-115）。居民令牌。

服务、单价、派单履约都在运营端（operator/），这里校验居民身份后带着居民编号、称呼、房屋转调运营端开放接口；
运营端按居民编号只给看、只给动他自己的单。
"""

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..config import OPERATOR_COMMUNITY
from ..deps import current_resident
from ..models.houses import Resident
from ..services.operator import OperatorClient, get_operator

router = APIRouter(prefix="/api/life", tags=["生活助手"])


@router.get("/services")
def services(_: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    """本社区能下单的服务：available=false 的是还没有服务商入驻覆盖、暂时下不了单的。"""
    return op.call("GET", "/catalog", params={"community": OPERATOR_COMMUNITY})


class OrderIn(BaseModel):
    service: str = Field(min_length=1, max_length=40)
    appointment_at: datetime  # 带时区的约定上门时间；可约的范围由运营端的规则判断


@router.post("/orders", status_code=201)
def create_order(body: OrderIn, me: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    return op.call(
        "POST",
        "/orders",
        json={
            "community": OPERATOR_COMMUNITY,
            "service": body.service,
            "resident_id": me.id,
            "resident": me.name,
            "address": me.house.label,
            "appointment_at": body.appointment_at.isoformat(),
        },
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
