"""docs/rules/shop.md 与 app/rules/shop.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import shop as rules

DOC = RulesDoc("shop")
YES = {"是": True, "否": False}


def test_formats():
    assert {row[0]: row[1] for row in DOC.table("销售数据格式")} == rules.FORMATS


def test_columns():
    order = list(rules.FORMATS)
    table = {}
    for name, required, *cols in DOC.table("认列"):
        aliases = {fmt: tuple(c.split("、")) for fmt, c in zip(order, cols, strict=True) if c != "—"}
        table[name] = (YES[required], aliases)
    assert table == {v[0]: (v[1], v[2]) for v in rules.FIELDS.values()}
    assert f"在前 {rules.HEADER_SEARCH_ROWS} 行里找" in DOC.section("认列")


def test_import():
    text = DOC.section("导入")
    assert "、".join(rules.SKIP_NAMES) in text
    mb, rows = re.search(r"不超过 (\d+) MB、(\d+) 行", text).groups()
    assert (int(mb), int(rows)) == (rules.IMPORT_MAX_MB, rules.IMPORT_MAX_ROWS)
