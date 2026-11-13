"""docs/rules/merchant.md 与 app/rules/merchant.py 必须一致；改规则两边同一个 PR 一起改。"""

import pytest
from rules_doc import RulesDoc

from app.rules import merchant as rules

DOC = RulesDoc("merchant")
YES = {"能": True, "不能": False, "是": True, "否": False}


def test_roles():
    assert {row[0]: row[1] for row in DOC.table("角色")} == rules.ROLES


def test_status():
    assert {row[0]: (row[1], YES[row[2]], YES[row[3]]) for row in DOC.table("商户状态")} == rules.STATUS


def test_review():
    table = {row[0]: (row[1], tuple(row[2].split("、")), row[3], YES[row[4]]) for row in DOC.table("后台审核")}
    assert table == rules.REVIEW
    assert f"原因不超过 {rules.REASON_MAX} 字" in DOC.section("后台审核")


def test_categories():
    assert tuple(row[0] for row in DOC.table("经营类别")) == rules.CATEGORIES


@pytest.mark.parametrize(
    ("code", "ok"),
    [
        ("91350100M000100Y43", True),  # GB 32100-2015 附录里的示例
        ("91350100M000100Y44", False),  # 校验码不对
        ("91350100M000100Y4", False),  # 17 位
        ("91350100MO00100Y43", False),  # 用了 O
        ("91350100m000100y43", False),  # 小写
    ],
)
def test_credit_code(code, ok):
    assert rules.credit_code_ok(code) is ok


def test_staff():
    text = DOC.section("门店与店员")
    assert f"最多 {rules.CLERKS_MAX} 个在用的店员账号，名字 {rules.NAME_MAX} 字以内" in text


def test_log():
    text = DOC.section("操作日志")
    assert {row[0]: (row[1], row[2]) for row in DOC.table("操作日志")} == rules.LOG_ACTIONS
    assert f"分组：{'、'.join(rules.LOG_GROUPS)}。" in text
    assert f"看最近 {rules.LOG_DAYS} 天的" in text
    assert {g for _, g in rules.LOG_ACTIONS.values()} == set(rules.LOG_GROUPS)


def test_log_covers_actions():
    """接单的每个操作、营销内容的每个操作都有对应的日志动作，加了新操作忘了记日志这里会失败。"""
    from app.rules import marketing, shop

    assert {f"order_{k}" for k in shop.MERCHANT_ACTIONS} <= set(rules.LOG_ACTIONS)
    assert {f"content_{k}" for k in marketing.ACTIONS} <= set(rules.LOG_ACTIONS)


def test_skills():
    on = {"开": True, "关": False}
    table = {row[0]: (row[1], on[row[2]], YES[row[3]]) for row in DOC.table("技能")}
    assert table == rules.SKILLS


def test_notify():
    assert {row[0]: (row[1], row[2], row[3]) for row in DOC.table("通知")} == rules.NOTIFY
