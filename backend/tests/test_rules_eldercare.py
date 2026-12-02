"""docs/rules/eldercare.md 与 app/rules/eldercare.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc, duration

from app.rules import eldercare as rules

DOC = RulesDoc("eldercare")


def test_sos_escalation():
    match = re.search(r"(\d+\s*(?:秒|分钟))内未确认升级到值班", DOC.section("银发守护"))
    assert match, "银发守护一节缺少「N 秒内未确认升级到值班」"
    assert duration(match.group(1)) == rules.SOS_ESCALATE_AFTER


def test_alert_outcomes():
    match = re.search(r"选结果（([^）]+)）", DOC.section("银发守护"))
    assert match, "银发守护一节缺少处置结果列表"
    assert [s.strip() for s in match.group(1).split("/")] == rules.ALERT_OUTCOMES


CHANNEL_NAMES = {"站内信": "app", "短信": "sms", "电话": "voice"}


def _channels(text: str) -> tuple[str, ...]:
    return tuple(CHANNEL_NAMES[s.strip()] for s in text.split("+"))


def test_sos_channels_and_acks():
    sec = DOC.section("呼救与跌倒（D-103、D-138）")
    first = re.search(r"第一联系人打([^；]+)；其余联系人([^。]+)。", sec)
    assert first, "呼救与跌倒一节缺少通知渠道"
    assert set(_channels(first.group(1))) == set(rules.SOS_FIRST_CHANNELS)
    assert set(_channels(first.group(2))) == set(rules.SOS_OTHER_CHANNELS)
    for label in rules.ACK_ACTIONS.values():
        assert f"「{label}」" in sec, f"文档缺少家属确认选项「{label}」"
    assert re.search(r"(\d+\s*秒)内没人确认，升级值班", sec).group(1) == "30 秒"
    assert duration("30 秒") == rules.SOS_ESCALATE_AFTER


def test_alert_status_names():
    sec = DOC.section("呼救与跌倒（D-103、D-138）")
    for label in rules.ALERT_STATUS.values():
        assert label in sec, f"文档的告警状态缺少「{label}」"


def test_checkin_stages():
    rows = DOC.table("未报平安")
    assert len(rows) == 3, "未报平安表应有第一段、第二段、升级三行"
    after = [re.search(r"(\d+\s*(?:秒|分钟|小时))", r[1]).group(1) for r in rows]
    assert [duration(x) for x in after] == [
        rules.CHECKIN_REMIND_AFTER,
        rules.CHECKIN_FAMILY_AFTER,
        rules.CHECKIN_ESCALATE_AFTER,
    ]
    assert set(_channels(re.search(r"（([^）]+)）", rows[0][2]).group(1))) == set(rules.CHECKIN_REMIND_CHANNELS)
    assert set(_channels(re.search(r"（([^）]+)）", rows[1][2]).group(1))) == set(rules.CHECKIN_FAMILY_CHANNELS)


def test_away_and_device():
    sec = DOC.section("未报平安")
    assert int(re.search(r"一次最长 (\d+) 天", sec).group(1)) == rules.AWAY_MAX_DAYS
    assert duration(re.search(r"设备 (\d+\s*分钟)没有心跳算离线", sec).group(1)) == rules.DEVICE_OFFLINE_AFTER


def test_manual_checkin_reminder_rules():
    sec = DOC.section("未报平安")
    assert duration(re.search(r"所有家属须等 (\d+\s*分钟)", sec).group(1)) == rules.MANUAL_FAMILY_REMINDER_COOLDOWN
    assert (
        _channels(re.search(r"外部渠道（(.+)二选一）", sec).group(1)) == rules.MANUAL_FAMILY_REMINDER_EXTERNAL_CHANNELS
    )
    assert re.search(r"接到交互外呼后按 `([^`]+)`", sec).group(1) == rules.VOICE_CHECKIN_KEY
    assert duration(re.search(r"外呼发起后 (\d+\s*分钟)", sec).group(1)) == rules.VOICE_CHECKIN_WINDOW
