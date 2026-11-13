"""docs/rules/security_home.md 与 app/rules/security_home.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc, duration

from app.rules import security_home as rules
from app.rules.tickets import CATEGORIES

DOC = RulesDoc("security_home")


def tables(title: str) -> list[list[list[str]]]:
    out, rows = [], []
    for line in DOC.section(title).splitlines() + [""]:
        if line.startswith("|"):
            rows.append([c.strip() for c in line.strip("|").split("|")])
        elif rows:
            out.append(rows[2:])
            rows = []
    return out


def test_device_types():
    assert {code: name for name, code in DOC.table("设备类型")} == rules.DEVICE_TYPES
    assert re.search(rf"一户最多绑 {rules.DEVICES_MAX} 个设备", DOC.section("设备类型"))


def test_events_and_levels():
    events, levels = tables("事件")
    level_code = {name: code for name, code in levels}
    assert {code: name for name, code in levels} == rules.LEVELS
    got = {
        code: (name, device, level_code[level], push == "推", "" if ticket == "不建" else ticket)
        for name, code, device, level, push, ticket in events
    }
    assert got == rules.EVENT_TYPES
    assert all(t[4] in CATEGORIES for t in rules.EVENT_TYPES.values() if t[4])


def test_status():
    assert {code: name for name, code in DOC.table("事件处理")} == rules.EVENT_STATUS


def test_snapshot_and_dedup():
    table = {row[0]: row[1] for row in DOC.table("截图")}
    assert duration(table["截图保存"]) == rules.SNAPSHOT_KEEP
    assert duration(table["同一设备建工单去重"]) == rules.TICKET_DEDUP
