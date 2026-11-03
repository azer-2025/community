"""数据库结构版本：表结构由 Alembic 迁移管理（backend/migrations/），启动时只检查、不建表。"""

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory

from .config import BASE_DIR
from .db import engine


def alembic_config() -> Config:
    return Config(str(BASE_DIR / "alembic.ini"))


def head_revision() -> str | None:
    # 两人各加了迁移、没合并时会有两个 head，这里会直接报错
    return ScriptDirectory.from_config(alembic_config()).get_current_head()


def current_revision() -> str | None:
    with engine.connect() as conn:
        return MigrationContext.configure(conn).get_current_revision()


def ensure_up_to_date() -> None:
    current, head = current_revision(), head_revision()
    if current != head:
        raise RuntimeError(
            f"数据库结构不是最新（当前 {current or '未迁移'}，最新 {head}）。"
            "请在 backend 目录先运行：python -m alembic upgrade head"
        )
