"""docs/rules/shop.md 与 app/rules/shop.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import community as community_rules
from app.rules import shop as rules

DOC = RulesDoc("shop")
YES = {"是": True, "否": False}


def test_formats():
    assert {row[0]: row[1] for row in DOC.table("销售数据格式")} == rules.FORMATS


def test_columns():
    order = list(rules.FORMATS)
    table = {}
    for name, required, *cols in DOC.table("认列"):
        aliases = {fmt: tuple(c.split("、")) for fmt, c in zip(order, cols, strict=True) if c != "—"}
        table[name] = (YES[required], aliases)
    assert table == {v[0]: (v[1], v[2]) for v in rules.FIELDS.values()}
    assert f"在前 {rules.HEADER_SEARCH_ROWS} 行里找" in DOC.section("认列")


def test_import():
    text = DOC.section("导入")
    assert "、".join(rules.SKIP_NAMES) in text
    mb, rows = re.search(r"不超过 (\d+) MB、(\d+) 行", text).groups()
    assert (int(mb), int(rows)) == (rules.IMPORT_MAX_MB, rules.IMPORT_MAX_ROWS)


def test_order_status():
    assert {row[0]: row[1] for row in DOC.table("订单状态")} == rules.ORDER_STATUS
    assert "待接单、备货中、已备好算进行中" in DOC.section("订单状态")
    assert [rules.ORDER_STATUS[s] for s in rules.ORDER_OPEN] == ["待接单", "备货中", "已备好"]


def test_merchant_actions():
    names = {v: k for k, v in rules.ORDER_STATUS.items()}
    table = {
        act: (label, tuple(names[s] for s in froms.split("、")), names[to])
        for act, label, froms, to in DOC.table("商户操作")
    }
    assert table == rules.MERCHANT_ACTIONS
    text = DOC.section("商户操作")
    assert f"不超过 {rules.CANCEL_REASON_MAX} 字" in text
    assert "居民自己只能取消「" + "、".join(rules.ORDER_STATUS[s] for s in rules.RESIDENT_CANCEL_FROM) + "」" in text


def test_order_limits():
    assert {row[0]: row[1] for row in DOC.table("下单")} == rules.ORDER_MODES
    lines, qty, note = re.search(
        r"一单最多 (\d+) 种商品，每种最多 (\d+) 件；备注不超过 (\d+) 字", DOC.section("下单")
    ).groups()
    assert (int(lines), int(qty), int(note)) == (rules.ORDER_LINES_MAX, rules.ORDER_QTY_MAX, rules.ORDER_NOTE_MAX)


def test_sources_and_manual():
    assert {row[0]: row[1] for row in DOC.table("销售数据来源")} == rules.SOURCES
    items, days, revenue = re.search(
        r"一天最多录 (\d+) 种商品，最多补录 (\d+) 天以前的，营业额不超过 (\d+) 元", DOC.section("销售数据来源")
    ).groups()
    assert (int(items), int(days), int(revenue)) == (
        rules.MANUAL_ITEMS_MAX,
        rules.MANUAL_DAYS_BACK,
        rules.MANUAL_REVENUE_MAX,
    )


def test_reports():
    assert {row[0]: row[1] for row in DOC.table("经营报告")} == rules.REPORT_KINDS
    text = DOC.section("经营报告")
    assert f"爆品按销量排前 {rules.REPORT_TOP} 名" in text
    assert f"趋势图看最近 {rules.TREND_DAYS} 天" in text
    assert f"每天 {rules.PUSH_HOUR} 点（北京时间）" in text


def test_hot_and_slow():
    text = DOC.section("爆品与滞销")
    assert f"本周销量前 {rules.REPORT_TOP} 名" in text
    assert f"低于平均周销量的 {rules.SLOW_RATIO} 倍" in text


def test_restock():
    text = DOC.section("补货建议")
    assert f"{rules.STOCK_FRESH_DAYS} 天以内导入或录过库存" in text
    assert (
        f"日均销量按最近 {rules.RESTOCK_SALES_DAYS} 天算；剩下的不够卖 {rules.RESTOCK_COVER_DAYS} 天就建议补，"
        f"补到够卖 {rules.RESTOCK_TARGET_DAYS} 天" in text
    )


def test_staffing():
    assert {row[0]: int(row[1]) for row in DOC.table("排班建议")} == rules.STAFF_CAPACITY
    assert f"最近 {rules.STAFF_WEEKS} 周每小时的单数" in DOC.section("排班建议")


def test_reviews():
    text = DOC.section("评价")
    lo, hi = rules.REVIEW_STARS
    assert f"{lo}～{hi} 星" in text
    assert f"一句话（{rules.REVIEW_TEXT_MAX} 字以内），完成后 {rules.REVIEW_DAYS} 天内能评" in text
    assert f"{rules.LOW_STARS} 星及以下算差评" in text
    assert f"默认看最近 {rules.REVIEW_LIST_DAYS} 天的评价" in text
    assert f"回复一次，{rules.REPLY_MAX} 字以内" in text
    assert {row[0]: row[1] for row in DOC.table("评价")} == rules.REVIEW_SOURCES


def test_shop_agent():
    text = DOC.section("AI 店长")
    assert f"留最近 {rules.CHAT_KEEP_TURNS} 句商户的话" in text
    assert f"店长发给店员，{rules.NOTICE_MAX} 字以内" in text
    assert f"图片不超过 {rules.CHAT_PHOTO_MAX_MB} MB" in text and f"最多 {rules.CHAT_IMAGE_NOTE_MAX} 字" in text
    assert f"一段语音不超过 {rules.VOICE_MAX_MB} MB" in text
    assert f"选原因（{'、'.join(rules.FEEDBACK_REASONS)}），可以再写 {rules.FEEDBACK_TEXT_MAX} 字以内" in text


def test_products():
    text = DOC.section("商品管理")
    assert f"商品名 {rules.PRODUCT_NAME_MAX} 字以内，分类 {rules.PRODUCT_CATEGORY_MAX} 字以内" in text
    assert f"单价 0.01～{rules.PRICE_MAX_FEN // 100} 元" in text
    assert f"详情描述 {rules.PRODUCT_DESCRIPTION_MAX} 字以内" in text
    assert f"最多 {rules.PRODUCT_GALLERY_MAX} 张轮播图" in text


def test_storefront():
    text = DOC.section("社区商品详情")
    assert "主推内容" in text and "全部商品" in text
    assert "实时订单" in text and "邻居点评" in text and "详情描述" in text and "立即购买" in text
    assert f"最近 {rules.STOREFRONT_RECENT_DAYS} 天" in text
    assert f"最多列 {rules.STOREFRONT_RECENT_ORDERS} 条" in text
    assert f"最近 {rules.STOREFRONT_REVIEW_DAYS} 天" in text
    assert f"最多列 {rules.STOREFRONT_REVIEWS} 条" in text
    assert "张*" in text and "金*飞" in text
    assert "不显示手机号、单元门牌" in text


def test_coupons():
    text = DOC.section("优惠券")
    assert {row[0]: row[1] for row in DOC.table("优惠券")} == rules.COUPON_STATUS
    assert all(f"显示「{name}」" in text for name in rules.COUPON_SHOWN.values())
    assert f"一张最多减 {rules.COUPON_CUT_MAX_FEN // 100} 元" in text
    assert f"减完至少付 {rules.PAY_MIN_FEN / 100:.2f} 元" in text
    assert f"最多 {rules.COUPON_TOTAL_MAX} 张" in text
    assert f"（最多 {rules.COUPON_DAYS_MAX} 天）" in text
    assert f"同时在发的券最多 {rules.COUPON_ACTIVE_MAX} 种" in text
    assert f"一种券每人领 {rules.COUPON_PER_RESIDENT} 张" in text


def test_store_posts():
    text = DOC.section("社区动态与回复")
    assert f"每家门店每天最多发 {rules.STORE_POSTS_PER_DAY} 条" in text
    assert f"居民举报满 {community_rules.REPORT_HIDE_AT} 人自动隐藏" in text  # 和居民的帖子同一套


def _acts(title: str, status: dict) -> dict:
    names = {v: k for k, v in status.items()}
    return {
        act: (label, tuple(names[s] for s in froms.split("、")), names[to])
        for act, label, froms, to in DOC.table(title)
    }


def test_booking():
    assert {row[0]: row[1] for row in DOC.table("排号状态")} == rules.QUEUE_STATUS
    assert {row[0]: row[1] for row in DOC.table("预约状态")} == rules.BOOKING_STATUS
    assert _acts("排号操作", rules.QUEUE_STATUS) == rules.QUEUE_ACTIONS
    assert _acts("预约操作", rules.BOOKING_STATUS) == rules.BOOKING_ACTIONS
    text = DOC.section("预约排号")
    assert f"约今天起 {rules.BOOK_DAYS} 天里" in text
    assert f"每 {'、'.join(map(str, rules.SLOT_MINUTES))} 分钟一格" in text
    assert f"（1～{rules.SLOT_CAPACITY_MAX} 位）" in text
    assert f"不超过 {rules.BOOK_NOTE_MAX} 字" in text


def test_live():
    assert set(rules.LIVE_KINDS) == {row[0] for row in DOC.table("实时同步")}
    text = DOC.section("实时同步")
    assert f"每 {rules.LIVE_FALLBACK_SECONDS} 秒" in text
    assert "5 秒内" in text


def test_ledgers():
    assert {row[0]: row[1] for row in DOC.table("收款流水")} == rules.LEDGERS
    order = list(rules.LEDGERS)
    table = {
        row[0]: (row[1] == "是", {f: tuple(row[2 + i].split("、")) for i, f in enumerate(order) if row[2 + i] != "—"})
        for row in DOC.table("认流水的列")
    }
    assert table == {v[0]: (v[1], v[2]) for v in rules.LEDGER_FIELDS.values()}
    text = DOC.section("认流水的列")
    assert f"前 {rules.LEDGER_HEADER_ROWS} 行" in text and f"只算「{rules.LEDGER_INCOME}」" in text
    assert "、".join(rules.LEDGER_SKIP) + "的不算" in text


def test_merchant_feedback():
    assert {row[0]: row[1] for row in DOC.table("商户反馈")} == rules.FEEDBACK_KINDS
    text = DOC.section("商户反馈")
    assert f"选一类（{'、'.join(rules.APP_FEEDBACK_TAGS)}），写 {rules.APP_FEEDBACK_MAX} 字以内" in text


def test_resident_notices():
    assert {row[0]: row[1] for row in DOC.table("居民收到的消息")} == rules.RESIDENT_NOTICES
    assert f"预约当天早上 {rules.BOOKING_REMIND_AT}" in rules.RESIDENT_NOTICES["booking_today"]


def _tables(title: str) -> list[list[list[str]]]:
    """一节里的所有表（一行一个表，第一行是表头、第二行是分隔行，去掉）。"""
    out: list[list[list[str]]] = []
    for block in DOC.section(title).split("\n\n"):
        lines = [ln for ln in block.splitlines() if ln.startswith("|")]
        if lines:
            out.append([[c.strip() for c in ln.strip("|").split("|")] for ln in lines[2:]])
    return out


def test_money():
    """线上支付、对账、结算（D-235）：和 docs/rules/shop.md 的「钱」几节一致。"""
    pay_tables = _tables("线上支付")
    assert {row[0]: row[1] for row in pay_tables[0]} == rules.PAY_MODES
    assert {row[0]: row[1] for row in pay_tables[1]} == rules.ORDER_PAY_STATUS

    pay = DOC.section("手续费与结算设置")
    assert f"默认 {rules.COMMISSION_BP_DEFAULT / 100:g}%" in pay
    assert f"佣金最多 {rules.COMMISSION_BP_MAX / 100:g}%" in pay
    assert f"不到 {rules.SETTLE_MIN_FEN / 100:g} 元先攒着" in pay
    assert f"完成后压 {rules.SETTLE_HOLD_DAYS} 天再结" in pay
    fee_tables = _tables("手续费与结算设置")
    assert {row[0]: row[1] for row in fee_tables[0]} == rules.SETTLE_CYCLES

    assert {row[0]: row[1] for row in DOC.table("对账")} == rules.RECON_STATUS
    assert f"差 {rules.RECON_DIFF_FEN} 分就算对不上" in DOC.section("对账")
    assert {row[0]: row[1] for row in DOC.table("结算")} == rules.SETTLEMENT_STATUS
