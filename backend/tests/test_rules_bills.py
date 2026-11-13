"""docs/rules/bills.md 与 app/rules/bills.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import bills as rules

DOC = RulesDoc("bills")


def test_fee_types():
    assert [row[0] for row in DOC.table("费用类型")] == rules.FEE_TYPES


def tables(title: str) -> list[dict[str, str]]:
    """一节里的每张表：第一列 → 第二列。"""
    out, rows = [], []
    for line in DOC.section(title).splitlines() + [""]:
        if line.startswith("|"):
            rows.append([c.strip() for c in line.strip("|").split("|")])
        elif rows:
            out.append({r[0]: r[1] for r in rows[2:]})
            rows = []
    return out


def test_status():
    status, via = tables("账单状态")
    assert {code: name for name, code in status.items()} == rules.BILL_STATUS
    assert {code: name for name, code in via.items()} == rules.PAID_VIA


def test_import_limits():
    table = {row[0]: row[1] for row in DOC.table("账单导入")}
    assert re.fullmatch(r"(\d+) 个月", table["一笔账单的计费周期最长"]).group(1) == str(rules.PERIOD_MAX_MONTHS)
    assert re.fullmatch(r"(\d+) 元", table["一笔账单金额不超过"]).group(1) == str(rules.AMOUNT_MAX_YUAN)


def test_resident_pay():
    limits, status = tables("居民线上缴费")
    assert re.fullmatch(r"(\d+) 笔", limits["一次最多合并缴"]).group(1) == str(rules.PAY_MAX_BILLS)
    assert {code: name for name, code in status.items()} == rules.PAYMENT_STATUS
