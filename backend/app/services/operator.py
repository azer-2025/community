"""调运营端开放接口（D-115）：生活助手的服务目录、下单、订单都在运营端，中台只负责居民身份。

运营端的业务错误（400 规则不允许、404 没有这个订单）原样转给居民端；连不上或运营端出错一律 502，不拿中台旧数据顶替。
"""

from typing import Any

import httpx
from fastapi import HTTPException

from ..config import OPERATOR_TOKEN, OPERATOR_URL

TIMEOUT_SECONDS = 10


class OperatorClient:
    def __init__(self, transport: httpx.BaseTransport | None = None):
        self._transport = transport

    def call(
        self, method: str, path: str, *, params: dict | None = None, json: dict | None = None, missing_ok: bool = False
    ) -> Any:
        """missing_ok：运营端回 404（没有这个订单）时返回 None，由调用方处理，不抛错"""
        try:
            with httpx.Client(
                base_url=OPERATOR_URL,
                headers={"Authorization": f"Bearer {OPERATOR_TOKEN}"},
                timeout=TIMEOUT_SECONDS,
                transport=self._transport,
            ) as http:
                r = http.request(method, f"/api/open{path}", params=params, json=json)
        except httpx.HTTPError as e:
            raise HTTPException(502, f"运营平台连不上：{e}") from e
        if r.status_code == 404 and missing_ok:
            return None
        if r.status_code in (400, 404):
            raise HTTPException(r.status_code, r.json().get("detail", "运营平台拒绝了这个操作"))
        if r.status_code >= 300:
            raise HTTPException(502, f"运营平台返回 {r.status_code}：{r.text[:200]}")
        return r.json()


# 测试里换成假的运营端（httpx.MockTransport）：支付回调、定时同步这些不经过 Depends 的地方也用它
TRANSPORT: httpx.BaseTransport | None = None


def get_operator() -> OperatorClient:
    """接口里用 Depends(get_operator)；测试用 dependency_overrides 换成假的运营端，或设 TRANSPORT。"""
    return OperatorClient(TRANSPORT)
