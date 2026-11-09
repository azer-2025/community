"""docs/rules/parcels.md 与 app/rules/parcels.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import parcels as rules

DOC = RulesDoc("parcels")


def test_status_and_sources():
    assert {row[1]: row[0] for row in DOC.table("包裹状态")} == rules.STATUS
    assert {row[1]: row[0] for row in DOC.table("入库方式")} == rules.SOURCES
    assert rules.WAITING in rules.STATUS


def test_carriers_and_prefix():
    table = DOC.table("快递公司")
    assert tuple(row[0] for row in table) == rules.CARRIERS
    assert {row[1]: row[0] for row in table if row[1]} == rules.CARRIER_PREFIX


def test_input_format():
    table = {row[0]: row[1] for row in DOC.table("录入格式")}
    assert re.fullmatch(r"(\d+)～(\d+) 位字母或数字", table["运单号"]).groups() == (
        str(rules.TRACKING_NO_MIN),
        str(rules.TRACKING_NO_MAX),
    )
    assert table["手机尾号"] == f"{rules.PHONE_TAIL_DIGITS} 位数字"
    assert table["取件码"] == f"最多 {rules.PICKUP_CODE_MAX} 个字"
