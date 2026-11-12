"""docs/rules/companion.md 与 app/rules/companion.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import companion as rules
from app.rules.notify import CHANNELS
from app.storage.buckets import BUCKETS

DOC = RulesDoc("companion")


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(?:最近 )?(\d+)\s*{unit}(?:内)?", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_chat():
    table = {row[0]: row[1] for row in DOC.table("陪伴聊天")}
    assert number(table["一句最多"], "字") == rules.CHAT_TEXT_MAX
    assert number(table["带上下文"], "句") == rules.HISTORY_TURNS
    assert number(table["按住说话最长"], "秒") == rules.VOICE_SECONDS_MAX
    assert number(table["一段录音最大"], "MB") == rules.VOICE_MB_MAX == BUCKETS["companion"].max_mb
    assert tuple(table["录音格式"].split("、")) == rules.AUDIO_TYPES == tuple(rules.AUDIO_SUFFIX)


def test_mood():
    table = {row[0]: row[1] for row in DOC.table("情绪打标")}
    assert table["情绪"].split("、") == list(rules.MOODS.values())
    assert table["算低落的"].split("、") == [rules.MOODS[m] for m in rules.LOW_MOODS]
    assert number(table["连着低落"], "句") == rules.LOW_STREAK
    assert number(table["不重复提醒"], "小时") == rules.ALERT_GAP_HOURS
    assert table["告诉家属"].split("、") == [CHANNELS[c] for c in rules.FAMILY_CHANNELS]
    assert number(table["情绪周报"], "天") == rules.REPORT_DAYS
    assert f"最近连着 {rules.LOW_STREAK} 句" in DOC.section("情绪打标")


def test_paper():
    table = {row[0]: row[1] for row in DOC.table("读报")}
    assert number(table["社区通知"], "条") == rules.PAPER_NOTICES
    assert number(table["生活常识"], "条") == rules.PAPER_TIPS


def test_messages():
    table = {row[0]: row[1] for row in DOC.table("子女留言")}
    assert number(table["文字最多"], "字") == rules.MESSAGE_TEXT_MAX
    assert number(table["老人这边显示"], "天") == rules.MESSAGE_KEEP_DAYS
