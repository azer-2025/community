"""迁移与 app/models/ 必须一致：改了表结构没写迁移，这里会失败。"""

from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext

from app import models  # noqa: F401
from app.db import Base, engine
from app.schema import current_revision, head_revision


def test_single_head_and_db_at_head():
    # 两人各加一个迁移没合并时会有两个 head，head_revision() 直接报错
    assert current_revision() == head_revision()


def test_models_match_migrations():
    with engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn, opts={"compare_type": True}), Base.metadata)
    assert diff == [], (
        "app/models/ 与迁移不一致，请运行 python -m alembic revision --autogenerate -m 说明 生成迁移：" + repr(diff)
    )
