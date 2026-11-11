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
