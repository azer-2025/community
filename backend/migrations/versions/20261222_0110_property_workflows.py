"""物业联动"""

import sqlalchemy as sa
from alembic import op

revision = "0110_property_workflows"
down_revision = "0109_resident_points"
branch_labels = depends_on = None
fields = {
    "complaint": {"assignee_id": "Integer"},
    "community_item": {"reviewed_by": "Integer", "review_note": "String(200)", "review_version": "Integer"},
    "gov_report": {"assignee_id": "Integer"},
    "parcel": {
        "proxy_name": "String(40)",
        "proxy_tail": "String(4)",
        "handling_note": "String(200)",
        "handled_by": "Integer",
    },
    "opc_studio": {"source_talent": "Integer"},
}


def upgrade():
    for table, cols in fields.items():
        for name, typ in cols.items():
            op.add_column(table, sa.Column(name, sa.Integer() if typ == "Integer" else sa.String(int(typ[7:-1]))))
    op.create_table(
        "house_application",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("house_id", sa.Integer, sa.ForeignKey("house.id"), nullable=False),
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("phone", sa.String(20), nullable=False, index=True),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("reason", sa.String(200), nullable=False),
        sa.Column("reviewed_by", sa.Integer, sa.ForeignKey("staff.id")),
        sa.Column("created_at", sa.DateTime, nullable=False),
        sa.Column("reviewed_at", sa.DateTime),
    )
    op.execute("""INSERT INTO opc_studio (resident_id,name,field,intro,available,services,tags,scopes,status,reject_reason,approved_at,created_at,updated_at,source_talent)
    SELECT t.resident_id,substr(r.name,1,16),'other',t.intro,'','[]','[]','[]','approved','',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,t.id
    FROM community_talent t JOIN resident r ON r.id=t.resident_id
    WHERE t.status='active' AND NOT EXISTS(SELECT 1 FROM opc_studio s WHERE s.resident_id=t.resident_id)""")


def downgrade():
    op.drop_table("house_application")
    for table, cols in fields.items():
        for name in cols:
            op.drop_column(table, name)
