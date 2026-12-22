"""现有业务用例以用户同意服务端报价为前提；拒绝、余额不足、重放由独立原始客户端测试。"""

from uuid import uuid4

from fastapi.testclient import TestClient


class ConfirmingClient(TestClient):
    def post(self, url, **kwargs):
        res = super().post(url, **kwargs)
        if res.status_code != 428 or res.json().get("code") != "points_confirm":
            return res
        headers = dict(kwargs.get("headers") or {})
        headers.update({"X-Points-Quote": res.json()["detail"]["quote"], "X-Points-Key": uuid4().hex})
        return super().post(url, **{**kwargs, "headers": headers})
