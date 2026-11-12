"""docs/rules/writing.md 与 app/rules/writing.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import writing as rules

DOC = RulesDoc("writing")


def test_modes():
    assert [row[0] for row in DOC.table("模式")] == list(rules.MODES.values())


def test_write():
    table = {row[0]: row[1] for row in DOC.table("写作")}
    assert table["场景"].split("、") == list(rules.SCENES.values())
    assert table["语气"].split("、") == list(rules.TONES.values())
    assert table["要点"] == f"不超过 {rules.POINTS_MAX} 字"
    names = {v: k for k, v in rules.LENGTH_NAMES.items()}
    assert {names[a]: int(b) for a, b in DOC.table("篇幅")} == rules.LENGTHS


def test_translate():
    table = {row[0]: row[1] for row in DOC.table("翻译")}
    assert table["语言"].split("、") == list(rules.LANGUAGES.values())
    assert table["原文"] == f"不超过 {rules.TEXT_MAX} 字"
    assert table["拍照的照片"] == f"{rules.PHOTO_MAX_MB} MB"
    assert f"原文同样不超过 {rules.TEXT_MAX} 字" in DOC.section("润色校对")


def test_usage():
    table = {row[0]: row[1] for row in DOC.table("用量")}
    assert table["每次收费"] == f"{rules.PRICE_PER_CALL} 元"
    assert table["一个字约"] == f"{rules.TOKENS_PER_CHAR:g} Token"
    assert table["历史记录"] == f"最近 {rules.HISTORY_KEEP} 条"
