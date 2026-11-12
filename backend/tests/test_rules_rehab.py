"""docs/rules/rehab.md 与 app/rules/rehab.py 必须一致（方案库逐个动作比）；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import rehab as rules

DOC = RulesDoc("rehab")


def test_programs():
    table = DOC.table("方案库")
    assert {r[1]: (r[0], r[2], int(r[3]), int(r[4])) for r in table} == {
        k: (p["name"], p["for"], p["weeks"], p["days_per_week"]) for k, p in rules.PROGRAMS.items()
    }


def test_poses():
    assert {r[1]: r[0] for r in DOC.table("示意图姿势")} == rules.POSES


def test_exercises():
    for key, p in rules.PROGRAMS.items():
        title = f"方案：{p['name']}"
        assert re.search(rf"^注意：{re.escape(p['caution'])}$", DOC.section(title), re.M), key
        got = [
            {
                "key": r[1],
                "name": r[0],
                "pose": r[2],
                "sets": int(r[3]),
                "reps": int(r[4]),
                "hold": int(r[5]),
                "how": tuple(r[6].split("；")),
                "caution": r[7],
            }
            for r in DOC.table(title)
        ]
        assert got == list(p["exercises"]), key
        assert {e["pose"] for e in p["exercises"]} <= rules.POSES.keys()
        assert len({e["key"] for e in p["exercises"]}) == len(p["exercises"])


def test_pain():
    assert tuple((int(r[0]), r[1]) for r in DOC.table("疼痛评分")) == rules.PAIN_LEVELS
    text = DOC.section("疼痛评分")
    assert f"0～{rules.PAIN_MAX} 分" in text and f"疼到 {rules.PAIN_STOP} 分及以上" in text
    assert rules.PAIN_LEVELS[-1][0] == rules.PAIN_MAX


def test_progress_and_share():
    table = {r[0]: r[1] for r in DOC.table("进度与分享")}
    assert table["进度日历"] == f"最近 {rules.CALENDAR_DAYS} 天"
    assert table["分享链接有效期"] == f"{rules.SHARE_DAYS} 天"
    assert table["分享摘要统计"] == f"最近 {rules.SHARE_RECENT_DAYS} 天"
