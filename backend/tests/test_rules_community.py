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
