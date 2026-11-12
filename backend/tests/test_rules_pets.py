"""docs/rules/pets.md 与 app/rules/pets.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import nearby
from app.rules import pets as rules
from app.storage.buckets import BUCKETS

DOC = RulesDoc("pets")


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_profile():
    table = {row[0]: row[1] for row in DOC.table("宠物档案")}
    assert table["种类"].split("、") == list(rules.SPECIES.values())
    assert table["性别"].split("、") == list(rules.GENDERS.values())
    assert number(table["一户最多"], "只") == rules.PETS_MAX
    assert table["名字"] == f"不超过 {rules.NAME_MAX} 字"
    assert table["品种"] == f"不超过 {rules.BREED_MAX} 字"
    assert table["体重"] == f"不超过 {rules.WEIGHT_MAX_KG} kg"
    assert number(table["照片"], "MB") == rules.PHOTO_MAX_MB == BUCKETS["pets"].max_mb


def test_care_intervals():
    rows = DOC.table("疫苗驱虫")
    by_label = {v: k for k, v in rules.CARE_KINDS.items()}
    assert [r[0] for r in rows] == list(rules.CARE_KINDS.values())
    assert {by_label[r[0]]: number(r[1], "天") for r in rows} == rules.CARE_INTERVAL_DAYS
    assert {by_label[r[0]]: number(r[2], "天") for r in rows} == rules.YOUNG_INTERVAL_DAYS
    table = {row[0]: row[1] for row in DOC.table("到期提醒")}
    assert table["幼宠"] == f"不满 {rules.YOUNG_DAYS} 天"
    assert number(table["提前提醒"], "天") == rules.REMIND_BEFORE_DAYS
    assert f"还有 {rules.REMIND_BEFORE_DAYS} 天以内" in DOC.section("疫苗驱虫")


def test_ask():
    table = {row[0]: row[1] for row in DOC.table("健康问答")}
    assert table["问题"] == f"不超过 {rules.QUESTION_MAX} 字"
    text = DOC.section("健康问答")
    signs = re.search(r"^紧急症状：(.+)$", text, re.M)
    assert signs and tuple(signs.group(1).split("、")) == rules.URGENT_SIGNS
    assert f"「{rules.URGENT_TEXT}」" in text
    assert f"「{rules.DISCLAIMER}」" in text


def test_nearby_category():
    assert nearby.CATEGORIES[rules.NEARBY_CATEGORY] == "宠物"
    assert "「宠物」分类" in DOC.section("附近宠物店和宠物医院")
