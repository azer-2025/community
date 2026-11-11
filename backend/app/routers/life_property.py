"""生活助手 · 物业后台（B4-36、B5-41、B4-35，D-216）：物业看本社区的生活服务订单、处理客服转给物业的投诉、看分润记录。员工令牌。

订单、投诉工单、分润都在运营端（D-115），这里按员工角色放行后转调运营端开放接口 /api/open/property/*，只看本社区
（OPERATOR_COMMUNITY）的。物业写的处理结果带上员工姓名回到运营端，客服回访满意才办结。
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..config import OPERATOR_COMMUNITY
from ..deps import require
from ..models.staff import Staff
from ..services.operator import OperatorClient, get_operator

router = APIRouter(prefix="/api/life/property", tags=["生活助手 · 物业"])
staff_ok = require("manager", "cs")


@router.get("/orders")
def orders(
    status: str = "",
    app_only: bool = False,
    _: Staff = Depends(staff_ok),
    op: OperatorClient = Depends(get_operator),
):
    params = {"community": OPERATOR_COMMUNITY, "status": status, "app_only": app_only}
    return op.call("GET", "/property/orders", params=params)


@router.get("/orders/{no}")
def order(no: str, _: Staff = Depends(staff_ok), op: OperatorClient = Depends(get_operator)):
    return op.call("GET", f"/property/orders/{no}", params={"community": OPERATOR_COMMUNITY})


@router.get("/tickets")
def tickets(_: Staff = Depends(staff_ok), op: OperatorClient = Depends(get_operator)):
    return op.call("GET", "/property/tickets", params={"community": OPERATOR_COMMUNITY})


class ReplyIn(BaseModel):
    result: str = Field(min_length=1, max_length=500)


@router.post("/tickets/{tid}/reply")
def reply(tid: int, body: ReplyIn, me: Staff = Depends(staff_ok), op: OperatorClient = Depends(get_operator)):
    return op.call(
        "POST",
        f"/property/tickets/{tid}/reply",
        json={"community": OPERATOR_COMMUNITY, "result": body.result, "staff": me.name},
    )


@router.get("/splits")
def splits(period: str = "", _: Staff = Depends(staff_ok), op: OperatorClient = Depends(get_operator)):
    return op.call("GET", "/property/splits", params={"community": OPERATOR_COMMUNITY, "period": period})
