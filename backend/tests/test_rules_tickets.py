"""docs/rules/tickets.md 与 app/rules/tickets.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc, duration

from app.rules import tickets as rules

DOC = RulesDoc("tickets")


def test_categories():
    assert {row[0]: row[1] for row in DOC.table("报修分类与派单技能")} == rules.CATEGORIES


def test_urgency_and_limits():
    rows = DOC.table("紧急度与处理时限")
    names = {v: k for k, v in rules.URGENCY.items()}
    assert {row[0] for row in rows} == set(names), "紧急度名称不一致"
    assert {names[row[0]]: duration(row[2]) for row in rows} == rules.URGENCY_LIMIT


def test_accept_timeout():
    match = re.search(r"师傅未接单\s*(\d+\s*(?:秒|分钟|小时))\s*自动改派", DOC.section("紧急度与处理时限"))
    assert match, f"{DOC.name} 缺少「师傅未接单 N 分钟自动改派」"
    assert duration(match.group(1)) == rules.ACCEPT_TIMEOUT


def test_ticket_status_flow():
    match = re.search(r"`([^`]+)`", DOC.section("工单状态"))
    assert match, "工单状态一节缺少 `待派单 → … → 已完成` 流程"
    flow = [s.strip() for s in match.group(1).split("→")]
    main_line = [rules.TICKET_STATUS[k] for k in rules.TICKET_STATUS if k != "closed"]
    assert flow == main_line
    assert rules.TICKET_STATUS["closed"] == "已关闭"
