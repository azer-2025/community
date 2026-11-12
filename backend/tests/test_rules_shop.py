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


def test_order_status():
    assert {row[0]: row[1] for row in DOC.table("订单状态")} == rules.ORDER_STATUS
    assert "待接单、备货中、已备好算进行中" in DOC.section("订单状态")
    assert [rules.ORDER_STATUS[s] for s in rules.ORDER_OPEN] == ["待接单", "备货中", "已备好"]


def test_merchant_actions():
    names = {v: k for k, v in rules.ORDER_STATUS.items()}
    table = {
        act: (label, tuple(names[s] for s in froms.split("、")), names[to])
        for act, label, froms, to in DOC.table("商户操作")
    }
    assert table == rules.MERCHANT_ACTIONS
    text = DOC.section("商户操作")
    assert f"不超过 {rules.CANCEL_REASON_MAX} 字" in text
    assert "居民自己只能取消「" + "、".join(rules.ORDER_STATUS[s] for s in rules.RESIDENT_CANCEL_FROM) + "」" in text


def test_order_limits():
    assert {row[0]: row[1] for row in DOC.table("下单")} == rules.ORDER_MODES
    lines, qty, note = re.search(
        r"一单最多 (\d+) 种商品，每种最多 (\d+) 件；备注不超过 (\d+) 字", DOC.section("下单")
    ).groups()
    assert (int(lines), int(qty), int(note)) == (rules.ORDER_LINES_MAX, rules.ORDER_QTY_MAX, rules.ORDER_NOTE_MAX)
