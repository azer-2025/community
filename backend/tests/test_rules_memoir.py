"""docs/rules/memoir.md 与 app/rules/memoir.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import memoir as rules

DOC = RulesDoc("memoir")


def tables(title: str) -> list[list[list[str]]]:
    """一节里的每张表（只要数据行）。"""
    out, cur = [], []
    for line in [*DOC.section(title).splitlines(), ""]:
        if line.startswith("|"):
            cur.append([c.strip() for c in line.strip().strip("|").split("|")])
        elif cur:
            out.append(cur[2:])
            cur = []
    return out


def table(title: str) -> dict[str, str]:
    return {row[0]: row[1] for row in tables(title)[0]}


def test_book():
    t = table("一本书")
    assert t["书名"] == f"不超过 {rules.BOOK_TITLE_MAX} 字"
    assert t["讲述人"] == f"不超过 {rules.NARRATOR_MAX} 字"
    assert tuple(t["默认章节"].split("、")) == rules.DEFAULT_CHAPTERS
    assert t["最多章节"] == f"{rules.CHAPTERS_MAX} 章"
    assert t["章节名"] == f"不超过 {rules.CHAPTER_TITLE_MAX} 字"


def test_voice():
    t = table("口述")
    assert t["一段录音"] == f"{rules.AUDIO_MAX_MB} MB"
    assert tuple(t["录音格式"].split("、")) == rules.AUDIO_TYPES
    assert t["一段打字"] == f"不超过 {rules.NOTE_MAX} 字"
    assert t["一章口述合计"] == f"不超过 {rules.RAW_MAX} 字"


def test_write():
    t = table("AI 整理")
    assert t["口述至少"] == f"{rules.WRITE_MIN_CHARS} 字"
    assert t["一章正文"] == f"不超过 {rules.TEXT_MAX} 字"
    assert "（内容由 AI 生成）" in DOC.section("AI 整理")


def test_photos():
    t = table("配照片")
    assert t["每章最多"] == f"{rules.PHOTOS_PER_CHAPTER} 张"
    assert t["照片说明"] == f"不超过 {rules.CAPTION_MAX} 字"


def test_print():
    t = table("印制成书")
    assert t["开本"].split("、") == list(rules.PRINT_SIZES.values())
    assert t["每次最多"] == f"{rules.PRINT_COPIES_MAX} 本"
    assert [r[0] for r in tables("印制成书")[1]] == list(rules.PRINT_STATUSES.values())
