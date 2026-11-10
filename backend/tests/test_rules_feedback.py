"""docs/rules/feedback.md 与 app/rules/feedback.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import feedback as rules

DOC = RulesDoc("feedback")


def chars(text: str) -> int:
    match = re.fullmatch(r"(\d+)\s*字", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 字」"
    return int(match.group(1))


def test_tags():
    assert {row[0]: row[1] for row in DOC.table("分类")} == rules.TAGS


def test_entries():
    assert {row[0]: row[1] for row in DOC.table("入口")} == rules.ENTRIES


def test_limits():
    table = {row[0]: row[1] for row in DOC.table("限制")}
    assert chars(table["反馈内容最多"]) == rules.CONTENT_MAX
    assert chars(table["问题和回答各最多"]) == rules.CONTEXT_MAX
