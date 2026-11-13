"""docs/rules/ledger.md 与 app/rules/ledger.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import ledger as rules
from app.storage.buckets import BUCKETS

DOC = RulesDoc("ledger")


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_categories():
    table = {row[0]: row[1].split("、") for row in DOC.table("收支分类")}
    assert table[rules.KINDS["expense"]] == list(rules.EXPENSE_CATEGORIES.values())
    assert table[rules.KINDS["income"]] == list(rules.INCOME_CATEGORIES.values())
    assert set(table) == set(rules.KINDS.values())


def test_entry_limits():
    table = {row[0]: row[1] for row in DOC.table("记一笔")}
    assert table["单笔金额"] == f"不超过 {rules.AMOUNT_MAX_FEN // 100} 元"
    assert table["商家"] == f"不超过 {rules.MERCHANT_MAX} 字"
    assert table["备注"] == f"不超过 {rules.NOTE_MAX} 字"
    assert table["最早记到"] == f"{rules.BACKDATE_DAYS} 天前"
    assert "、".join(rules.SOURCES.values()) in DOC.section("记一笔")


def test_receipt():
    table = {row[0]: row[1] for row in DOC.table("拍小票")}
    assert number(table["单张照片"], "MB") == rules.RECEIPT_PHOTO_MAX_MB == BUCKETS["ledger"].max_mb


def _pairs(header: str) -> dict[str, str]:
    """「导入账单」一节里表头是 header 的那张表：第一列 → 第二列，读到下一张表的表头为止。"""
    lines = [ln for ln in DOC.section("导入账单").splitlines() if ln.startswith("|")]
    out = {}
    i = lines.index(header) + 2
    while i < len(lines) and not (i + 1 < len(lines) and lines[i + 1].startswith("|---")):
        cells = [c.strip() for c in lines[i].strip("|").split("|")]
        out[cells[0]] = cells[1]
        i += 1
    return out


def test_import():
    table = {row[0]: row[1] for row in DOC.table("导入账单")}
    assert number(table["文件大小"], "KB") == rules.IMPORT_MAX_KB
    assert number(table["最多"], "行") == rules.IMPORT_ROWS_MAX
    text = DOC.section("导入账单")
    for word in rules.IMPORT_SKIP_STATUS:
        assert f"「{word}」" in text
    names = {"时间": "time", "收/支": "direction", "金额": "amount", "商家": "merchant", "商品": "goods"}
    names |= {"分类": "category", "状态": "status", "单号": "trade_no"}
    columns = _pairs("| 列 | 认这些表头 |")
    assert {names[k]: tuple(v.split("、")) for k, v in columns.items()} == rules.IMPORT_COLUMNS


def test_alipay_and_keywords():
    alipay = _pairs("| 交易分类 | 记成 |")
    assert alipay == {k: rules.EXPENSE_CATEGORIES[v] for k, v in rules.ALIPAY_CATEGORIES.items()}
    keywords = _pairs("| 分类 | 带这些字 |")
    assert {k: tuple(v.split("、")) for k, v in keywords.items()} == {
        rules.EXPENSE_CATEGORIES[k]: v for k, v in rules.IMPORT_KEYWORDS.items()
    }


def test_advice():
    table = {row[0]: row[1] for row in DOC.table("月度分析与节省建议")}
    assert number(table["建议条数"], "条") == rules.ADVICE_TIPS
    assert number(table["本月至少记了"], "笔支出") == rules.ADVICE_MIN_ENTRIES
