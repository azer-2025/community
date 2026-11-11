"""惠民政策匹配引擎（B3-45）、材料清单（B4-38）、关键词检索（B3-47 search_policy），纯函数，不连库。

20 个测试画像对首批真实政策（docs/policy-data/policies-wave1.xlsx）逐条比对，期望结果按 docs/rules/policy.md「匹配结果」手算。
"""

from datetime import date
from types import SimpleNamespace

import pytest

from app.agent.policy import wave1_published
from app.rules.policy import MATERIAL_ALWAYS, MATERIAL_SITUATIONS
from app.services.policy import age_on, clean_value, condition_text, match, material_need, materials_for, rank

TODAY = date(2026, 11, 11)
POLICIES = {p.code: p for p in wave1_published()}


def verdict(code: str, profile: dict[str, str]) -> str:
    return match(POLICIES[code].conditions, profile, TODAY).result


# 每个画像：(说明, 授权的画像, {政策编号: 期望结果})
PROFILES = [
    ("82 岁汉阳户籍老人", {"年龄": "1944-03", "户籍": "汉阳区"},
     {"R0001": "符合", "R0010": "符合", "R0011": "符合", "R0012": "符合", "R0002": "可能符合", "R0041": "缺信息"}),
    ("79 岁还差一岁", {"年龄": "1947-03", "户籍": "汉阳区"}, {"R0001": "不符合", "R0011": "符合"}),
    ("刚满 80 岁（出生那个月算过了生日）", {"年龄": "1946-11", "户籍": "武汉市其他区"}, {"R0001": "符合"}),
    ("下个月才满 80", {"年龄": "1946-12", "户籍": "汉阳区"}, {"R0001": "不符合"}),
    ("80 岁但外省户籍", {"年龄": "1940-01", "户籍": "省外"}, {"R0001": "不符合", "R0011": "符合", "R0010": "符合"}),
    ("只授权了户籍", {"户籍": "汉阳区"}, {"R0001": "可能符合", "R0011": "缺信息", "R0004": "请自己确认"}),
    ("什么都没授权", {}, {"R0001": "缺信息", "R0036": "缺信息", "R0043": "请自己确认"}),
    ("低保家庭", {"户籍": "汉阳区", "家庭人均月收入": "低于低保标准", "身份": "低保"},
     {"R0002": "符合", "R0003": "不符合", "R0013": "符合", "R0021": "符合", "R0023": "符合", "R0007": "不符合"}),
    ("收入填了「不填」", {"户籍": "汉阳区", "家庭人均月收入": "不填"}, {"R0002": "可能符合", "R0003": "可能符合"}),
    ("低保边缘家庭", {"户籍": "汉阳区", "家庭人均月收入": "低保标准～2 倍", "身份": "低收入"},
     {"R0003": "符合", "R0002": "不符合", "R0023": "符合", "R0021": "不符合"}),
    ("低保的残疾人（二级）", {"户籍": "汉阳区", "身份": "低保、残疾", "残疾等级": "二级"},
     {"R0007": "符合", "R0008": "符合", "R0022": "可能符合"}),
    ("残疾人三级、没低保", {"户籍": "汉阳区", "身份": "残疾", "残疾等级": "三级"},
     {"R0007": "不符合", "R0008": "不符合"}),
    ("身份里没残疾就不用问残疾等级", {"户籍": "汉阳区", "身份": "无"}, {"R0008": "不符合", "R0007": "不符合"}),
    ("特困供养：60 岁以上或残疾满足一项", {"户籍": "汉阳区", "家庭人均月收入": "低于低保标准", "年龄": "1960-01"},
     {"R0005": "符合"}),
    ("特困供养：年龄不够，身份没授权", {"户籍": "汉阳区", "家庭人均月收入": "低于低保标准", "年龄": "1980-01"},
     {"R0005": "可能符合"}),
    ("新手爸妈，孩子 1 岁", {"家里有孩子": "1", "户籍": "汉阳区", "医保": "职工医保"},
     {"R0041": "符合", "R0042": "符合", "R0026": "符合", "R0019": "不符合", "R0014": "符合"}),
    ("孩子 7 岁和 16 岁", {"家里有孩子": "7、16", "户籍": "汉阳区"}, {"R0041": "不符合", "R0015": "符合"}),
    ("没有孩子", {"家里有孩子": "无", "户籍": "汉阳区"}, {"R0041": "不符合", "R0016": "不符合"}),
    ("租房交公积金", {"公积金": "在缴", "住房": "租房"},
     {"R0036": "符合", "R0039": "不符合", "R0037": "不符合", "R0038": "符合"}),
    ("灵活就业、交居民养老、家里有 70 岁老人", {"身份": "灵活就业", "养老保险": "居民养老", "家里有老人": "70"},
     {"R0040": "符合", "R0029": "符合", "R0044": "符合", "R0028": "不符合", "R0027": "不符合"}),
]  # fmt: skip


