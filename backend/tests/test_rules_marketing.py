"""docs/rules/marketing.md 与 app/rules/marketing.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import marketing as rules

DOC = RulesDoc("marketing")


def test_channels_and_status():
    assert {row[0]: row[1] for row in DOC.table("渠道")} == rules.CHANNELS
    assert {row[0]: row[1] for row in DOC.table("状态")} == rules.STATUS


def test_generate():
    table = {row[0]: row[1] for row in DOC.table("生成")}
    assert tuple(table["风格"].split("、")) == rules.TONES
    assert int(table["一次出几稿"]) == rules.DRAFTS_PER_RUN
    assert int(table["「这次推」「卖点」字数"]) == rules.BRIEF_MAX


def test_banned():
    assert {row[0]: tuple(row[1].split("、")) for row in DOC.table("违禁词")} == rules.BANNED
    assert tuple(row[0] for row in DOC.table("不算违禁的说法")) == rules.ALLOWED
