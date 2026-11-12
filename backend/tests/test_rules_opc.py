"""docs/rules/opc.md 与 app/rules/opc.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import opc as rules

DOC = RulesDoc("opc")


def number(text: str) -> int:
    return int(re.search(r"\d+", text).group())


def test_fields():
    assert [row[0] for row in DOC.table("主理人领域")] == list(rules.FIELDS.values())


def test_studio_status():
    assert [row[0] for row in DOC.table("入驻状态")] == list(rules.STUDIO_STATUS.values())


def test_studio_flow():
    name = rules.STUDIO_STATUS
    assert [tuple(row) for row in DOC.table("入驻状态流转")] == [
        (name[a], name[b], who) for (a, b), who in rules.STUDIO_FLOW.items()
    ]


def test_limits():
    table = {row[0]: number(row[1]) for row in DOC.table("主页上限")}
    assert table == {
        "工作室名": rules.NAME_MAX,
        "简介": rules.INTRO_MAX,
        "服务": rules.SERVICES_MAX,
        "服务名": rules.SERVICE_NAME_MAX,
        "价格说明": rules.SERVICE_PRICE_MAX,
        "标签": rules.TAGS_MAX,
        "单个标签": rules.TAG_MAX,
    }


def test_space_kinds():
    assert [row[0] for row in DOC.table("共享空间")] == list(rules.SPACE_KINDS.values())


def test_slots():
    assert [tuple(row) for row in DOC.table("预约时段")] == list(rules.SLOTS.values())


def test_booking():
    table = {row[0]: number(row[1]) for row in DOC.table("预约")}
    assert table == {
        "能约多少天内的": rules.BOOK_DAYS,
        "每人同时留着的预约": rules.BOOK_ACTIVE_MAX,
        "开始前多少分钟内不能取消": rules.CANCEL_BEFORE_MIN,
    }


def test_event_kinds():
    assert [row[0] for row in DOC.table("活动类型")] == list(rules.EVENT_KINDS.values())


def test_policy_words():
    words = re.findall(r"「([^」]+)」", DOC.table("扶持政策")[0][0])
    assert tuple(words) == rules.POLICY_WORDS
