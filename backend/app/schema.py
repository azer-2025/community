"""数据库结构版本：表结构由 Alembic 迁移管理（backend/migrations/），启动时只检查、不建表。"""

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory

from .config import BASE_DIR
from .db import engine


def alembic_config() -> Config:
    return Config(str(BASE_DIR / "alembic.ini"))


def head_revision() -> str | None:
    heads = ScriptDirectory.from_config(alembic_config()).get_heads()
    if len(heads) > 1:
        raise RuntimeError(
            f"迁移有 {len(heads)} 个 head（{'、'.join(sorted(heads))}）：两个 PR 各加了迁移。"
            "后合并的人先合并最新 main，把自己迁移文件里的 down_revision 改成 main 上最新的迁移编号（CLAUDE.md 第 5 节）"
        )
    return heads[0] if heads else None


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
