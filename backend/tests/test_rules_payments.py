"""docs/rules/payments.md 与 app/rules/payments.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc, duration

from app.rules import payments as rules

DOC = RulesDoc("payments")


def test_status():
    assert [row[0] for row in DOC.table("支付单状态")] == list(rules.STATUS.values())


def test_pay_within():
    table = {row[0]: row[1] for row in DOC.table("付款期限")}
    assert duration(table["待支付"]) == rules.PAY_WITHIN


def test_channels():
    assert [row[0] for row in DOC.table("支付渠道")] == list(rules.CHANNELS.values())


def test_biz():
    assert [row[0] for row in DOC.table("业务类型")] == list(rules.BIZ.values())
