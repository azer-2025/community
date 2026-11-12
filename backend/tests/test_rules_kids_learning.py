"""docs/rules/kids_learning.md 与 app/rules/kids_learning.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import kids_learning as rules

DOC = RulesDoc("kids_learning")


def _table(title: str) -> dict[str, str]:
    return {row[0]: row[1] for row in DOC.table(title)}


def _bands(title: str, after: str) -> dict[str, int]:
    """一节里 after 那句话后面的那张「档 | 分数」表。"""
    text = DOC.section(title).split(after, 1)[1]
    lines = [ln for ln in text.splitlines() if ln.startswith("|")][2:]
    rows = [[c.strip() for c in ln.strip("|").split("|")] for ln in lines]
    return {name: int(score) for name, score in rows}


def test_speaking():
    t = _table("口语陪练")
    assert tuple(t["级别"].split("、")) == rules.SPEAKING_LEVELS
    assert t["一次录音"] == f"不超过 {rules.AUDIO_MAX_SECONDS} 秒"
    assert t["录音文件"] == f"不超过 {rules.AUDIO_MAX_MB} MB"
    assert t["一次练习最多说"] == f"{rules.SPEAKING_TURNS_MAX} 句"
    assert t["打字说一句"] == f"不超过 {rules.SPEAKING_TEXT_MAX} 字"
    assert _bands("口语陪练", "按下表分档") == rules.SPEAKING_BANDS


def test_essay():
    t = _table("作文批改")
    assert tuple(t["年级"].split("、")) == rules.ESSAY_GRADES
    assert t["作文照片"] == f"一次最多 {rules.ESSAY_PAGES_MAX} 页，每页不超过 {rules.ESSAY_PHOTO_MAX_MB} MB"
    assert t["作文字数"] == f"{rules.ESSAY_TEXT_MIN}～{rules.ESSAY_TEXT_MAX} 字"
    assert t["作文题目"] == f"1～{rules.ESSAY_TITLE_MAX} 个字"
    assert _bands("作文批改", "只供对照学习") == rules.ESSAY_BANDS
    text = DOC.section("作文批改")
    assert f"「{rules.MODEL_ESSAY_LABEL}」" in text
    assert f"「{rules.TOO_SHORT_TEXT}」" in text
    assert re.search(rf"少于 {rules.ESSAY_TEXT_MIN} 字不批改", text)


def test_picturebook():
    t = _table("绘本伴读")
    assert t["年龄"] == f"{rules.BOOK_AGE_MIN}～{rules.BOOK_AGE_MAX} 岁"
    assert t["页数"] == f"{rules.BOOK_PAGES_MIN}～{rules.BOOK_PAGES_MAX} 页"
    assert t["每页文字"] == f"不超过 {rules.BOOK_PAGE_TEXT_MAX} 字"
    assert t["主角"] == f"1～{rules.BOOK_HERO_MAX} 个字"
    assert t["读完的互动问题"] == f"{rules.BOOK_QUESTIONS} 个"
    assert t["书架"] == f"最多 {rules.BOOK_SHELF_MAX} 本"
    assert f"「{rules.BOOK_BLOCKED_TEXT}」" in DOC.section("绘本伴读")


def test_weekly():
    t = _table("学情周报")
    assert t["推荐机构"] == f"最多 {rules.ORGS_MAX} 家"
    assert tuple(t["机构类别"].split("、")) == rules.ORG_KINDS
    assert t["下周建议"] == f"{rules.ADVICE_COUNT} 条"


def test_band_of():
    assert rules.band_of(92, rules.ESSAY_BANDS) == "一类文"
    assert rules.band_of(60, rules.ESSAY_BANDS) == "三类文"
    assert rules.band_of(10, rules.SPEAKING_BANDS) == "加油"
