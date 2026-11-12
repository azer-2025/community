"""docs/rules/health.md 与 app/rules/health.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc, duration

from app.rules import health as rules
from app.rules.notify import CHANNELS
from app.rules.staff import ROLES

DOC = RulesDoc("health")


def kv(title: str) -> dict[str, str]:
    return {row[0]: row[1] for row in DOC.table(title)}


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_disclaimer():
    table = kv("免责")
    assert table["页面顶部"] == rules.PAGE_DISCLAIMER
    assert table["每条 AI 回答下面"] == rules.DISCLAIMER


def test_consent():
    assert number(kv("健康信息同意")["同意版本"], "") == rules.CONSENT_VERSION
    items = re.findall(r"^\d+\. (.+)$", DOC.section("健康信息同意"), re.M)
    assert tuple(items) == rules.CONSENT_ITEMS


def test_emergency():
    rows = DOC.table("危急症状")
    got = {code: (title, advice, tuple(words.split("、"))) for code, title, advice, words in rows}
    assert got == rules.EMERGENCY
    para = next(p for p in DOC.section("危急症状").split("\n\n") if "紧挨着" in p)
    negations = re.findall(r"「(.+?)」", para)
    assert tuple(negations) == rules.NEGATIONS
    assert f"拨打 {rules.EMERGENCY_PHONE}" in DOC.section("危急症状")


def channel_names(channels: tuple[str, ...]) -> str:
    return "、".join(CHANNELS[c] for c in channels)


def test_family_notice():
    table = kv("危急时通知家属")
    assert table["绑定了居民端的家属"] == channel_names(rules.FAMILY_CHANNELS)
    assert table["没绑定的家属"] == channel_names(rules.FAMILY_UNBOUND_CHANNELS)
    assert duration(table["多久内只通知一次"]) == rules.FAMILY_GAP


def test_levels_and_scope():
    assert dict(DOC.table("分诊建议")) == rules.LEVELS
    table = kv("导诊范围")
    assert tuple(table["本中心科室"].split("、")) == rules.DEPTS
    assert number(table["一句话最多"], "字") == rules.TEXT_MAX
    assert number(table["第几句必须给建议"], "") == rules.TURNS_MAX


def test_summary():
    assert dict(DOC.table("问诊摘要")) == rules.SUMMARY_FIELDS
    assert f"「{rules.SUMMARY_MISSING}」" in DOC.section("问诊摘要")


def test_booking():
    table = kv("预约")
    assert number(table["每个号"], "分钟") == rules.SLOT_MINUTES
    assert number(table["每个号几人"], "人") == rules.SLOT_CAPACITY
    for half, name in rules.HALF_NAMES.items():
        assert tuple(table[name].split("～")) == rules.HALF_DAYS[half]
    assert number(table["能约几天内"], "天") == rules.BOOK_DAYS
    assert duration(table["最早约"].removesuffix("以后的号")) == rules.BOOK_LEAD
    assert duration(table["中心确认"].removeprefix("工作时间 ").removesuffix("内")) == rules.CONFIRM_WITHIN
    assert duration(table["居民自己取消"].removeprefix("就诊前 ").removesuffix("以外")) == rules.CANCEL_BEFORE
    assert table["备注"] == f"不超过 {rules.NOTE_MAX} 字"


def test_status_and_flow():
    assert {code: name for name, code in DOC.table("预约状态")} == rules.APPT_STATUS
    names = {v: k for k, v in rules.APPT_STATUS.items()}
    who = {"居民": "resident", "卫生服务中心": "clinic"}
    flow = {(names[a], names[b]): tuple(who[w] for w in ws.split("、")) for a, b, ws in DOC.table("预约流转")}
    assert flow == rules.APPT_FLOW
    assert ROLES["clinic"] == rules.ROLE_NAME


def test_remind_and_retention():
    assert kv("预约提醒")["什么时候提醒"] == f"就诊前一天 {rules.REMIND_AT}"
    table = kv("对话保存期")
    assert number(table["保存多久"], "天") == rules.RETENTION_DAYS
    assert table["每天几点清理"] == rules.PURGE_AT
    assert f"满 {rules.RETENTION_DAYS} 天就删" in DOC.section("对话保存期")


def test_family_and_referral():
    assert kv("家庭医生")["授权默认"] == "关"
    assert {code: name for name, code in DOC.table("转家庭医生状态")} == rules.REFERRAL_STATUS


def test_eval():
    table = kv("分诊评测")
    assert number(table["题数"], "题") == rules.EVAL_CASES
    assert table["准确率"] == f"{rules.EVAL_TARGET_PERCENT}%"
