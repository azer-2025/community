"""docs/rules/fitness.md 与 app/rules/fitness.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import fitness as rules

DOC = RulesDoc("fitness")


def tables(title: str) -> list[list[list[str]]]:
    out, cur = [], []
    for line in [*DOC.section(title).splitlines(), ""]:
        if line.startswith("|"):
            cur.append([c.strip() for c in line.strip().strip("|").split("|")])
        elif cur:
            out.append(cur[2:])
            cur = []
    return out


def test_questionnaire():
    goals, levels, gear, limits = tables("问卷")
    assert {r[1]: r[0] for r in goals} == rules.GOALS
    assert {r[1]: r[0] for r in levels} == rules.LEVELS
    assert {r[1]: r[0] for r in gear} == rules.EQUIPMENT
    table = {r[0]: r[1] for r in limits}
    assert table["每次能练多久"] == "、".join(map(str, rules.MINUTES)) + " 分钟"
    assert table["每周练几天"] == "、".join(map(str, rules.DAYS_PER_WEEK)) + " 天"
    assert table["伤病和注意事项"] == f"最多 {rules.LIMITS_MAX} 个字"


def test_plan():
    table = {r[0]: r[1] for r in DOC.table("训练计划")}
    assert table["计划长度"] == f"{rules.PLAN_WEEKS} 周"
    assert table["每天动作数"].startswith(f"{rules.ITEMS_MIN}～{rules.ITEMS_MAX} 个")
    assert table["每天时长"] == f"最多比问卷时长多 {rules.MINUTES_OVER} 分钟"


def test_checkin_and_form():
    assert {r[1]: r[0] for r in DOC.table("打卡")} == rules.FEELS
    assert f"最近 {rules.HARD_RECENT} 次里有 {rules.HARD_HINT} 次太累" in DOC.section("打卡")
    limits, moves = tables("拍照纠正动作")
    table = {r[0]: r[1] for r in limits}
    assert table["一次拍几张"] == f"1～{rules.FORM_PHOTOS_MAX} 张"
    assert table["纠正建议最多"] == f"{rules.FORM_TIPS_MAX} 条"
    assert tuple(r[0] for r in moves) == rules.FORM_EXERCISES


def test_venues():
    assert {r[1]: r[0] for r in DOC.table("社区场馆")} == rules.VENUE_KINDS
