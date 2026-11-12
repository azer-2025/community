"""docs/rules/resident.md 与 app/rules/resident.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc, duration

from app import errors
from app.rules import resident as rules

DOC = RulesDoc("resident")


def test_ledger_check():
    table = {row[0]: row[1] for row in DOC.table("台账核对")}
    assert re.fullmatch(r"(\d+) 次", table["核对没通过最多"]).group(1) == str(rules.BIND_FAIL_MAX)
    assert duration(table["超过后要等"]) == rules.BIND_FAIL_WINDOW
    assert table["对不上时给的物业电话"] == rules.PROPERTY_PHONE


def test_not_bound():
    table = {row[0]: row[1] for row in DOC.table("没绑定时")}
    assert table["错误码"] == rules.NOT_BOUND_CODE
    assert table["提示"] == rules.NOT_BOUND_TEXT
    assert table["绑定页"] == rules.BIND_PATH
    assert errors.EXTRA_CODES[rules.NOT_BOUND_CODE][0] == 403
