"""docs/rules/career.md 与 app/rules/career.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import career as rules

DOC = RulesDoc("career")


def test_resume():
    table = {row[0]: row[1] for row in DOC.table("简历")}
    assert table["简历"] == f"不超过 {rules.RESUME_MAX} 字"
    assert table["拍照的照片"] == f"{rules.PHOTO_MAX_MB} MB"
    assert table["想找的方向"] == f"不超过 {rules.TARGET_MAX} 字"


def test_jobs():
    table = {row[0]: row[1] for row in DOC.table("岗位")}
    assert table["来源"].split("、") == list(rules.PUBLISHER_KINDS.values())
    assert table["用工类型"].split("、") == list(rules.WORK_TYPES.values())
    assert tuple(table["薪资单位"].split("、")) == rules.SALARY_UNITS
    assert tuple(table["分类"].split("、")) == rules.CATEGORIES
    assert tuple(table["学历"].split("、")) == rules.EDUCATIONS
    assert table["本周新发布"] == f"{rules.NEW_DAYS} 天内发布的"
    assert table["联系方式"] == rules.CONTACT_TEXT


def test_applications():
    assert [row[0] for row in DOC.table("投递")] == list(rules.APPLICATION_STATUS.values())
    assert f"附言不超过 {rules.NOTE_MAX} 字" in DOC.section("投递")
    flow = " → ".join(rules.APPLICATION_STATUS[s] for s in ("submitted", "forwarded", "invited", "hired"))
    assert flow in DOC.section("投递")
    for status, nxt in rules.APPLICATION_NEXT.items():  # 每一步都能标未录用，录用和未录用是终点
        assert ("rejected" in nxt) == (status not in ("hired", "rejected"))
    assert [rules.WORK_TYPES[w] for w in rules.RESUME_REQUIRED] == ["全职"]


def test_intent():
    table = {row[0]: row[1] for row in DOC.table("求职意向")}
    assert table["想找什么活"] == f"不超过 {rules.WISH_MAX} 字"
    assert tuple(table["有空的时间"].split("、")) == rules.INTENT_TIMES
    assert tuple(table["离家远近"].split("、")) == rules.INTENT_RANGES
    assert table["社区推荐"] == f"每人最多 {rules.INTENT_PUSH_MAX} 个岗位"


def test_interview():
    table = {row[0]: row[1] for row in DOC.table("模拟面试")}
    assert table["每场"] == f"{rules.INTERVIEW_QUESTIONS} 道题"
    assert table["满分"] == f"{rules.SCORE_MAX} 分"
    assert table["每题回答"] == f"不超过 {rules.ANSWER_MAX} 字"
    assert table["语音回答"] == f"{rules.AUDIO_MAX_MB} MB"
    assert table["列表保留"] == f"最近 {rules.INTERVIEWS_KEEP} 场"
