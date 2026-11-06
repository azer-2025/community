"""docs/rules/office.md 与 app/rules/office.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import office as rules
from app.storage.buckets import BUCKETS

DOC = RulesDoc("office")


def rows(title: str) -> dict[str, str]:
    return {row[0]: row[1] for row in DOC.table(title)}


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_upload():
    table = rows("录音上传")
    assert table["录音格式"].split("、") == [name for _, name in rules.AUDIO_TYPES.values()]
    assert number(table["单个文件"], "MB") == rules.FILE_MAX_MB
    assert number(table["录音最长"], "小时") == rules.MAX_HOURS
    assert number(table["分片大小"], "MB") == rules.PART_MB
    assert number(table["同时传"], "片") == rules.PARALLEL
    assert number(table["分片链接有效"], "分钟") == rules.PART_LINK_MINUTES


def test_transcribe():
    table = rows("转写")
    assert number(table["转写用音频"].removeprefix("单声道 "), "Hz") == rules.SAMPLE_RATE
    match = re.fullmatch(r"(\d+)～(\d+) 人，不填自动判断", table["说话人数"])
    assert match and (int(match[1]), int(match[2])) == (rules.SPEAKERS_MIN, rules.SPEAKERS_MAX)
    assert number(table["会议标题"].removeprefix("不超过 ").removesuffix("，不填用文件名"), "字") == rules.TITLE_MAX


def test_bucket_matches_rules():
    """对象存储 office 桶的上限和类型要和规则一致：桶在存储端拦，规则在申请时拦。"""
    bucket = BUCKETS["office"]
    assert bucket.max_mb == rules.FILE_MAX_MB
    assert set(bucket.kinds) == {content_type for content_type, _ in rules.AUDIO_TYPES.values()}
    assert bucket.browser_upload
    assert rules.PART_MB >= 5  # 存储端要求除最后一片外每片不小于 5 MB
