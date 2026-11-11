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


# ---------- 惠民政策助手（D-217） ----------


def test_profile_fields():
    table = {row[0]: row[1] for row in DOC.table("画像授权字段")}
    assert table == rules.PROFILE_FIELDS
    matching = [k for k, v in rules.PROFILE_FIELDS.items() if "比对" in v]
    assert matching == list(rules.FIELDS["居民"])  # 比对用的就是居民条件字段，一个不多一个不少
    assert set(rules.FILL_ONLY) == {"姓名", "联系电话", "住址"}


def test_match_results():
    assert {row[0]: row[1] for row in DOC.table("匹配结果")} == rules.MATCH_RESULTS
    assert set(rules.RECOMMEND) | set(rules.PUSH_RESULTS) <= set(rules.MATCH_RESULTS)


def test_materials():
    assert tuple(row[0] for row in DOC.table("材料清单")) == rules.MATERIAL_ALWAYS
    assert {row[0]: row[1] for row in DOC.table("按情况要的材料")} == rules.MATERIAL_SITUATIONS
    assert set(rules.NONLOCAL) <= set(rules.FIELDS["居民"]["户籍"].options)


def test_forms():
    assert {row[0]: split(row[1]) for row in DOC.table("申请表")} == rules.FORMS


def test_application_status():
    table = {row[0]: row[1] for row in DOC.table("申请状态")}
    assert tuple(table) == rules.APPLICATION_STATUS
    assert tuple(k for k, v in table.items() if v == "不提醒") == rules.APPLICATION_DONE


def test_link_check():
    assert tuple(row[0] for row in DOC.table("链接巡检")) == rules.LINK_RESULTS
    text = DOC.section("链接巡检")
    assert f"每 {rules.LINK_CHECK_DAYS} 天查一次" in text and f"超时 {rules.LINK_TIMEOUT_SECONDS} 秒" in text
    assert f"连续 {rules.LINK_FAIL_WEEKS} 次失效" in text
    for host in rules.LINK_NO_AUTO_HOSTS:
        assert host in text


def test_job_times():
    assert {row[0]: row[1] for row in DOC.table("定时任务")} == rules.JOB_TIMES
