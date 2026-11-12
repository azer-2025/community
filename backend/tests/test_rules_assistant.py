"""docs/rules/assistant.md 与 app/rules/assistant.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import assistant as rules
from app.rules.notify import CHANNELS

DOC = RulesDoc("assistant")


def test_kinds():
    assert [row[0] for row in DOC.table("事项")] == list(rules.KINDS.values())
    table = {row[0]: row[1] for row in DOC.table("长度")}
    assert table["标题"] == f"不超过 {rules.TITLE_MAX} 字"
    assert table["备注"] == f"不超过 {rules.NOTE_MAX} 字"
    assert table["日历一次最多查"] == f"{rules.RANGE_DAYS_MAX} 天"


def test_say():
    assert DOC.table("一句话建事项")[0][1] == f"不超过 {rules.SAY_MAX} 字"


def test_remind_before():
    assert {int(m): name for m, name in DOC.table("提前提醒")} == rules.REMIND_BEFORE
    names = {v: k for k, v in rules.KINDS.items()}
    assert {names[k]: int(m) for k, m in DOC.table("默认提前")} == rules.DEFAULT_REMIND_BEFORE
    assert set(rules.DEFAULT_REMIND_BEFORE.values()) <= set(rules.REMIND_BEFORE)


def test_remind():
    table = {row[0]: row[1] for row in DOC.table("到点提醒")}
    assert table["发"].split("、") == [CHANNELS[c] for c in rules.REMIND_CHANNELS]
    assert table["多久看一次"] == f"{rules.REMIND_EVERY_MINUTES} 分钟"
    assert table["晚了还补发"] == f"到点后 {rules.REMIND_LATE_MAX_MINUTES} 分钟内"


def test_drafts():
    table = {row[0]: row[1] for row in DOC.table("起草")}
    assert table["类型"].split("、") == list(rules.DRAFT_KINDS.values())
    assert table["场景"].split("、") == list(rules.DRAFT_SCENES.values())
    assert table["语气"].split("、") == list(rules.DRAFT_TONES.values())
    assert table["要点"] == f"不超过 {rules.POINTS_MAX} 字"
