"""docs/rules/life.md 与 app/rules/life.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import life as rules

DOC = RulesDoc("life")
YES = {"是": True, "否": False}


def split(text: str) -> tuple[str, ...]:
    return tuple(text.split("、")) if text else ()


def test_pricing():
    assert {row[0]: row[1] for row in DOC.table("计价方式")} == rules.PRICING


def test_catalog():
    catalog: dict[str, list[tuple[str, str]]] = {}
    for category, item, pricing in DOC.table("服务目录"):
        catalog.setdefault(category, []).append((item, pricing))
    assert {k: tuple(v) for k, v in catalog.items()} == rules.CATALOG
    assert {p for _, p in rules.ITEMS.values()} <= set(rules.PRICING)


def test_status():
    assert {row[0]: (YES[row[1]], split(row[2])) for row in DOC.table("服务商状态")} == rules.STATUS
    text = DOC.section("服务商状态")
    assert f"简称不超过 {rules.SHORT_NAME_MAX} 个字" in text
    assert "做保洁、家电维修的至少登记 1 名服务人员" in text and rules.NEEDS_WORKER == ("保洁", "家电维修")
