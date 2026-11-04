"""MCP 注册表加中文名、简介、分类、来源、鉴权头和工具明细（审计与计量 · MCP 服务）

Revision ID: 0006
Revises: 0005
Create Date: 2026-11-04 18:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | Sequence[str] | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

service = sa.table(
    "mcp_service", sa.column("id", sa.Integer), sa.column("tools", sa.Text), sa.column("tool_specs", sa.JSON)
)


def upgrade() -> None:
    with op.batch_alter_table("mcp_service") as t:
        t.add_column(sa.Column("title", sa.String(length=40), nullable=False, server_default=""))
        t.add_column(sa.Column("summary", sa.Text(), nullable=False, server_default=""))
        t.add_column(sa.Column("category", sa.String(length=10), nullable=False, server_default="其他"))
        t.add_column(sa.Column("kind", sa.String(length=10), nullable=False, server_default="builtin"))
        t.add_column(sa.Column("headers", sa.JSON(), nullable=False, server_default=sa.text("'{}'")))
        t.add_column(sa.Column("tool_specs", sa.JSON(), nullable=False, server_default=sa.text("'[]'")))
        t.add_column(sa.Column("synced_at", sa.DateTime(), nullable=True))
    # 旧的逗号分隔工具名转成明细，说明和参数等下次「刷新工具」从服务读
    conn = op.get_bind()
    for row in conn.execute(sa.select(service.c.id, service.c.tools)).all():
        specs = [
            {"name": n, "description": "", "risk": "read", "params": []} for n in filter(None, row.tools.split(","))
        ]
        conn.execute(service.update().where(service.c.id == row.id).values(tool_specs=specs))
    with op.batch_alter_table("mcp_service") as t:
        t.drop_column("tools")


def downgrade() -> None:
    with op.batch_alter_table("mcp_service") as t:
        t.add_column(sa.Column("tools", sa.Text(), nullable=False, server_default=""))
    conn = op.get_bind()
    for row in conn.execute(sa.select(service.c.id, service.c.tool_specs)).all():
        names = ",".join(s["name"] for s in row.tool_specs)
        conn.execute(service.update().where(service.c.id == row.id).values(tools=names))
    with op.batch_alter_table("mcp_service") as t:
        for c in ("synced_at", "tool_specs", "headers", "kind", "category", "summary", "title"):
            t.drop_column(c)
