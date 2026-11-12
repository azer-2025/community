"""docs/rules/chronic.md 与 app/rules/chronic.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import chronic as rules

DOC = RulesDoc("chronic")


def tables(title: str) -> list[list[list[str]]]:
    """一节里的每张表（只要数据行）。"""
    out, cur = [], []
    for line in [*DOC.section(title).splitlines(), ""]:
        if line.startswith("|"):
            cur.append([c.strip() for c in line.strip().strip("|").split("|")])
        elif cur:
            out.append(cur[2:])
            cur = []
    return out


def num(text: str) -> float:
    return float(text)


def test_kinds_contexts_sources():
    kinds, contexts = tables("记哪几项")
    assert {r[1]: (r[0], r[2]) for r in kinds} == rules.KINDS
    assert {r[1]: r[0] for r in contexts} == rules.GLUCOSE_CONTEXTS
    sources, devices = tables("数据来源")
    assert {r[1]: r[0] for r in sources} == rules.SOURCES
    assert {r[1]: r[0] for r in devices} == rules.DEVICE_KINDS
    assert "一次 1 张" in DOC.section("数据来源") and rules.SCAN_PHOTOS_MAX == 1


def test_ranges():
    assert {r[1]: (num(r[2]), num(r[3])) for r in DOC.table("能填的范围")} == {
        k: (float(a), float(b)) for k, (a, b) in rules.RANGES.items()
    }
    assert f"最近 {max(rules.TREND_DAYS)} 天" in DOC.section("能填的范围")


def test_levels():
    table = DOC.table("级别")
    assert {r[1]: r[0] for r in table} == rules.LEVELS
    assert {r[1]: r[3] for r in table} == rules.LEVEL_ADVICE
    assert tuple(r[1] for r in table if r[2] == "提醒本人和授权家属") == rules.NOTIFY_LEVELS


def test_bp():
    assert tuple((r[0], r[1], int(r[2]), int(r[3])) for r in DOC.table("血压分级")) == rules.BP_HIGH
    (low,) = DOC.table("血压偏低")
    assert (low[0], low[1], int(low[2]), int(low[3])) == rules.BP_LOW


def test_glucose():
    assert tuple((r[0], r[1], num(r[2])) for r in DOC.table("血糖偏低")) == rules.GLUCOSE_LOW
    high: dict[str, tuple] = {}
    for ctx, name, level, at in DOC.table("血糖偏高"):
        high[ctx] = (*high.get(ctx, ()), (name, level, num(at)))
    assert high == rules.GLUCOSE_HIGH


def test_heart_rate():
    table = DOC.table("心率")
    assert tuple((r[0], r[1], int(r[3])) for r in table if r[2] == "低于") == rules.HR_LOW
    assert tuple((r[0], r[1], int(r[3])) for r in table if r[2] == "达到") == rules.HR_HIGH


def test_notify_and_trend():
    table = {r[0]: r[1] for r in DOC.table("提醒")}
    assert table["提醒本人"] == "站内信 " + "、".join(rules.SELF_CHANNELS)
    assert table["提醒授权家属"] == (
        f"绑定过居民端的发 {'、'.join(rules.FAMILY_CHANNELS)}；没绑定的发 {'、'.join(rules.FAMILY_UNBOUND_CHANNELS)}"
    )
    assert table["家属免打扰"].startswith(f"同一个人同一项 {rules.FAMILY_QUIET_HOURS} 小时内只告诉家属一次")
    trend, ways = tables("趋势与随访")
    assert trend[0][1] == "最近 " + " 天或 ".join(str(d) for d in rules.TREND_DAYS) + " 天"
    assert {r[1]: r[0] for r in ways} == rules.FOLLOWUP_WAYS
