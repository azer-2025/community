"""docs/rules/swap.md 与 app/rules/swap.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import swap as rules

DOC = RulesDoc("swap")


def test_photos():
    table = {row[0]: row[1] for row in DOC.table("拍照")}
    assert table["一件闲置"] == f"{rules.PHOTOS_MIN}～{rules.PHOTOS_MAX} 张"
    assert table["单张照片"] == f"{rules.PHOTO_MAX_MB} MB"


def test_publish():
    table = {row[0]: row[1] for row in tables("发布")[0]}
    assert table["标题"] == f"不超过 {rules.TITLE_MAX} 字"
    assert table["描述"] == f"不超过 {rules.DESC_MAX} 字"
    assert table["自提地点"] == f"不超过 {rules.PICKUP_MAX} 字"
    assert table["最高标价"] == f"{rules.PRICE_MAX_YUAN} 元"
    assert table["付款"] == rules.PAY


def tables(title: str) -> list[list[list[str]]]:
    out, cur = [], []
    for line in [*DOC.section(title).splitlines(), ""]:
        if line.startswith("|"):
            cur.append([c.strip() for c in line.strip().strip("|").split("|")])
        elif cur:
            out.append(cur[2:])
            cur = []
    return out


def test_categories_and_conditions():
    cats, conds = tables("发布")[1:3]
    assert [r[0] for r in cats] == list(rules.CATEGORIES.values())
    assert [r[0] for r in conds] == list(rules.CONDITIONS.values())


def test_banned():
    rows = DOC.table("违禁物品")
    assert {k: tuple(v.split("、")) for k, v in rows} == rules.BANNED


def test_statuses():
    rows = DOC.table("闲置状态")
    assert [r[0] for r in rows] == list(rules.STATUSES.values())
    assert "只列「在售」「已约好」的" in DOC.section("闲置状态")
    assert [rules.STATUSES[s] for s in rules.LISTED] == ["在售", "已约好"]


def test_wants():
    rows = DOC.table("我想要")
    assert [r[0] for r in rows] == list(rules.WANT_STATUSES.values())
    assert re.search(rf"留言不超过 {rules.WANT_NOTE_MAX} 字", DOC.section("我想要"))
