"""docs/rules/eldercare.md 与 app/rules/eldercare.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc, duration

from app.rules import eldercare as rules

DOC = RulesDoc("eldercare")


def test_sos_escalation():
    match = re.search(r"(\d+\s*(?:秒|分钟))内未确认升级到值班", DOC.section("银发守护"))
    assert match, "银发守护一节缺少「N 秒内未确认升级到值班」"
    assert duration(match.group(1)) == rules.SOS_ESCALATE_AFTER


def test_alert_outcomes():
    match = re.search(r"选结果（([^）]+)）", DOC.section("银发守护"))
    assert match, "银发守护一节缺少处置结果列表"
    assert [s.strip() for s in match.group(1).split("/")] == rules.ALERT_OUTCOMES