@pytest.mark.parametrize(("label", "profile", "expected"), PROFILES, ids=[p[0] for p in PROFILES])
def test_twenty_profiles(label, profile, expected):
    assert len(PROFILES) == 20
    got = {code: verdict(code, profile) for code in expected}
    assert got == expected, label


def test_wave1_policies_needed_by_profiles():
    """画像里用到的政策都在首批里；R0029 没有办理渠道没上架，测试单独构造。"""
    for _, _, expected in PROFILES:
        for code in expected:
            if code != "R0029":
                assert code in POLICIES, code


@pytest.fixture(autouse=True, scope="module")
def _add_unpublished():
    """R0029 灵活就业社保补贴没有办理渠道，不算上架；匹配引擎只看条件，这里补进来一起比对。"""
    from openpyxl import load_workbook

    from app.agent.policy import WAVE1

    wb = load_workbook(WAVE1, read_only=True)
    rows = [r for r in wb["条件"].iter_rows(values_only=True) if r[0] == "R0029"]
    POLICIES["R0029"] = SimpleNamespace(
        conditions=[
            SimpleNamespace(group_no=r[1] or "", field=r[2], op=r[3], value=r[4] or "", note=r[5] or "") for r in rows
        ]
    )
    yield
    POLICIES.pop("R0029")


def test_reasons_and_missing():
    m = match(POLICIES["R0001"].conditions, {"年龄": "1944-03", "户籍": "汉阳区"}, TODAY)
    assert m.reason == "您 82 周岁，您填的户籍：汉阳区"
    assert [r["result"] for r in m.rows] == ["满足", "满足"]
    m = match(POLICIES["R0001"].conditions, {"户籍": "汉阳区"}, TODAY)
    assert (m.result, m.missing, m.reason) == ("可能符合", ["年龄"], "还要知道：年龄")
    m = match(POLICIES["R0001"].conditions, {"年龄": "1947-03", "户籍": "汉阳区"}, TODAY)
    assert m.reason == "要求年满 80 周岁，您 79 周岁"
    m = match(
        POLICIES["R0005"].conditions, {"户籍": "汉阳区", "家庭人均月收入": "低于低保标准", "年龄": "1980-01"}, TODAY
    )
    assert m.missing == ["身份"]  # 「或者」组里年龄不满足、身份没授权，缺的是身份


def test_condition_text():
    assert condition_text("年龄", "≥", "80") == "年满 80 周岁"
    assert condition_text("户籍", "在其中", "汉阳区、武汉市其他区") == "户籍是汉阳区或武汉市其他区"
    assert condition_text("家里有孩子", "≤", "3") == "家里有 3 周岁及以下的孩子"
    assert condition_text("家里有孩子", "有", "0—15周岁") == "家里有 0—15 周岁的孩子"
    assert condition_text("医保", "≠", "职工医保") == "医保不是职工医保"
    assert condition_text("身份", "在其中", "特困、低保") == "身份有特困或低保"


