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


def test_timing_and_parent_control():
    text = DOC.section("使用时长")
    beat, gap = _found(r"每 (\d+) 秒报一次，两次间隔超过 (\d+) 秒", text)
    assert (int(beat), int(gap)) == (rules.BEAT_SECONDS, rules.BEAT_GAP)
    (step,) = _found(rf"按 {DURATION}一档，只能在", text)
    assert duration(step) == rules.WINDOW_STEP
    start, end = _found(r"只能在早上 (\d{1,2}:\d{2}) 到晚上 (\d{1,2}:\d{2}) 之间", text)
    assert (time.fromisoformat(start.zfill(5)), time.fromisoformat(end.zfill(5))) == (
        rules.QUIET_END,
        rules.QUIET_START,
    )
    choices, most = _found(rf"一次加 ([\d、或 ]+?) 分钟，一天最多加 {DURATION}", text)
    assert tuple(int(x) for x in re.split("、|或", choices.replace(" ", "")) if x) == rules.EXTRA_CHOICES
    assert duration(most) == rules.EXTRA_MAX
    for line in (rules.LOCK_TEXT, rules.QUIET_TEXT, rules.WINDOW_TEXT):
        assert f"「{line}」" in text


def test_tutoring():
    table = {row[0]: row[1] for row in DOC.table("讲题")}
    assert tuple(table["科目"].split("、")) == rules.SUBJECTS
    assert table["孩子一次说的话"] == f"不超过 {rules.MESSAGE_MAX} 字"
    assert table["打字问一道题"] == f"不超过 {rules.QUESTION_TEXT_MAX} 字"
    assert table["一道题最多说"] == f"{rules.TURNS_MAX} 句"
    assert table["举一反三一次出"] == f"{rules.SIMILAR_COUNT} 道"


def test_content_safety():
    table = {row[0]: tuple(row[1].split("、")) for row in DOC.table("内容安全")}
    assert table == rules.BLOCKED
    text = DOC.section("内容安全")
    (words,) = _found(r"孩子说了(.+?)，照常交给成长伙伴回应", text)
    assert tuple(words.replace("和", "、").split("、")) == rules.HELP_WORDS
    assert f"「{rules.BLOCK_REPLY}」" in text


def test_report_and_purge_time():
    weekdays = "一二三四五六日"
    day, at = _found(r"每周(.) (\d{1,2}:\d{2}) 出这一周", DOC.section("家长能看到什么"))
    assert (weekdays.index(day), at.zfill(5)) == (rules.REPORT_WEEKDAY, rules.REPORT_AT)
    (purge_at,) = _found(r"每天 (\d{1,2}:\d{2}) 从对象存储删照片", DOC.section("数据保存"))
    assert purge_at.zfill(5) == rules.PURGE_AT
