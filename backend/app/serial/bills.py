"""物业缴费（A）。"""

from ..models.bills import Bill, BillImport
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
