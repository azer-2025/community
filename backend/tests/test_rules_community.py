"""docs/rules/community.md 与 app/rules/community.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import community as rules

DOC = RulesDoc("community")


def number(text: str) -> int:
    return int(re.search(r"\d+", text).group())


def test_topics():
    assert [row[0] for row in DOC.table("帖子话题")] == list(rules.TOPICS.values())


def test_help_kinds():
    assert [row[0] for row in DOC.table("需求分类")] == list(rules.HELP_KINDS.values())


def test_help_status():
    assert [row[0] for row in DOC.table("需求状态")] == list(rules.HELP_STATUS.values())


def test_help_flow():
    name = rules.HELP_STATUS
    assert [tuple(row) for row in DOC.table("需求状态流转")] == [
        (name[a], name[b], who) for (a, b), who in rules.HELP_FLOW.items()
    ]


def test_limits():
    table = {row[0]: number(row[1]) for row in DOC.table("上限")}
    assert table == {
        "标题": rules.TITLE_MAX,
        "正文": rules.BODY_MAX,
        "帖子图片": rules.IMAGES_MAX,
        "需求图片": rules.HELP_IMAGES_MAX,
        "评论": rules.COMMENT_MAX,
        "私信": rules.MESSAGE_MAX,
        "昵称": rules.NICKNAME_MAX,
        "单张照片": rules.PHOTO_MAX_MB,
    }


def test_report():
    table = {row[0]: number(row[1]) for row in DOC.table("举报")}
    assert table["自动隐藏"] == rules.REPORT_HIDE_AT
    assert [row[0] for row in DOC.table("举报理由")] == list(rules.REPORT_REASONS.values())


def test_urgent():
    table = {row[0]: tuple(w.strip() for w in row[1].split("、")) for row in DOC.table("急事转走")}
    assert table == {"报修": rules.URGENT["repair"], "一键呼救": rules.URGENT["sos"]}


def test_thanks_points():
    assert number(DOC.table("感谢积分")[0][1]) == rules.THANKS_POINTS


def test_name_show():
    assert [row[0] for row in DOC.table("名字显示")] == list(rules.NAME_SHOW.values())


def clean(rows):
    return [row[0].strip("`") for row in rows]


def label(rows):
    return [row[1] for row in rows]


def test_event_organizers():
    assert clean(DOC.table("社区活动主办方")) == list(rules.EVENT_ORGANIZERS)
    assert label(DOC.table("社区活动主办方")) == list(rules.EVENT_ORGANIZERS.values())


def test_event_status():
    assert clean(DOC.table("活动状态")) == list(rules.EVENT_STATUS)


def test_signup_status():
    assert clean(DOC.table("报名状态")) == list(rules.SIGNUP_STATUS)


def test_item_status():
    assert clean(DOC.table("闲置物品短借")) == list(rules.ITEM_STATUS)


def test_talent_status():
    assert clean(DOC.table("达人状态")) == list(rules.TALENT_STATUS)


def test_slot_state():
    assert clean(DOC.table("档期")) == list(rules.SLOT_STATE)


def test_talent_order_status():
    assert clean(DOC.table("预约状态")) == list(rules.TALENT_ORDER_STATUS)


def test_slot_hold_minutes():
    assert f"{rules.SLOT_HOLD_MINUTES} 分钟" in DOC.text


def test_activity_sources():
    assert {row[0]: row[1] for row in DOC.table("活动来源")} == rules.ACTIVITY_SOURCES


def test_order_pay_status():
    assert {row[0]: row[1] for row in DOC.table("订单支付")} == rules.ORDER_PAY_STATUS
