"""docs/rules/notify.md 与 app/rules/notify.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import notify as rules

DOC = RulesDoc("notify")


def test_channels():
    rows = DOC.table("渠道")
    assert {r[1]: r[0] for r in rows} == rules.CHANNELS
    for name, code, cost in rows:
        m = re.fullmatch(r"(\d+) 分", cost)
        assert m, f"看不懂「{cost}」"
        assert int(m.group(1)) == rules.COST_FEN[code], name


def test_results():
    assert {r[1]: r[0] for r in DOC.table("发送结果")} == rules.RESULTS


def test_targets():
    assert {r[1]: r[0] for r in DOC.table("收件人")} == rules.TARGETS


def test_providers():
    """真发通道那张表：代码里的服务商和文档写的一一对应（D-236）。"""
    assert {r[1] for r in DOC.table("真发通道")} == set(rules.PROVIDERS)
