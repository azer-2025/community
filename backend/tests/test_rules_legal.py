"""docs/rules/legal.md 与 app/rules/legal.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import legal as rules

DOC = RulesDoc("legal")
WEEKDAYS = "一二三四五六日"


def kv(title: str) -> dict[str, str]:
    return {row[0]: row[1] for row in DOC.table(title)}


def test_consult():
    table = kv("咨询")
    assert table["场景"].split("、") == list(rules.SCENES.values())
    assert table["一次最多"] == f"{rules.QUESTION_MAX} 字"
    assert table["带上下文"] == f"最近 {rules.HISTORY_TURNS} 句"
    assert table["每条回复注明"] == rules.DISCLAIMER
    words = next(ln for ln in DOC.section("咨询").splitlines() if ln.startswith("家暴"))
    assert tuple(words.split("、")) == rules.URGENT_WORDS
    assert f"先提示打 {rules.URGENT_PHONE}" in DOC.section("咨询")


def test_templates():
    rows = DOC.table("文书模板")
    assert [(name, tuple(fields.split("、"))) for name, fields in rows] == [
        (name, tuple(label for _, label in fields)) for name, fields in rules.TEMPLATES.values()
    ]
    assert f"每一格最多 {rules.FIELD_MAX} 字" in DOC.section("文书模板")


def test_lawyer():
    table = kv("社区律师")
    assert table["坐班"] == "、".join(f"周{WEEKDAYS[d]}" for d in rules.LAWYER_WEEKDAYS)
    assert tuple(table["时段"].split("、")) == rules.LAWYER_SLOTS
    assert table["地点"] == rules.LAWYER_PLACE
    assert table["能约"] == f"今天往后 {rules.BOOK_DAYS} 天"
    assert table["状态"].split("、") == list(rules.BOOKING_STATUS.values())
