"""docs/rules/album.md 与 app/rules/album.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import album as rules
from app.storage.buckets import BUCKETS

DOC = RulesDoc("album")


def rows(title: str) -> dict[str, str]:
    return {row[0]: row[1] for row in DOC.table(title)}


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_space_and_upload():
    table = rows("空间与上传")
    assert number(table["每户空间"], "GB") * rules.GB == rules.QUOTA_BYTES
    assert number(table["空间提醒"].removeprefix("用到 "), "%") == rules.QUOTA_WARN_PERCENT
    assert number(table["单张照片"], "MB") == rules.PHOTO_MAX_MB
    assert number(table["一次最多选"], "张") == rules.UPLOAD_BATCH_MAX
    assert table["照片格式"].split("、") == list(rules.PHOTO_TYPES.values())


def test_timeline():
    table = rows("拍摄时间与时间线")
    assert number(table["缩略图短边"], "像素") == rules.THUMB_SHORT_SIDE
    assert number(table["时间线每次加载"], "张") == rules.PAGE_SIZE


def test_bucket_matches_rules():
    """对象存储 album 桶的单张上限和类型要和规则一致：桶在存储端拦，规则在申请时拦。"""
    bucket = BUCKETS["album"]
    assert bucket.max_mb == rules.PHOTO_MAX_MB
    assert set(bucket.kinds) == set(rules.PHOTO_TYPES)
