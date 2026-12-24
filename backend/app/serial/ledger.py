"""家庭账本转 JSON（D-131）。"""

from ..models.houses import Resident
from ..models.ledger import LedgerAdvice, LedgerEntry, LedgerReceipt
from ..rules import ledger as rules
from ..rules.ai_label import LABEL_TEXT
from ..rules.payments import BIZ
from ..timeutil import iso


def payment_out(e: LedgerEntry, order_path: str | None) -> dict | None:
    order = e.pay_order
    if order is None:
        return None
    out = {
        "paid_fen": e.amount_fen,
        "refunded_fen": e.refunded_fen,
        "net_fen": e.net_amount_fen,
    }
    if order.biz == "bills":
        return {**out, "bill_payment_id": order.biz_id}
    return {
        **out,
        "biz": order.biz,
        "biz_name": BIZ.get(order.biz, order.biz),
        "biz_id": order.biz_id,
        "pay_no": order.no,
        "order_path": order_path,
    }


def entry_out(e: LedgerEntry, names: dict[int, str], *, order_path: str | None = None) -> dict:
    return {
        "id": e.id,
        "kind": e.kind,
        "amount_fen": e.amount_fen,
        "payment": payment_out(e, order_path),
        "category": e.category,
        "category_name": rules.CATEGORIES.get(e.category, e.category),
        "merchant": e.merchant,
        "note": e.note,
        "spent_on": e.spent_on.isoformat(),
        "source": e.source,
        "source_name": rules.SOURCES.get(e.source, e.source),
        "by": names.get(e.created_by, ""),
        "created_at": iso(e.created_at),
    }


def names_of(people: list[Resident]) -> dict[int, str]:
    return {r.id: r.name for r in people}


def receipt_out(r: LedgerReceipt) -> dict:
    return {
        "id": r.id,
        "result": r.result,
        "entry_id": r.entry_id,
        "label": "AI 识别",
        "tip": "请核对金额和日期，以小票为准",
    }


def advice_out(a: LedgerAdvice | None) -> dict | None:
    if a is None:
        return None
    return {
        "month": a.month,
        "tips": a.tips,
        "entries": a.entries,
        "created_at": iso(a.created_at),
        "label": LABEL_TEXT,
    }
