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


# ---- W4～W5（D-120） ----


def test_trash():
    assert number(rows("回收站")["保留"], "天") == rules.TRASH_KEEP_DAYS


def test_fix():
    table = rows("修复与上色")
    assert table["能做的"].split("、") == list(rules.FIX_KINDS.values())
    assert number(table["每户每月免费"], "次") == rules.FIX_MONTHLY_FREE
    assert number(table["超出后每次"], "元") * 100 == rules.FIX_PRICE_FEN
    text = DOC.section("修复与上色")
    assert f"短边不到 {rules.RESTORE_UPSCALE_BELOW} 像素" in text
    assert f"{rules.FIX_INPUT_MIN}～{rules.FIX_INPUT_MAX} 像素" in text


def test_search():
    table = rows("智能搜索")
    assert number(table["一句话最多"], "个字") == rules.SEARCH_QUERY_MAX
    assert number(table["一次最多给"], "张") == rules.SEARCH_RESULTS_MAX
    for name, when in rows("搜索的节日").items():
        day, before, after = rules.FESTIVALS[name]
        if day == "农历":
            assert re.fullmatch(rf"农历\S+前 {before} 天到后 {after} 天", when), when
        else:
            month, dom = (int(x) for x in day.split("-"))
            assert when.startswith(f"{month} 月 {dom} 日") and f"后 {after} 天" in when
            assert before == 0 or f"前 {before} 天" in when
    assert list(rows("搜索的节日")) == list(rules.FESTIVALS)
    lunar = {int(r[0]): (r[1], r[2]) for r in DOC.table("农历节日日期")}

    def md(text: str) -> str:
        m, d = re.fullmatch(r"(\d+) 月 (\d+) 日", text).groups()
        return f"{int(m):02d}-{int(d):02d}"

    assert {y: (md(a), md(b)) for y, (a, b) in lunar.items()} == rules.LUNAR_DATES


def test_video_and_share():
    table = rows("回忆视频")
    assert number(table["时长"], "秒") == rules.VIDEO_SECONDS
    assert table["用几张照片"] == f"{rules.VIDEO_PHOTOS_MIN}～{rules.VIDEO_PHOTOS_MAX} 张"
    assert table["画面"] == f"{rules.VIDEO_WIDTH}×{rules.VIDEO_HEIGHT}"
    assert number(table["标题"].removeprefix("不超过 "), "个字") == rules.VIDEO_TITLE_MAX
    assert table["配乐"].split("、") == list(rules.MUSIC.values())
    assert number(rows("视频分享")["分享链接有效期"], "天") == rules.SHARE_DAYS


def test_export():
    assert number(rows("打包导出")["打好的包保留"], "天") == rules.EXPORT_KEEP_DAYS


def test_collections_and_stories():
    collections = DOC.section("具名家庭共享相册（D-238）")
    assert f"邀请 {rules.COLLECTION_INVITE_HOURS} 小时内可接受一次" in collections
    assert f"每本最多 {rules.COLLECTION_MAX_PHOTOS} 张可见照片" in collections
    assert f"最多初选 {rules.COLLECTION_DRAFT_MAX} 张" in collections
    assert f"链接 {rules.SHARE_DAYS} 天有效" in collections
    stories = DOC.section("照片语音故事（#192）")
    assert f"录音最多 {rules.STORY_MAX_SECONDS} 秒" in stories
    assert f"上传不超过 {rules.STORY_MAX_MB} MB" in stories
    story_bucket = BUCKETS["album_story"]
    assert story_bucket.max_mb == rules.STORY_MAX_MB
    assert story_bucket.kinds == ("audio/mpeg",)
