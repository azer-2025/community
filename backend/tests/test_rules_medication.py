"""docs/rules/medication.md 与 app/rules/medication.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import medication as rules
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