@pytest.mark.parametrize(
    ("field", "raw", "stored"),
    [
        ("年龄", "1950-03", "1950-03"),
        ("身份", "残疾、低保", "低保、残疾"),  # 按规则里的顺序存
        ("家里有孩子", "7、2", "2、7"),
        ("家里有孩子", "无", "无"),
        ("家里有老人", "082", "82"),
        ("姓名", "随便", ""),  # 填表用的取档案，不存
    ],
)
def test_clean_value(field, raw, stored):
    assert clean_value(field, raw, TODAY) == stored


@pytest.mark.parametrize(
    ("field", "raw", "says"),
    [
        ("年龄", "1950/3", "出生年月"),
        ("年龄", "2027-01", "不对"),
        ("户籍", "武汉", "只能是"),
        ("身份", "党员", "只能从这些里选"),
        ("家里有孩子", "18", "未满 18"),
        ("家里有老人", "30", "50～120"),
        ("血型", "A", "没有「血型」"),
    ],
)
def test_clean_value_rejects(field, raw, says):
    with pytest.raises(ValueError, match=says):
        clean_value(field, raw, TODAY)


def test_age_by_month():
    assert age_on("1946-11", TODAY) == 80 and age_on("1946-12", TODAY) == 79


# ---------- 材料清单（B4-38）：10 条样例 ----------

MATERIAL_SAMPLES = [
    ("R0001", "本人身份证原件", {}, False, "要"),
    ("R0001", "代办人身份证原件", {}, False, "不要"),
    ("R0001", "代办人身份证原件", {}, True, "要"),
    ("R0010", "《武汉市居住证》原件", {"户籍": "省外"}, False, "要"),
    ("R0010", "《武汉市居住证》原件", {"户籍": "汉阳区"}, False, "不要"),
    ("R0010", "《武汉市居住证》原件", {}, False, "看情况"),
    ("R0002", "近亲属关系登记备案表", {"户籍": "汉阳区"}, False, "看情况"),
    ("R0006", "《武汉市报销基本殡葬服务费用登记表》", {}, False, "看情况"),
    ("R0007", "有效期内的残疾人证", {"身份": "残疾"}, False, "要"),
    ("R0011", "老年证", {}, False, "要"),
]


@pytest.mark.parametrize(("code", "name", "profile", "proxy", "need"), MATERIAL_SAMPLES)
def test_material_samples(code, name, profile, proxy, need):
    assert len(MATERIAL_SAMPLES) == 10
    items = {m["name"]: m for m in materials_for(POLICIES[code], profile, proxy)}
    assert items[name]["need"] == need, items[name]
    if need == "看情况":
        assert items[name]["why"]  # 看情况的要说清什么情况


def test_material_rules_cover_situations():
    for when in MATERIAL_ALWAYS:
        assert material_need(when, {}, False) == ("要", "")
    for keyword in MATERIAL_SITUATIONS:
        assert material_need(f"{keyword}时", {}, False)[0] in ("不要", "看情况")


# ---------- search_policy 的关键词检索（B3-47） ----------


@pytest.mark.parametrize(
    ("query", "first"),
    [
        ("80岁的老人每个月能领多少高龄津贴？", "R0001"),
        ("租房能不能取公积金", "R0036"),
        ("失业了能领多少失业金", "R0027"),
        ("生孩子住院分娩自己出钱吗", "R0025"),
        ("赡养老人个税", "R0044"),
    ],
)
def test_rank_finds(query, first):
    published = [p for p in POLICIES.values() if hasattr(p, "code")]
    assert rank(published, query)[0].code == first


def test_rank_nothing_and_topic():
    published = [p for p in POLICIES.values() if hasattr(p, "code")]
    assert rank(published, "养宠物有补贴吗") == []  # 「补贴」两个字不算命中
    assert all(p.topic == "公积金" for p in rank(published, "提取", "公积金"))
    assert len(rank(published, "老人", top_n=3)) == 3
