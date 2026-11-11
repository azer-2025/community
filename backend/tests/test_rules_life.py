"""docs/rules/life.md 与 app/rules/life.py 必须一致；改规则两边同一个 PR 一起改。"""

import importlib.util
from pathlib import Path

from rules_doc import RulesDoc

from app.rules import life as rules

DOC = RulesDoc("life")
YES = {"是": True, "否": False}


def split(text: str) -> tuple[str, ...]:
    return tuple(text.split("、")) if text else ()


def test_pricing():
    assert {row[0]: row[1] for row in DOC.table("计价方式")} == rules.PRICING


def test_catalog():
    catalog: dict[str, list[tuple[str, str]]] = {}
    for category, item, pricing in DOC.table("服务目录"):
        catalog.setdefault(category, []).append((item, pricing))
    assert {k: tuple(v) for k, v in catalog.items()} == rules.CATALOG
    assert {p for _, p in rules.ITEMS.values()} <= set(rules.PRICING)


def test_status():
    assert {row[0]: (YES[row[1]], split(row[2])) for row in DOC.table("服务商状态")} == rules.STATUS
    text = DOC.section("服务商状态")
    assert f"简称不超过 {rules.SHORT_NAME_MAX} 个字" in text
    assert "做保洁、家电维修的至少登记 1 名服务人员" in text and rules.NEEDS_WORKER == ("保洁", "家电维修")


# ---- 订单状态、时段、付款、取消退款、分润、评分（B4-34，D-216）：规则真源在运营端 operator/backend/app/rules.py ----

OPERATOR_RULES = Path(__file__).resolve().parents[2] / "operator" / "backend" / "app" / "rules.py"


def _operator_rules():
    """运营端的 rules.py 只有常量，不导入运营端的其它模块，直接按文件加载"""
    spec = importlib.util.spec_from_file_location("operator_rules", OPERATOR_RULES)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


OP = _operator_rules()


def _pct(text: str) -> float:
    return int(text.removesuffix("%")) / 100


def test_order_status_matches_operator():
    rows = DOC.table("订单状态")
    mapped = {op_label: resident for resident, ops in rows for op_label in ops.split("、")}
    assert mapped == {OP.ORDER_STATUS[k]: v for k, v in OP.RESIDENT_STATUS.items()}
    assert [r[0] for r in rows] == list(dict.fromkeys(OP.RESIDENT_STATUS.values()))
    text = DOC.section("订单状态")
    assert f"{OP.STEP_LIMIT['finished'] // 60} 小时内验收" in text
    assert f"{OP.STEP_LIMIT['checked'] // 60} 小时内评价" in text
    assert f"{OP.BAD_RATING} 星及以下自动转投诉" in text


def test_slots_match_operator():
    t = dict(DOC.table("预约时段"))
    lo, hi = OP.SLOT_HOURS
    assert t["可约钟点"] == f"每天 {lo}:00～{hi}:00 的整点"
    assert t["时段长度"] == f"{OP.SLOT_MINUTES} 分钟"
    assert t["最早"] == f"下单 {OP.APPOINT_RANGE[0]} 分钟以后"
    assert t["最晚"] == f"{OP.APPOINT_RANGE[1] // 1440} 天以内"
    assert t["每个时段能接"].endswith(f"{OP.SLOT_SHARE * 100:g}%")


def test_pay_matches_operator_and_payments():
    from app.rules.payments import PAY_WITHIN

    t = dict(DOC.table("付款"))
    assert t["付款期限"] == f"{int(PAY_WITHIN.total_seconds() // 60)} 分钟"
    assert t["时段保留"] == f"{OP.UNPAID_KEEP_MINUTES} 分钟"
    assert t["付款后没人接单"].startswith(f"{OP.UNACCEPTED_CANCEL_MINUTES // 60} 小时后")
    assert PAY_WITHIN.total_seconds() < OP.UNPAID_KEEP_MINUTES * 60  # 时段要比付款期限留得久
    assert rules.PAY_BIZ == "life"


def test_cancel_refund_matches_operator():
    t = dict(DOC.table("取消与退款"))
    h = OP.CANCEL_FREE_HOURS
    assert _pct(t["服务商接单前"]) == 1
    assert _pct(t[f"接单后，离上门 {h} 小时以上"]) == 1
    assert _pct(t[f"接单后，离上门不到 {h} 小时"]) == OP.CANCEL_LATE_REFUND
    assert t["师傅上门以后"] == "不能取消" and "serving" not in OP.CANCELLABLE
    assert set(OP.CANCELLABLE) == {"unpaid", "created", "dispatched", "accepted"}
    assert f"扣下的 {round((1 - OP.CANCEL_LATE_REFUND) * 100)}%" in DOC.section("取消与退款")


def test_split_matches_operator():
    t = dict(DOC.table("分润记录"))
    assert t["服务商"] == f"签约比例，默认 {OP.SHARE_RATE_DEFAULT * 100:g}%"
    assert _pct(t["小区物业"]) == OP.PROPERTY_RATE


def test_rating_matches_operator():
    t = dict(DOC.table("评分"))
    assert t["统计期"] == f"近 {OP.RATING_DAYS} 天" and t["最少单数"] == f"{OP.RATING_MIN_ORDERS} 单"
