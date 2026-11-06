"""docs/rules/children.md 与 app/rules/children.py 必须一致；改规则两边同一个 PR 一起改。"""

import re
from datetime import time

from rules_doc import RulesDoc, duration

from app.rules import children as rules

DOC = RulesDoc("children")
DURATION = r"(\d+\s*(?:分钟|小时|天))"


def _found(pattern: str, text: str) -> tuple[str, ...]:
    match = re.search(pattern, text)
    assert match, f"{DOC.name} 里找不到：{pattern}"
    return match.groups()


def test_kids_services():
    assert [row[1].strip("`") for row in DOC.table("儿童能用的服务")] == rules.KIDS_SERVICES


def test_daily_limit():
    text = DOC.section("使用时长")
    (default,) = _found(rf"每天默认 {DURATION}", text)
    low, high = _found(rf"家长可以在 {DURATION}到 {DURATION}之间调", text)
    assert duration(default) == rules.DAILY_LIMIT_DEFAULT
    assert (duration(low), duration(high)) == (rules.DAILY_LIMIT_MIN, rules.DAILY_LIMIT_MAX)
    assert rules.DAILY_LIMIT_MIN <= rules.DAILY_LIMIT_DEFAULT <= rules.DAILY_LIMIT_MAX


def test_rest_reminder():
    (after,) = _found(rf"连续使用 {DURATION}提醒休息", DOC.section("使用时长"))
    assert duration(after) == rules.REST_REMIND_AFTER


def test_quiet_hours():
    start, end = _found(r"(\d{1,2}:\d{2}) 到次日 (\d{1,2}:\d{2}) 不能用", DOC.section("使用时长"))
    assert (time.fromisoformat(start.zfill(5)), time.fromisoformat(end.zfill(5))) == (
        rules.QUIET_START,
        rules.QUIET_END,
    )


def test_photo_keep():
    (keep,) = _found(rf"题目照片保存 {DURATION}", DOC.section("数据保存"))
    assert duration(keep) == rules.PHOTO_KEEP
    (shown,) = _found(rf"照片 {DURATION}后删除", DOC.section("家长能看到什么"))
    assert duration(shown) == rules.PHOTO_KEEP


def test_profile():
    table = {row[0]: row[1] for row in DOC.table("儿童档案")}
    assert table["称呼"].startswith(f"1～{rules.NICKNAME_MAX} 个字")
    assert tuple(table["年级"].split("、")) == rules.GRADES
    (step,) = _found(rf"按 {DURATION}一档调", table["每天时长"])
    assert duration(step) == rules.DAILY_LIMIT_STEP
    assert table["拍题照片"] == f"不超过 {rules.PHOTO_MAX_MB} MB"
