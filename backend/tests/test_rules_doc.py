"""docs/rules.md（给人看）与 app/rules.py（代码用）必须一致；改规则两边同一个 PR 一起改，否则这里失败。"""

import re
from datetime import timedelta
from pathlib import Path

from app import rules

DOC = (Path(__file__).resolve().parents[2] / "docs" / "rules.md").read_text(encoding="utf-8")
UNITS = {"秒": "seconds", "分钟": "minutes", "小时": "hours", "天": "days"}


def section(title: str) -> str:
    match = re.search(rf"^## {re.escape(title)}\n(.*?)(?=^## |\Z)", DOC, re.S | re.M)
    assert match, f"docs/rules.md 缺少「## {title}」一节"
    return match.group(1)


def table(title: str) -> list[list[str]]:
    """一节里第一张表的数据行（去掉表头和分隔行）。"""
    lines = [ln for ln in section(title).splitlines() if ln.startswith("|")]
    return [[c.strip() for c in ln.strip("|").split("|")] for ln in lines[2:]]


def duration(text: str) -> timedelta:
    match = re.fullmatch(r"(\d+)\s*(秒|分钟|小时|天)", text.strip())
    assert match, f"看不懂的时长：{text!r}"
    return timedelta(**{UNITS[match.group(2)]: int(match.group(1))})


def test_categories():
    assert {row[0]: row[1] for row in table("报修分类与派单技能")} == rules.CATEGORIES


def test_urgency_and_limits():
    rows = table("紧急度与处理时限")
    names = {v: k for k, v in rules.URGENCY.items()}
    assert {row[0] for row in rows} == set(names), "紧急度名称不一致"
    assert {names[row[0]]: duration(row[2]) for row in rows} == rules.URGENCY_LIMIT


def test_accept_timeout():
    match = re.search(r"师傅未接单\s*(\d+\s*(?:秒|分钟|小时))\s*自动改派", section("紧急度与处理时限"))
    assert match, "docs/rules.md 缺少「师傅未接单 N 分钟自动改派」"
    assert duration(match.group(1)) == rules.ACCEPT_TIMEOUT


def test_ticket_status_flow():
    match = re.search(r"`([^`]+)`", section("工单状态"))
    assert match, "工单状态一节缺少 `待派单 → … → 已完成` 流程"
    flow = [s.strip() for s in match.group(1).split("→")]
    main_line = [rules.TICKET_STATUS[k] for k in rules.TICKET_STATUS if k != "closed"]
    assert flow == main_line
    assert rules.TICKET_STATUS["closed"] == "已关闭"


def test_sos_escalation():
    match = re.search(r"(\d+\s*(?:秒|分钟))内未确认升级到值班", section("银发守护"))
    assert match, "银发守护一节缺少「N 秒内未确认升级到值班」"
    assert duration(match.group(1)) == rules.SOS_ESCALATE_AFTER


def test_alert_outcomes():
    match = re.search(r"选结果（([^）]+)）", section("银发守护"))
    assert match, "银发守护一节缺少处置结果列表"
    assert [s.strip() for s in match.group(1).split("/")] == rules.ALERT_OUTCOMES
