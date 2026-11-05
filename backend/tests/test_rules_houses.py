"""docs/rules/houses.md 与 app/rules/houses.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import houses as rules

DOC = RulesDoc("houses")


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_relations():
    assert tuple(row[0] for row in DOC.table("住户关系")) == rules.RELATIONS


def test_import_limits():
    table = {row[0]: row[1] for row in DOC.table("房屋居民导入")}
    assert number(table["单次最多"], "行") == rules.IMPORT_MAX_ROWS
    assert number(table["文件大小"], "MB") == rules.IMPORT_MAX_MB
    assert number(table["面积上限"], "㎡") == rules.AREA_MAX
