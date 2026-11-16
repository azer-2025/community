"""docs/rules/report.md 与 app/rules/report.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import report as rules

DOC = RulesDoc("report")


def tables(title: str) -> list[list[list[str]]]:
    out, cur = [], []
    for line in [*DOC.section(title).splitlines(), ""]:
        if line.startswith("|"):
            cur.append([c.strip() for c in line.strip().strip("|").split("|")])
        elif cur:
            out.append(cur[2:])
            cur = []
    return out


def test_kinds_and_flags():
    assert {r[1]: r[0] for r in DOC.table("报告种类")} == rules.KINDS
    assert {r[1]: r[0] for r in DOC.table("指标标记")} == rules.FLAGS
    text = DOC.section("指标标记")
    assert f"最多 {rules.ITEMS_MAX} 项指标" in text and f"不超过 {rules.PLAIN_MAX} 个字" in text


def test_pages():
    assert {r[0]: r[1] for r in DOC.table("拍照")}["一次最多"] == f"{rules.PAGES_MAX} 页"


def test_departments():
    limits, depts = tables("复查与科室")
    table = {r[0]: r[1] for r in limits}
    assert table["要复查的项目"].startswith(f"最多列 {rules.RECHECK_MAX} 项")
    assert table["科室不在下表里"] == f"按{rules.DEFAULT_DEPARTMENT}"
    assert tuple(r[0] for r in depts) == rules.DEPARTMENTS
    assert rules.DEFAULT_DEPARTMENT in rules.DEPARTMENTS


def test_viewers():
    assert {r[1]: r[0] for r in DOC.table("谁能看")} == rules.VIEWERS
