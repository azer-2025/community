"""服务菜单（会议结论第五节第 2、3 条）：居民端、商户端显示哪些服务入口，由运营端「服务分发」按端、按小区决定。

用户侧没有技能开关；这里校验居民 / 商户身份后，用 OPERATOR_COMMUNITY 现取运营端开放接口 /api/open/menu（services/menu.py），给出
`{"items": [{"key", "on"}]}`。运营端连不上按 services/operator.py 的约定 502，不拿旧数据顶替。
"""

from fastapi import APIRouter, Depends, HTTPException

from ..deps import current_resident
from ..models.houses import Resident
from ..models.merchant import MerchantUser
from ..services import menu
from ..services.merchant import require_merchant
from ..services.operator import OperatorClient, get_operator

resident = APIRouter(prefix="/api/resident/menu", tags=["居民端：服务菜单"])
merchant = APIRouter(prefix="/api/merchant/menu", tags=["商户端：服务菜单"])


@resident.get("")
def resident_menu(_: Resident = Depends(current_resident), op: OperatorClient = Depends(get_operator)):
    """居民端的全部服务和开关：on 是 false 的服务，首页和服务页都不显示入口"""
    try:
        return {"items": menu.items(op, "resident")}
    except HTTPException as exc:
        if exc.status_code != 502:
            raise
        raise HTTPException(502, "服务菜单暂时无法加载，请稍后再试") from exc


@merchant.get("")
def merchant_menu(
    _: MerchantUser = Depends(require_merchant("owner", "clerk")), op: OperatorClient = Depends(get_operator)
):
    """商户端「经营」页的全部功能入口和开关：on 是 false 的不显示"""
    return {"items": menu.items(op, "merchant")}


router = APIRouter()
router.include_router(resident)
router.include_router(merchant)
