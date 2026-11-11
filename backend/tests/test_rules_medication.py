"""docs/rules/medication.md 与 app/rules/medication.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import medication as rules
from app.rules.notify import CHANNELS
from app.storage.buckets import BUCKETS

DOC = RulesDoc("medication")


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_consent():
    assert number(DOC.table("第一次使用")[0][1], "") == rules.CONSENT_VERSION
    items = re.findall(r"^\d+\. (.+)$", DOC.section("第一次使用"), re.M)
    assert tuple(items) == rules.CONSENT_ITEMS


def test_scan():
    table = {row[0]: row[1] for row in DOC.table("拍药盒")}
    assert number(table["一次最多"], "张") == rules.SCAN_PHOTOS_MAX
    assert number(table["单张照片"], "MB") == rules.PHOTO_MAX_MB == BUCKETS["medication"].max_mb


def test_confirm():
    table = {row[0]: row[1] for row in DOC.table("确认用法")}
    assert tuple(table["用量单位"].split("、")) == rules.DOSE_UNITS
    assert table["什么时候吃"].split("、") == list(rules.TIMINGS.values())
    assert number(table["一天最多"], "次") == rules.TIMES_PER_DAY_MAX
    assert table["药名"] == f"不超过 {rules.NAME_MAX} 字"


def test_default_times():
    rows = DOC.table("默认提醒时间")
    assert {int(n): tuple(t.split("、")) for n, t in rows} == rules.DEFAULT_TIMES
    assert set(rules.DEFAULT_TIMES) == set(range(1, rules.TIMES_PER_DAY_MAX + 1))
    assert re.findall(r"睡前吃的，提醒时间用 (\d\d:\d\d)", DOC.section("默认提醒时间")) == [rules.BEDTIME]


def test_eval_target():
    assert DOC.table("识别评测")[0][1] == f"{rules.EVAL_TARGET_PERCENT}%"


def test_course():
    table = {row[0]: row[1] for row in DOC.table("吃多久")}
    assert table["可选"].split("、") == list(rules.COURSES.values())
    assert table["吃到某一天"] == f"最远 {rules.COURSE_DAYS_MAX} 天后"


def test_interactions():
    table = {row[0]: row[1] for row in DOC.table("配伍提醒")}
    assert tuple(table["不拿来比的用法"].split("、")) == rules.LOCAL_ROUTES
    assert number(table["配伍知识"].removeprefix("至少 "), "条") == rules.INTERACTIONS_MIN
    assert table["检索命中"] == f"标准答案排在前 {rules.INTERACTION_TOP} 条"
    assert table["检索命中比例"] == f"{rules.INTERACTION_HIT_PERCENT}%"


def test_remind():
    table = {row[0]: row[1] for row in DOC.table("到点提醒")}
    assert table["到点发"].split("、") == channel_names(rules.REMIND_CHANNELS)
    assert table["打电话"] == f"发了消息 {rules.CALL_AFTER_MINUTES} 分钟没点「{rules.CALL_KEYS['1']}」"
    assert table["再打一次"] == f"按 2 或没接，{rules.CALL_RETRY_MINUTES} 分钟后"
    assert number(table["最多打"], "次") == rules.CALL_MAX
    assert table["不打电话"] == f"{rules.QUIET_START}～{rules.QUIET_END}"
    assert table["晚了还补发"] == f"到点后 {rules.REMIND_LATE_MAX_MINUTES} 分钟内"
    assert table["记「没吃」"] == f"到点后 {rules.MISSED_AFTER_MINUTES} 分钟还没记吃了"
    text = DOC.section("到点提醒")
    assert "打够了不再打" in text and "22:00 到早上 7:00" in text


def test_take():
    table = {row[0]: row[1] for row in DOC.table("服药打卡")}
    assert {k.removeprefix("电话按 "): v for k, v in table.items()} == rules.CALL_KEYS
    text = DOC.section("服药打卡")
    assert "「家人帮着记」" in text and rules.TAKE_METHODS["family"] == "家人帮着记"
    assert f"{rules.CALL_RETRY_MINUTES} 分钟后再打一次，最多打 {rules.CALL_MAX} 次" in text


def channel_names(channels) -> list[str]:
    return [{"wechat": "公众号消息"}.get(c, CHANNELS[c]) for c in channels]


def test_family():
    table = {row[0]: row[1] for row in DOC.table("漏吃告诉家属")}
    assert number(table["连着没吃"], "次") == rules.MISSED_STREAK
    assert table["绑定过的家属"].split("、") == channel_names(rules.FAMILY_CHANNELS)
    assert table["没绑定的家属"].split("、") == channel_names(rules.FAMILY_UNBOUND_CHANNELS)
    assert f"最近连着 {rules.MISSED_STREAK} 次没吃就告诉家属" in DOC.section("漏吃告诉家属")


def test_call_names():
    rows = DOC.table("电话里的称呼")
    assert tuple((number(a.removesuffix("及以上"), "岁"), f, m) for a, f, m in rows) == rules.CALL_NAMES
    text = DOC.section("电话里的称呼")
    assert f"按 {rules.CALL_NAME_UNKNOWN_AGE} 岁算" in text and f"不超过 {rules.CALL_NAME_MAX} 个字" in text


def test_voice():
    table = {row[0]: row[1] for row in DOC.table("电话里的念法")}
    assert int(table["语速"]) == rules.VOICE_SPEECH_RATE
    assert number(table["念几遍"], "遍") == rules.VOICE_PLAY_COUNT
    assert number(table["每句不超过"], "字") == rules.VOICE_SENTENCE_MAX
    assert table["不知道年龄"] == f"按 {rules.CALL_NAME_UNKNOWN_AGE} 岁"


def test_refill():
    table = {row[0]: row[1] for row in DOC.table("续药提醒")}
    assert table["还能吃"] == f"{rules.REFILL_DAYS} 天及以下时提醒"
    assert table["每天检查"] == rules.REFILL_AT
    assert table["发"].split("、") == channel_names(rules.REFILL_CHANNELS)


def test_dialog_eval():
    table = {row[0]: row[1] for row in DOC.table("对话评测")}
    assert number(table["场景"], "个") == rules.DIALOG_CASES
    assert table["通过比例"] == f"{rules.DIALOG_PASS_PERCENT}%"
