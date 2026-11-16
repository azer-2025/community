"""docs/rules/opc.md 与 app/rules/opc.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import opc as rules

DOC = RulesDoc("opc")


def number(text: str) -> int:
    return int(re.search(r"\d+", text).group())


def test_fields():
    assert [row[0] for row in DOC.table("手艺分类")] == list(rules.FIELDS.values())


def test_studio_status():
    assert [row[0] for row in DOC.table("主页状态")] == list(rules.STUDIO_STATUS.values())


def test_studio_flow():
    name = rules.STUDIO_STATUS
    assert [tuple(row) for row in DOC.table("主页状态流转")] == [
        (name[a], name[b], who) for (a, b), who in rules.STUDIO_FLOW.items()
    ]


def test_limits():
    table = {row[0]: number(row[1]) for row in DOC.table("主页上限")}
    assert table == {
        "招牌名": rules.NAME_MAX,
        "简介": rules.INTRO_MAX,
        "有空的时间": rules.AVAILABLE_MAX,
        "会做的活": rules.SERVICES_MAX,
        "活儿名称": rules.SERVICE_NAME_MAX,
        "价格说明": rules.SERVICE_PRICE_MAX,
        "标签": rules.TAGS_MAX,
        "单个标签": rules.TAG_MAX,
    }


def test_pinned():
    table = {row[0]: number(row[1]) for row in DOC.table("推荐置顶")}
    assert table == {"同时推荐的手艺人": rules.PINNED_MAX}


def test_course_modes():
    assert [row[0] for row in DOC.table("上课方式")] == list(rules.COURSE_MODES.values())


def test_enroll():
    table = {row[0]: number(row[1]) for row in DOC.table("报名")}
    assert table == {"报名截止": rules.ENROLL_CLOSE_HOURS, "自己取消报名": rules.CANCEL_BEFORE_HOURS}


def test_photos():
    rows = DOC.table("主页照片")
    assert [row[0] for row in rows] == list(rules.PHOTO_KINDS.values())
    assert [number(row[1]) for row in rows] == [1, rules.WORKS_MAX, rules.CERTS_MAX]


def test_photo_and_years_limits():
    table = {row[0]: number(row[1]) for row in DOC.table("照片和年限上限")}
    assert table == {"单张照片": rules.PHOTO_MAX_MB, "从业年限": rules.YEARS_MAX}


def test_scopes():
    assert [row[0] for row in DOC.table("服务范围")] == list(rules.SCOPES.values())
