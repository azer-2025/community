"""契约测试夹具（A2-02），mcp/ 下所有测试都能用：

- `backend`：起一个测试库（临时 SQLite，和正式环境一样由迁移建表，灌演示数据），中台跑在进程内，
  业务 MCP 经 `hys.backend.client()` 发的请求都打到它，不出进程、不碰本机库。返回 `Backend(db=...)`，测试里可以直接查库核对。
- `resident`：测试库里的一位居民，按网关注入的格式给出身份（`Identity`），调工具时传 `identity=resident`。
- `anyio_backend`：异步测试统一用 asyncio。

用到 `backend` 的测试需要装中台的依赖（`pip install -r ../backend/requirements.txt`），CI 的 mcp-test 已装。
"""

import os
import sys
import tempfile
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from hys import backend as backend_client
from hys.identity import Identity

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"


@pytest.fixture
def anyio_backend():
    return "asyncio"


@dataclass
class Backend:
    db: Session


@pytest.fixture(scope="session")
def backend_app():
    """测试库 + 中台 app，整个测试会话只建一次。"""
    # app.config 在导入时读环境变量，必须先设好再导入 app
    os.environ["DATABASE_URL"] = f"sqlite:///{tempfile.mkdtemp()}/contract.db"
    os.environ["DEV_MODE"] = "1"
    os.environ["JOBS_ENABLED"] = "0"  # 中台的定时任务不起线程（D-119）
    sys.path.insert(0, str(BACKEND_DIR))

    from alembic import command

    from app.db import SessionLocal
    from app.main import app
    from app.schema import alembic_config, head_revision
    from app.seed import seed_if_empty

    head_revision()  # 迁移有两个 head 时先给出怎么处理
    cfg = alembic_config()
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")
    with SessionLocal() as db:
        seed_if_empty(db)
    return app, SessionLocal


@pytest.fixture
def backend(backend_app, monkeypatch) -> Iterator[Backend]:
    app, session_factory = backend_app
    monkeypatch.setattr(backend_client, "transport", httpx.ASGITransport(app=app))
    with session_factory() as db:
        yield Backend(db=db)


@pytest.fixture
def resident(backend) -> Identity:
    from app.models.houses import Resident

    first = backend.db.scalars(select(Resident).order_by(Resident.id)).first()
    assert first, "测试库里没有居民：演示数据没灌进去"
    return Identity(
        agent="contract-test", trace_id="trace-contract-test", user_id=first.id, household_id=first.house_id
    )
