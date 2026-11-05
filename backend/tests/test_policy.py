from datetime import date

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.db import SessionLocal
from app.models.policy import Policy, PolicyChannel, PolicyCondition, PolicyMaterial


def make_policy(code: str) -> Policy:
    """一条字段齐全的政策（docs/policy.md 第 2 节的必填项）。"""
    return Policy(
        code=code,
        name="高龄津贴",
        audience="居民",
        topic="养老",
        summary="80 周岁以上武汉户籍老人每月领津贴",
        eligibility="年满 80 周岁；具有本市户籍",
        benefit="按年龄分档按月发放",
        effective_from=date(2026, 3, 1),
        region="武汉市",
        issuer="武汉市民政局",
        source="S08",
        url="https://mzj.wuhan.gov.cn/",
        validity="规范性文件库标「有效」",
        compiled_by="B",
        compiled_on=date(2026, 11, 5),
    )


def test_policy_keeps_conditions_materials_channels_and_deletes_them_together():
    with SessionLocal() as db:
        p = make_policy("R9001")
        p.conditions = [
            PolicyCondition(field="年龄", op="≥", value="80", note="年满 80 周岁"),
            PolicyCondition(field="户籍", op="在其中", value="汉阳区、武汉市其他区"),
        ]
        p.materials = [PolicyMaterial(name="身份证", copies="原件、复印件 1 份")]
        p.channels = [PolicyChannel(mode="线下", name="社区党群服务中心", address="汉阳澍社区 1 楼")]
        db.add(p)
        db.commit()
        assert p.status == "草稿"
        assert [c.field for c in p.conditions] == ["年龄", "户籍"]

        db.delete(p)
        db.commit()
        for table in (PolicyCondition, PolicyMaterial, PolicyChannel):
            assert not db.scalars(select(table).where(table.policy_id == p.id)).all()


def test_policy_code_is_unique():
    with SessionLocal() as db:
        db.add(make_policy("R9002"))
        db.commit()
        db.add(make_policy("R9002"))
        with pytest.raises(IntegrityError):
            db.commit()
