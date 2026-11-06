"""docs/rules/drawing.md 与 app/rules/drawing.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import drawing as rules

DOC = RulesDoc("drawing")


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_monthly_free():
    table = {row[0]: row[1] for row in DOC.table("免费次数")}
    assert number(table["每户每月"], "次") == rules.MONTHLY_FREE


def test_costs():
    rows = DOC.table("每件作品扣几次")
    assert [(name, number(cost, "次")) for name, cost in rows] == list(rules.KINDS.values())


def test_photo_and_keep_days():
    table = {row[0]: row[1] for row in DOC.table("照片与保存期")}
    assert number(table["照片大小"], "MB") == rules.PHOTO_MAX_MB
    assert number(table["原照片保存"], "天") == rules.PHOTO_KEEP_DAYS
    assert number(table["作品保存"], "天") == rules.WORK_KEEP_DAYS


def test_status():
    assert [row[0] for row in DOC.table("生成状态")] == list(rules.STATUS.values())


def test_greeting_max():
    table = {row[0]: row[1] for row in DOC.table("节日贺卡")}
    assert number(table["祝福语字数"], "字") == rules.GREETING_MAX
