"""docs/rules/policy.md 与 app/rules/policy.py 必须一致；改规则两边同一个 PR 一起改。"""

import re
from pathlib import Path

from rules_doc import RULES_DOCS, RulesDoc

from app.rules import policy as rules

DOC = RulesDoc("policy")


def split(text: str) -> tuple[str, ...]:
    return tuple(text.split("、")) if text else ()


def test_audiences_and_topics():
    assert {row[0]: row[1] for row in DOC.table("对象")} == rules.AUDIENCES
    assert {row[0]: split(row[1]) for row in DOC.table("主题")} == rules.TOPICS


def test_regions_payouts():
    assert tuple(row[0] for row in DOC.table("区域")) == rules.REGIONS
    assert tuple(row[0] for row in DOC.table("发放方式")) == rules.PAYOUTS
    assert tuple(row[0] for row in DOC.table("办理渠道方式")) == rules.CHANNEL_MODES


def test_status_flow():
    assert {row[0]: split(row[1]) for row in DOC.table("状态")} == rules.STATUS_FLOW
    assert rules.PUBLISHED in rules.STATUS_FLOW


def test_ops():
    assert {row[0]: row[1] for row in DOC.table("比较方式")} == rules.OPS


def test_condition_fields():
    for audience in rules.AUDIENCES:
        table = {row[0]: (row[1], split(row[2]), row[3]) for row in DOC.table(f"{audience}条件字段")}
        code = {name: (f.kind, f.ops, f.values) for name, f in rules.FIELDS[audience].items()}
        assert table == code, audience
        for f in rules.FIELDS[audience].values():
            assert set(f.ops) <= set(rules.OPS)


def test_sources_match_policy_doc():
    """来源编号以 docs/policy.md 第 1 节的来源清单为准。"""
    text = (Path(RULES_DOCS).parent / "policy.md").read_text(encoding="utf-8")
    section = text.split("## 1. ", 1)[1].split("\n## ", 1)[0]
    assert tuple(re.findall(r"^\| (S\d{2}) \|", section, re.M)) == rules.SOURCES


def test_import_limit():
    table = {row[0]: row[1] for row in DOC.table("导入")}
    assert table["文件大小"] == f"{rules.IMPORT_MAX_MB} MB"
