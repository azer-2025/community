import os
import tempfile

# 必须在导入 app 之前设好：app.config 在导入时读取环境变量
os.environ["DATABASE_URL"] = f"sqlite:///{tempfile.mkdtemp()}/test.db"
os.environ["DEV_MODE"] = "1"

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
