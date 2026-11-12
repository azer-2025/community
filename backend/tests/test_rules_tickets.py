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


def _items(text: str) -> list[str]:
    return [s.strip() for s in text.split(" / ")]


def _found(pattern: str, section: str) -> re.Match:
    match = re.search(pattern, DOC.section(section))
    assert match, f"{DOC.name}「{section}」一节缺少与 {pattern!r} 对应的一句"
    return match


def _status_changes(who: str) -> set[tuple[str, str]]:
    """「工单状态」表里「谁来做」含 who 的行，展开成 (原状态, 新状态)。"""
    codes = {v: k for k, v in rules.TICKET_STATUS.items()}
    changes = set()
    for change, actors, _ in DOC.table("工单状态"):
        if who not in actors:
            continue
        sources, _, target = change.partition("→")
        for source in _items(sources):
            changes.add((codes[source], codes[target.strip()]))
    return changes


def test_admin_transitions():
    expected = {(s, t) for s, targets in rules.TICKET_TRANSITIONS.items() for t in targets}
    assert _status_changes("后台") == expected, "「工单状态」表里写了「后台」的行与 TICKET_TRANSITIONS 不一致"


def test_resident_cancel():
    assert _status_changes("居民取消") == {(s, "closed") for s in rules.RESIDENT_CANCELABLE}
    reasons = _found(r"取消原因（选一个）：(.+?)。", "居民取消、退回与催单").group(1)
    assert _items(reasons) == rules.CANCEL_REASONS


def test_return_reasons_and_urge_interval():
    reasons = _found(r"「还没修好」原因（选一个）：(.+?)。", "居民取消、退回与催单").group(1)
    assert _items(reasons) == rules.RETURN_REASONS
    interval = _found(r"同一张单\s*(\d+\s*(?:分钟|小时))内只能催一次", "居民取消、退回与催单").group(1)
    assert duration(interval) == rules.URGE_INTERVAL


def test_auto_done_and_complete_photos():
    assert duration(_found(r"居民\s*(\d+\s*小时)没确认自动完成", "工单状态").group(1)) == rules.AUTO_DONE_AFTER
    assert int(_found(r"至少\s*(\d+)\s*张照片", "工单状态").group(1)) == rules.COMPLETE_MIN_PHOTOS


def test_due_soon_and_default_urgency():
    num, den = _found(r"不足时限的\s*(\d+)/(\d+)", "紧急度与处理时限").groups()
    assert int(num) / int(den) == rules.DUE_SOON_RATIO
    name = _found(r"判断不了时按「(.+?)」建单", "紧急度与处理时限").group(1)
    assert name == rules.URGENCY[rules.DEFAULT_URGENCY]


def test_reject_reasons():
    assert _items(_found(r"拒单必须选原因（([^）]+)）", "派单").group(1)) == rules.REJECT_REASONS


def test_rating():
    assert duration(_found(r"完成后\s*(\d+\s*天)内可以评价", "评价").group(1)) == rules.RATE_WITHIN
    good_min, good = _found(r"(\d+)\s*星及以上算好评，可选标签：(.+?)。", "评价").groups()
    bad_max, bad = _found(r"(\d+)\s*星及以下可选标签：(.+?)。", "评价").groups()
    assert int(good_min) == rules.GOOD_RATING_MIN == int(bad_max) + 1
    assert _items(good) == rules.GOOD_TAGS
    assert _items(bad) == rules.BAD_TAGS


def test_repair_photos():
    from app.services import photos
    from app.storage.buckets import BUCKETS
    from app.storage.kinds import KINDS

    table = {row[0]: row[1] for row in DOC.table("报修照片")}
    bucket = BUCKETS["tickets"]
    assert table["一次报修最多带"] == f"{rules.REPAIR_PHOTOS_MAX} 张"
    assert table["单张不超过"] == f"{bucket.max_mb} MB"
    assert table["格式"].split("、") == [KINDS[k].label for k in bucket.kinds]
    assert table["存的大图长边"] == f"{photos.LARGE_SIDE} 像素"
    assert table["缩略图长边"] == f"{photos.THUMB_SIDE} 像素"
    assert duration(table["看照片的链接有效"]) == rules.PHOTO_LINK_TTL
