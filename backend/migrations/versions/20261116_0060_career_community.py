"""社区招聘（D-148）：岗位加发布方（来源、名称）、用工类型、薪资单位、地点、离小区多远、时间要求、社区核实、发布人，
enterprise_id 改可空（只有写字楼企业的岗位才挂企业）；投递加 steps（社区每推进一步记一条）；新表 career_intent 求职意向登记。

旧数据：原来的岗位都是写字楼企业发的，发布方填企业名、地点填企业地址、离小区多远填「汉阳澍写字楼」、全职、按月；
投递原来的「企业已查看」viewed 改成「社区已转给用人方」forwarded。

Revision ID: 0060
Revises: 0059
Create Date: 2026-11-16 16:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0060"
down_revision: str | Sequence[str] | None = "0059"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("career_job") as batch:
        batch.add_column(sa.Column("publisher_kind", sa.String(length=12), nullable=False, server_default="enterprise"))
        batch.add_column(sa.Column("publisher", sa.String(length=40), nullable=False, server_default=""))
        batch.add_column(sa.Column("work_type", sa.String(length=10), nullable=False, server_default="full"))
        batch.add_column(sa.Column("salary_unit", sa.String(length=4), nullable=False, server_default="月"))
        batch.add_column(sa.Column("place", sa.String(length=60), nullable=False, server_default=""))
        batch.add_column(sa.Column("distance", sa.String(length=20), nullable=False, server_default=""))
        batch.add_column(sa.Column("schedule", sa.String(length=60), nullable=False, server_default=""))
        batch.add_column(sa.Column("verified", sa.Boolean(), nullable=False, server_default=sa.false()))
        batch.add_column(sa.Column("verifier", sa.String(length=40), nullable=False, server_default=""))
        batch.add_column(sa.Column("verified_at", sa.DateTime(), nullable=True))
        batch.add_column(sa.Column("staff_id", sa.Integer(), nullable=True))
        batch.alter_column("enterprise_id", existing_type=sa.Integer(), nullable=True)
        batch.create_foreign_key(op.f("fk_career_job_staff_id_staff"), "staff", ["staff_id"], ["id"])

    # 旧岗位都是写字楼企业的：发布方、地点从企业带过来
    ent = sa.table(
        "enterprise", sa.column("id", sa.Integer), sa.column("name", sa.String), sa.column("address", sa.String)
    )
    job = sa.table(
        "career_job",
        sa.column("enterprise_id", sa.Integer),
        sa.column("publisher", sa.String),
        sa.column("place", sa.String),
        sa.column("distance", sa.String),
    )
    op.execute(
        job.update()
        .where(job.c.enterprise_id.is_not(None))
        .values(
            publisher=sa.select(ent.c.name).where(ent.c.id == job.c.enterprise_id).scalar_subquery(),
            place=sa.func.coalesce(
                sa.select(ent.c.address).where(ent.c.id == job.c.enterprise_id).scalar_subquery(), ""
            ),
            distance="汉阳澍写字楼",
        )
    )

    with op.batch_alter_table("career_application") as batch:
        batch.add_column(sa.Column("steps", sa.JSON(), nullable=False, server_default="[]"))
    app_ = sa.table("career_application", sa.column("status", sa.String))
    op.execute(app_.update().where(app_.c.status == "viewed").values(status="forwarded"))

    op.create_table(
        "career_intent",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("wish", sa.String(length=60), nullable=False),
        sa.Column("work_types", sa.JSON(), nullable=False),
        sa.Column("times", sa.JSON(), nullable=False),
        sa.Column("reach", sa.String(length=20), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("pushed", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_career_intent_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_career_intent")),
        sa.UniqueConstraint("resident_id", name=op.f("uq_career_intent_resident_id")),
    )


def downgrade() -> None:
    op.drop_table("career_intent")
    app_ = sa.table("career_application", sa.column("status", sa.String))
    op.execute(app_.update().where(app_.c.status == "forwarded").values(status="viewed"))
    op.execute(app_.update().where(app_.c.status == "hired").values(status="invited"))
    with op.batch_alter_table("career_application") as batch:
        batch.drop_column("steps")
    # 不是企业发的岗位回不去（enterprise_id 要非空），连同投递和面试的关联一起删
    job = sa.table("career_job", sa.column("id", sa.Integer), sa.column("enterprise_id", sa.Integer))
    gone = sa.select(job.c.id).where(job.c.enterprise_id.is_(None))
    iv = sa.table("career_interview", sa.column("job_id", sa.Integer))
    op.execute(iv.update().where(iv.c.job_id.in_(gone)).values(job_id=None))
    ca = sa.table("career_application", sa.column("job_id", sa.Integer))
    op.execute(ca.delete().where(ca.c.job_id.in_(gone)))
    op.execute(job.delete().where(job.c.enterprise_id.is_(None)))
    with op.batch_alter_table("career_job") as batch:
        batch.drop_constraint(op.f("fk_career_job_staff_id_staff"), type_="foreignkey")
        batch.alter_column("enterprise_id", existing_type=sa.Integer(), nullable=False)
        for col in (
            "staff_id",
            "verified_at",
            "verifier",
            "verified",
            "schedule",
            "distance",
            "place",
            "salary_unit",
            "work_type",
            "publisher",
            "publisher_kind",
        ):
            batch.drop_column(col)
