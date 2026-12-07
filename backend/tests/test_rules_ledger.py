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
    assert table["事项"] == f"不超过 {rules.MERCHANT_MAX} 字"
    assert table["备注"] == f"不超过 {rules.NOTE_MAX} 字"
    assert table["最早记到"] == f"{rules.BACKDATE_DAYS} 天前"
    assert "、".join(rules.SOURCES.values()) in DOC.section("记一笔")


def test_receipt():
    table = {row[0]: row[1] for row in DOC.table("拍小票")}
    assert number(table["单张照片"], "MB") == rules.RECEIPT_PHOTO_MAX_MB == BUCKETS["ledger"].max_mb


def test_import_removed():
    assert rules.IMPORT_REMOVED_MESSAGE in DOC.section("历史导入账单")


def test_advice():
    table = {row[0]: row[1] for row in DOC.table("月度分析与节省建议")}
    assert number(table["建议条数"], "条") == rules.ADVICE_TIPS
    assert number(table["本月至少记了"], "笔支出") == rules.ADVICE_MIN_ENTRIES
