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
    assert tuple(table["分类"].split("、")) == rules.CATEGORIES
    assert tuple(table["学历"].split("、")) == rules.EDUCATIONS


def test_applications():
    assert [row[0] for row in DOC.table("投递")] == list(rules.APPLICATION_STATUS.values())
    assert f"附言不超过 {rules.NOTE_MAX} 字" in DOC.section("投递")


def test_interview():
    table = {row[0]: row[1] for row in DOC.table("模拟面试")}
    assert table["每场"] == f"{rules.INTERVIEW_QUESTIONS} 道题"
    assert table["满分"] == f"{rules.SCORE_MAX} 分"
    assert table["每题回答"] == f"不超过 {rules.ANSWER_MAX} 字"
    assert table["语音回答"] == f"{rules.AUDIO_MAX_MB} MB"
    assert table["列表保留"] == f"最近 {rules.INTERVIEWS_KEEP} 场"
