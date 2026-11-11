"""docs/rules/nearby.md 与 app/rules/nearby.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc, duration

from app.rules import nearby as rules

DOC = RulesDoc("nearby")


def number(text: str) -> float:
    return float(re.search(r"\d+(\.\d+)?", text).group())


def test_categories():
    assert [row[0] for row in DOC.table("店铺分类")] == list(rules.CATEGORIES.values())


def test_sorts():
    assert [row[0] for row in DOC.table("排序")] == list(rules.SORTS.values())


def test_bill_range():
    table = {row[0]: round(number(row[1]) * 100) for row in DOC.table("到店买单")}
    assert table == {"最少": rules.BILL_MIN_FEN, "最多": rules.BILL_MAX_FEN}


def test_order_status():
    assert [row[0] for row in DOC.table("买单单状态")] == list(rules.ORDER_STATUS.values())


def test_review():
    table = {row[0]: row[1] for row in DOC.table("评价")}
    assert rules.REVIEW_NEED_PAID and "付过款" in table["谁能评"]
    assert duration(table["期限"].removeprefix("付款后 ")) == rules.REVIEW_WITHIN
    assert table["星级"] == f"{rules.RATING_MIN}～{rules.RATING_MAX} 星"
    assert number(table["文字"]) == rules.REVIEW_MAX
    assert number(table["图片"]) == rules.REVIEW_IMAGES_MAX
    assert number(table["单张照片"]) == rules.PHOTO_MAX_MB


def test_summary():
    table = {row[0]: number(row[1]) for row in DOC.table("大家说")}
    assert table == {"评价至少": rules.SUMMARY_MIN_REVIEWS, "最多几句": rules.SUMMARY_POINTS_MAX}
