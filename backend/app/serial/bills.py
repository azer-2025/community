"""物业缴费（A）。"""

from ..models.bills import Bill, BillImport, BillPayment
from ..rules.bills import BILL_STATUS, PAID_VIA, PAYMENT_STATUS, RECEIPT_NOTE, RECEIPT_TITLE
from ..services.bills import money, period_label
from ..timeutil import iso


def bill_out(b: Bill) -> dict:
    return {
        "id": b.id,
        "house_id": b.house_id,
        "house": b.house.label,
        "fee_type": b.fee_type,
        "period": period_label(b.period_start, b.period_end),
        "amount": money(b.amount_fen),
        "amount_fen": b.amount_fen,
        "counter_paid_fen": b.counter_paid_fen,
        "due_fen": b.due_fen,
        "due_date": b.due_date.isoformat(),
        "status": b.status,
        "paid_via": b.paid_via,
        "paid_at": iso(b.paid_at),
        "calc": b.calc,
    }


def import_out(r: BillImport, staff_name: str) -> dict:
    return {
        "id": r.id,
        "filename": r.filename,
        "staff": staff_name,
        "created_at": iso(r.created_at),
        "total": r.total,
        "added": r.added,
        "updated": r.updated,
        "skipped": r.skipped,
        "failed": r.failed,
        "problems": r.problems,
    }


def mine_out(b: Bill, receipt_id: int | None = None) -> dict:
    """居民端看一笔账单：比后台多「怎么缴的」名字和电子收据（线上缴的）。"""
    return {
        **bill_out(b),
        "status_name": BILL_STATUS.get(b.status, b.status),
        "paid_via_name": PAID_VIA.get(b.paid_via or "", ""),
        "receipt_id": receipt_id,
    }


def payment_out(p: BillPayment) -> dict:
    """缴费单 / 电子收据：缴了哪几笔、各多少，谁缴的，收据号。"""
    return {
        "id": p.id,
        "house": p.house.label,
        "payer": p.payer,
        "amount_fen": p.amount_fen,
        "status": p.status,
        "status_name": PAYMENT_STATUS.get(p.status, p.status),
        "pay_no": p.pay_no,
        "receipt_no": p.receipt_no,
        "receipt_title": RECEIPT_TITLE,
        "receipt_note": RECEIPT_NOTE,
        "created_at": iso(p.created_at),
        "paid_at": iso(p.paid_at),
        "items": [
            {
                "bill_id": i.bill_id,
                "fee_type": i.bill.fee_type,
                "period": period_label(i.bill.period_start, i.bill.period_end),
                "amount_fen": i.amount_fen,
                "calc": i.bill.calc,
                "applied": i.applied,
            }
            for i in p.items
        ],
    }
