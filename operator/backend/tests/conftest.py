"""测试用独立库：每次跑测试新建一份（带演示数据）。"""

import os
import tempfile

os.environ["OPERATOR_DB"] = f"sqlite:///{tempfile.mkdtemp()}/test.db"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def client():
    """启动应用（建表 + 灌演示数据），所有测试都依赖它"""
    with TestClient(app) as c:
        yield c


def login(client, username: str) -> dict:
    tok = client.post("/api/auth/login", json={"username": username, "password": "Hys@2026"}).json()["token"]
    return {"Authorization": f"Bearer {tok}"}


@pytest.fixture(scope="session")
def admin(client):
    return login(client, "admin")


@pytest.fixture(scope="session")
def operator(client):
    return login(client, "liyun")


@pytest.fixture(scope="session")
def tester(client):
    return login(client, "sunce")
