import os
import tempfile

# 必须在导入 app 之前设好：app.config 在导入时读取环境变量
os.environ["DATABASE_URL"] = f"sqlite:///{tempfile.mkdtemp()}/test.db"
os.environ["DEV_MODE"] = "1"
os.environ["JOBS_ENABLED"] = "0"  # 定时任务不起后台线程，测试里直接调 jobs.run(name, now)
# 对象存储：CI 的 backend-test 起了一个 RustFS，用 STORAGE_TEST_ENDPOINT 告诉测试；没设时连真存储的测试跳过（tests/test_storage.py）
os.environ["STORAGE_ENDPOINT"] = os.environ["STORAGE_PUBLIC_URL"] = os.getenv(
    "STORAGE_TEST_ENDPOINT", "http://127.0.0.1:9"
)
os.environ["STORAGE_BUCKET_PREFIX"] = "hys-test-"
# 推理模型中转：测试里的假模型都按 Chat Completions 的 URL 和返回体写，所以测试固定用 chat 协议；
# 生产默认 responses（config.AI_PROTOCOL），两种协议的单测在 tests/test_llm_relay.py。
os.environ["AI_PROTOCOL"] = "chat"

import pytest  # noqa: E402
from alembic import command  # noqa: E402

from app.schema import alembic_config, head_revision  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def migrated_db():
    """测试库和正式环境一样由迁移建表，迁移写错了测试就跑不起来。"""
    head_revision()  # 有两个 head 时先给出怎么处理，而不是 alembic 的英文报错
    cfg = alembic_config()
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")


# ---- 运营端服务分发（D-139）：AI 店长调工具前要问运营端商户端开着哪些服务 ----
# 测试里不起运营端：/api/open/menu 由这里假一个（目录照运营端 rules.py 的 MENU_SERVICES，默认全开），
# 别的路径交给测试自己设的假运营端，没设就当连不上。要停发某项，往 merchant_menu_off 里加 key。
MENU_OFF: set[str] = set()


def _operator_catalog() -> dict:
    import importlib.util
    from pathlib import Path

    path = Path(__file__).resolve().parents[2] / "operator" / "backend" / "app" / "rules.py"
    spec = importlib.util.spec_from_file_location("operator_rules_for_menu", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.MENU_SERVICES


@pytest.fixture(autouse=True)
def operator_menu(monkeypatch):
    import httpx

    from app.services import operator

    catalog = _operator_catalog()
    inner = operator.TRANSPORT

    def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/open/menu":
            app_ = request.url.params["app"]
            items = [{"key": k, "on": k not in MENU_OFF} for k, (_, _, apps) in catalog.items() if app_ in apps]
            return httpx.Response(200, json={"app": app_, "community": request.url.params["community"], "items": items})
        if inner is None:
            raise httpx.ConnectError("测试里没有运营端", request=request)
        return inner.handle_request(request)

    monkeypatch.setattr(operator, "TRANSPORT", httpx.MockTransport(handle))
    yield
    MENU_OFF.clear()


@pytest.fixture
def merchant_menu_off() -> set[str]:
    return MENU_OFF
