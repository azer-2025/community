"""服务菜单（D-139）：居民端、商户端开着哪些服务，由运营端「服务分发」按端、按小区决定，中台现取运营端 /api/open/menu。

用户侧没有开关；运营端连不上按 services/operator.py 的约定 502，不当成全开、不拿旧数据顶替。
"""

from fastapi import HTTPException

from ..config import OPERATOR_COMMUNITY
from .operator import OperatorClient, get_operator

NOT_OPEN = "这个功能社区还没开通"


def items(op: OperatorClient, app: str) -> list[dict]:
    """这个端在本社区的全部服务和开关：[{"key", "on"}]"""
    data = op.call("GET", "/menu", params={"app": app, "community": OPERATOR_COMMUNITY})
    return [{"key": i["key"], "on": i["on"]} for i in data["items"]]


def need_merchant_service(key: str, op: OperatorClient | None = None) -> None:
    """AI 店长调工具前：这个工具对应的商户端服务停发了（或目录里没有）就 403「社区还没开通」"""
    on = {i["key"]: i["on"] for i in items(op or get_operator(), "merchant")}
    if not on.get(key, False):
        raise HTTPException(403, NOT_OPEN)
