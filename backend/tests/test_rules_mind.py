"""docs/rules/mind.md 与 app/rules/mind.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import mind as rules

DOC = RulesDoc("mind")


def kv(title: str) -> dict[str, str]:
    return {row[0]: row[1] for row in DOC.table(title)}


def test_chat():
    table = kv("倾诉")
    assert table["一句最多"] == f"{rules.CHAT_TEXT_MAX} 字"
    assert table["带上下文"] == f"最近 {rules.HISTORY_TURNS} 句"


def tables(title: str) -> list[list[list[str]]]:
    """一节里的每张表（去掉表头和分隔行）。"""
    out: list[list[list[str]]] = []
    block: list[str] = []
    for ln in [*DOC.section(title).splitlines(), ""]:
        if ln.startswith("|"):
            block.append(ln)
        elif block:
            out.append([[c.strip() for c in row.strip("|").split("|")] for row in block[2:]])
            block = []
    return out


def test_risk():
    risks, hotlines = tables("高风险识别")
    assert [r[0] for r in risks] == list(rules.RISKS.values())
    assert tuple((name, phone) for name, phone in hotlines) == rules.HOTLINES
    words = next(ln for ln in DOC.section("高风险识别").splitlines() if ln.startswith("自杀"))
    assert tuple(words.split("、")) == rules.RISK_WORDS


def test_scales():
    table = kv("量表测评")
    assert table["量表"].split("、") == list(rules.SCALES.values())
    assert tuple(table["选项"].split("、")) == rules.OPTIONS
    assert table["建议转介"] == f"总分 {rules.REFER_FROM} 分及以上"
    assert table["按高风险处理"] == f"PHQ-9 第 {rules.SELF_HARM_ITEM} 题选了「{rules.OPTIONS[0]}」以外的"
    text = DOC.section("量表测评")
    items = re.findall(r"^\d+\. (.+)$", text, re.M)
    assert tuple(items) == rules.PHQ9 + rules.GAD7
    assert set(rules.QUESTIONS) == set(rules.SCALES)


def test_levels():
    names = {v.split(" ")[0]: k for k, v in rules.SCALES.items()}
    got: dict[str, list] = {}
    for scale, score, level in DOC.table("分级"):
        low, high = (int(x) for x in score.split("～"))
        got.setdefault(names[scale], []).append((low, high, level))
    for key, rows in got.items():
        assert tuple((low, level) for low, _, level in rows) == rules.LEVELS[key]
        assert rows[0][1] == len(rules.QUESTIONS[key]) * (len(rules.OPTIONS) - 1)
    assert set(got) == set(rules.LEVELS)


def test_advice():
    assert kv("建议") == rules.ADVICE
    assert {lv for levels in rules.LEVELS.values() for _, lv in levels} == set(rules.ADVICE)


def test_referral():
    table = kv("转专业咨询师")
    assert table["从哪来"].split("、") == list(rules.REFERRAL_FROM.values())
    assert table["状态"].split("、") == list(rules.REFERRAL_STATUS.values())
