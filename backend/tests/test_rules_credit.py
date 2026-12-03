"""积分规则双写比对（D-248）：`app/rules/credit.py` 和 `docs/rules/credit.md` 必须一致。"""

from pathlib import Path

from app.rules import credit as rules

DOC = Path(__file__).resolve().parents[2] / "docs" / "rules" / "credit.md"


def text() -> str:
    return DOC.read_text(encoding="utf-8")


def test_doc_exists():
    assert DOC.exists(), "docs/rules/credit.md 不存在"


def test_hold_status_matches_doc():
    body = text()
    for s in rules.HOLD_STATUS:
        assert f"`{s}`" in body, f"文档里没有预扣状态 {s}"


def test_batch_and_ledger_kinds_in_doc():
    body = text()
    for k in rules.BATCH_KINDS:
        assert f"`{k}`" in body, f"文档里没有批次来源 {k}"
    for k in rules.LEDGER_KINDS:
        assert f"`{k}`" in body, f"文档里没有流水种类 {k}"


def test_every_price_is_in_doc_with_same_number():
    body = text()
    for action, points in rules.PRICES.items():
        rows = [line for line in body.splitlines() if f"`{action}`" in line]
        assert rows, f"文档里没有动作 {action}"
        assert any(f"| {points} |" in line for line in rows), f"{action} 的积分和代码不一致（代码 {points}）"


def test_grant_and_timeout_documented():
    body = text()
    assert str(rules.MONTH_GRANT) in body, "文档里没写月赠数量"
    assert "10 分钟" in body, "文档里没写预扣超时"
