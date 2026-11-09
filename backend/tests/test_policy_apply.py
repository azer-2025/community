"""政策申报 · 企业画像（B2-64）：画像加上 A 的企业表，能回答企业政策结构化条件的每一个字段（docs/policy.md「企业字段」）。"""

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.db import SessionLocal
from app.models.enterprise import Enterprise
from app.models.policy_apply import EnterpriseProfile
from app.rules import policy as rules

# 企业条件字段 → 存在哪张表的哪一列（成立年限按成立日期算，研发费用占比按研发费用 ÷ 营业收入算）
SOURCE = {
    "注册地": (EnterpriseProfile, "register_area"),
    "成立年限": (EnterpriseProfile, "founded_on"),
    "行业": (Enterprise, "industry"),
    "职工人数": (Enterprise, "headcount"),
    "上年营业收入": (EnterpriseProfile, "revenue_wan"),
    "研发费用占比": (EnterpriseProfile, "rd_expense_wan"),
    "知识产权": (EnterpriseProfile, "invention_patents"),
    "已有资质": (EnterpriseProfile, "qualifications"),
    "信用": (EnterpriseProfile, "credit"),
}


def test_every_enterprise_field_has_a_column():
    assert set(SOURCE) == set(rules.FIELDS["企业"])
    for model, column in SOURCE.values():
        assert column in model.__table__.columns, f"{model.__tablename__} 缺 {column}"


def test_one_profile_per_enterprise(migrated_db):
    with SessionLocal() as db:
        ent = Enterprise(name="画像测试企业", credit_code="91420105MA4TPROF01", industry="制造业", headcount=50)
        db.add(ent)
        db.flush()
        db.add(EnterpriseProfile(enterprise_id=ent.id, register_area="汉阳区", qualifications=["高新技术企业"]))
        db.commit()
        p = db.scalar(select(EnterpriseProfile).where(EnterpriseProfile.enterprise_id == ent.id))
        assert (p.credit, p.invention_patents, p.qualifications) == ("正常", 0, ["高新技术企业"])
        db.add(EnterpriseProfile(enterprise_id=ent.id))
        with pytest.raises(IntegrityError):
            db.commit()
