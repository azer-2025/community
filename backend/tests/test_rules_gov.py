"""docs/rules/gov.md 与 app/rules/gov.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import gov as rules
from app.rules.staff import ROLES
from app.storage.buckets import BUCKETS

DOC = RulesDoc("gov")


def number(text: str, unit: str) -> int:
    match = re.search(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应含「数字 {unit}」"
    return int(match.group(1))


def listed(section: str, label: str) -> list[str]:
    match = re.search(rf"^{label}：(.+)$", DOC.section(section), re.M)
    assert match, f"{DOC.name}「{section}」缺少「{label}：」一行"
    return match.group(1).split("、")


def test_report():
    table = {row[0]: row[1] for row in DOC.table("随手拍报事")}
    assert table["一句话描述"] == f"{rules.TEXT_MIN}～{rules.TEXT_MAX} 字"
    assert number(table["照片"], "张") == rules.PHOTOS_MAX
    assert number(table["单张照片"], "MB") == rules.PHOTO_MAX_MB == BUCKETS["gov"].max_mb
    assert table["地点说明"] == f"不超过 {rules.PLACE_MAX} 字"
    assert table["处理说明"] == f"不超过 {rules.NOTE_MAX} 字"
    assert number(table["受理时限"], "小时") == rules.ACCEPT_WITHIN_HOURS
    assert table["楼栋"] == f"1～{rules.BUILDING_COUNT} 栋"
    assert listed("随手拍报事", "分类") == list(rules.CATEGORIES.values())
    assert DOC.section("随手拍报事").count("常用地点：" + "、".join(rules.PLACES)) == 1


def test_flow():
    rows = DOC.table("报事进度")
    by_label = {v: k for k, v in rules.STATUSES.items()}
    assert [r[0] for r in rows] == list(rules.STATUSES.values())
    for label, nxt in rows:
        expect = rules.FLOW[by_label[label]]
        got = () if nxt == "—" else tuple(by_label[x] for x in nxt.split("、"))
        assert got == expect, label
    roles = "、".join(ROLES[r] for r in rules.HANDLER_ROLES)
    assert f"后台工作人员做：{roles}" in DOC.section("报事进度")
    assert f"最多 {rules.PHOTOS_MAX} 张" in DOC.section("报事进度")
    assert f"最多 {rules.PUBLIC_LIST_MAX} 条" in DOC.section("大家报的")


def test_notices():
    table = {row[0]: row[1] for row in DOC.table("社区公告")}
    assert number(table["新标记"], "天") == rules.NOTICE_NEW_DAYS
    assert number(table["置顶"], "条") == rules.PINNED_MAX
    assert number(table["首页公告"], "条") == rules.HOME_NOTICES


def test_policy():
    table = {row[0]: row[1] for row in DOC.table("政策问答")}
    assert table["问题"] == f"不超过 {rules.QUESTION_MAX} 字"
    assert number(table["相关政策"], "条") == rules.POLICY_CARDS_MAX
    text = DOC.section("政策问答")
    assert f"「{rules.DISCLAIMER}」" in text and f"「{rules.AI_DOWN}」" in text
    assert tuple(listed("政策问答", "常见问题")) == rules.QUICK_QUESTIONS


def test_volunteer():
    table = {row[0]: row[1] for row in DOC.table("志愿服务")}
    assert number(table["取消报名"], "小时") == rules.CANCEL_BEFORE_HOURS
    assert number(table["首页活动"], "个") == rules.HOME_VOLUNTEER
    assert listed("志愿服务", "活动类别") == list(rules.VOLUNTEER_KINDS.values())
    levels = tuple((number(h, "小时"), name) for name, h in DOC.table("志愿者等级"))
    assert levels == rules.LEVELS
    badges = []
    for name, how in DOC.table("志愿徽章"):
        m = re.fullmatch(r"参加 (\d+) 次(.+)", how)
        assert m, how
        kind = "" if m.group(2) == "志愿活动" else {v: k for k, v in rules.VOLUNTEER_KINDS.items()}[m.group(2)]
        badges.append((name, kind, int(m.group(1))))
    assert badges == [(b[1], b[2], b[3]) for b in rules.BADGES]
