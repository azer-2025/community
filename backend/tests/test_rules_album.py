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


def test_face():
    assert number(DOC.table("人物识别")[0][1], "") == rules.FACE_CONSENT_VERSION
    items = re.findall(r"^\d+\. (.+)$", DOC.section("人物识别"), re.M)
    assert tuple(items) == rules.FACE_CONSENT_ITEMS
    who = rows("人物识别")["谁能开启和关闭"]
    assert who == f"业主组的{rules.FACE_MANAGERS['owner']}、租户组的{rules.FACE_MANAGERS['tenant']}"
    table = rows("人物识别的参数")
    assert number(table["识别用的照片长边"], "像素") == rules.FACE_ANALYZE_SIDE
    assert float(table["人脸置信度"].removeprefix("不低于 ")) == rules.FACE_MIN_SCORE
    assert number(table["人脸最小"], "像素") == rules.FACE_MIN_PX
    assert float(table["算同一个人的相似度"].removeprefix("不低于 ")) == rules.FACE_SAME
    assert rules.FACE_TOP == 3 and "最像的三张脸" in DOC.section("人物识别的参数")


def test_person_name():
    assert f"不超过 {rules.PERSON_NAME_MAX} 个字" in DOC.section("人物命名与合并")


def test_scene_tags():
    table = rows("场景标签")
    assert tuple(table["场景标签"].split("、")) == rules.SCENE_TAGS
    assert number(table["每张最多"], "个") == rules.TAGS_PER_PHOTO
    assert number(table["看图用的照片长边"], "像素") == rules.TAG_IMAGE_SIDE
