"""docs/rules/select.md 与 app/rules/select.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import select as rules

DOC = RulesDoc("select")


def tables(title: str) -> list[list[list[str]]]:
    out, cur = [], []
    for line in [*DOC.section(title).splitlines(), ""]:
        if line.startswith("|"):
            cur.append([c.strip() for c in line.strip().strip("|").split("|")])
        elif cur:
            out.append(cur[2:])
            cur = []
    return out


def test_daily():
    rows, cats = tables("每日优选")
    table = {r[0]: r[1] for r in rows}
    assert table["截单时间"] == f"每天 {rules.CUTOFF_HOUR}:00"
    assert table["自提点"] == rules.PICKUP_POINT
    assert table["取货时间"] == f"截单第二天 {rules.PICKUP_HOURS}"
    assert table["一单最多"] == f"{rules.QTY_MAX} 份"
    assert table["付款"] == rules.PAY
    assert [r[0] for r in cats] == list(rules.CATEGORIES.values())


def test_gift():
    ways, festivals = tables("节日礼盒")
    assert [r[0] for r in ways] == list(rules.WAYS.values())
    assert [r[0] for r in festivals] == list(rules.FESTIVALS.values())
    assert f"送货上门：{rules.DELIVERY_NOTE}" in DOC.section("节日礼盒")


def test_order_statuses():
    rows = DOC.table("订单状态")
    assert [r[0] for r in rows] == list(rules.ORDER_STATUSES.values())
    assert [rules.ORDER_STATUSES[s] for s in rules.CANCELLABLE] == ["已预订"]
    assert "只有「已预订」且没过截单时间" in DOC.section("订单状态")


def test_groups():
    limits, statuses = tables("拼团接龙")
    table = {r[0]: r[1] for r in limits}
    assert table["名字"] == f"不超过 {rules.GROUP_TITLE_MAX} 字"
    assert table["说明"] == f"不超过 {rules.GROUP_INTRO_MAX} 字"
    assert table["成团人数"] == f"{rules.GROUP_TARGET_MIN}～{rules.GROUP_TARGET_MAX} 人"
    assert table["一份最高价"] == f"{rules.GROUP_PRICE_MAX_YUAN} 元"
    assert table["截止时间"] == f"{rules.GROUP_HOURS_MIN} 小时以后、{rules.GROUP_DAYS_MAX} 天以内"
    assert table["一次接"] == f"1～{rules.JOIN_QTY_MAX} 份"
    assert [r[0] for r in statuses] == list(rules.GROUP_STATUSES.values())
