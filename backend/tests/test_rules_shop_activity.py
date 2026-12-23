"""docs/rules/shop_activity.md 与 app/rules/shop_activity.py 必须一致。"""

from rules_doc import RulesDoc

from app.rules import shop_activity as rules

DOC = RulesDoc("shop_activity")


def test_join_modes():
    assert {row[0]: row[1] for row in DOC.table("参与方式")} == rules.EVENT_JOIN_MODES


def test_status():
    assert {row[0]: row[1] for row in DOC.table("状态")} == rules.EVENT_STATUS


def test_phases():
    assert {row[0]: row[1] for row in DOC.table("阶段")} == rules.EVENT_PHASES


def test_limits():
    text = DOC.section("字段上限")
    assert f"主题 {rules.TITLE_MAX} 字" in text
    assert f"说明 {rules.BODY_MAX} 字" in text
    assert f"地址 {rules.PLACE_MAX} 字" in text
    assert f"取消规则 {rules.CANCEL_RULE_MAX} 字" in text
    assert f"名额 {rules.CAPACITY_MIN}～{rules.CAPACITY_MAX} 个" in text
    assert f"费用 0～{rules.FEE_MAX_FEN // 100} 元" in text


def test_reason():
    text = DOC.section("谁能做什么")
    assert f"不超过 {rules.REASON_MAX} 字" in text
