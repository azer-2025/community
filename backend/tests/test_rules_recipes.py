"""docs/rules/recipes.md 与 app/rules/recipes.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import recipes as rules
from app.storage.buckets import BUCKETS

DOC = RulesDoc("recipes")


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_conditions():
    rows = DOC.table("家人饮食情况")
    assert [r[0] for r in rows] == list(rules.CONDITIONS.values())
    assert {rules_key(r[0]): r[1] for r in rows} == rules.CONDITION_RULES


def rules_key(label: str) -> str:
    return next(k for k, v in rules.CONDITIONS.items() if v == label)


def test_member_limits():
    table = {row[0]: row[1] for row in DOC.table("登记家人")}
    assert number(table["一户最多"], "位家人") == rules.MEMBERS_MAX
    assert table["称呼"] == f"不超过 {rules.NAME_MAX} 字"
    assert table["过敏、忌口"] == f"不超过 {rules.ALLERGY_MAX} 字"


def test_fridge():
    table = {row[0]: row[1] for row in DOC.table("冰箱食材")}
    assert number(table["最多记"], "样") == rules.FRIDGE_MAX
    assert table["食材名"] == f"不超过 {rules.FRIDGE_NAME_MAX} 字"
    assert number(table["冰箱照片"], "MB") == rules.FRIDGE_PHOTO_MAX_MB == BUCKETS["recipes"].max_mb


def test_plan():
    table = {row[0]: row[1] for row in DOC.table("一周菜谱")}
    assert number(table["排几天"], "天") == rules.PLAN_DAYS
    assert table["每天"].split("、") == list(rules.MEALS.values())
    assert number(table["每顿最多"], "道") == rules.DISHES_PER_MEAL_MAX
    assert number(table["采购清单最多"], "样") == rules.SHOPPING_MAX
    text = DOC.section("一周菜谱")
    assert f"「{rules.DISCLAIMER}」" in text
    assert f"（`{rules.SHOP_LINK}`）" in text
