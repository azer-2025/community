"""物业缴费 · 居民线上缴（A3-51～A3-53，D-107、D-137，docs/rules/bills.md「居民线上缴费」）。

- 谁能看、谁能缴：绑定这套房的人（业主、家属、租户）都能看这套房的账单、都能缴（D-107）；别的房的和不存在一样。
- 合并缴费：居民勾几笔待缴账单 → 中台按每笔「应收 − 前台已收」加起来建缴费单和支付单（payments biz=bills），前端传的金额不认；
- 支付渠道回调（`@payments.on_paid("bills")`，和记账同一个事务）：这几笔账单记成线上已缴，出电子收据号；
  同一笔回调重复来由 payments 只记一次，这里再判一次状态，记过的不再记。
- 付款期间账单变了（财务重新导入改了金额、前台已经收了）的不自动记已缴，明细标「没记上」，留给财务对账。
"""

from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..models.bills import Bill, BillPayment, BillPaymentItem
from ..models.houses import House, Resident
from ..models.payments import PayOrder
from ..rules.bills import BILL_STATUS, FEE_TYPES, PAY_MAX_BILLS
from ..timeutil import cn_date, cn_day_start, utcnow
from . import household, ledger, notify, payments
from .bills import money, period_label

BIZ = "bills"


def house_bills(db: Session, me: Resident, status: str = "") -> list[Bill]:
    """本户账单：待缴的按到期日先后，已缴的按缴费时间新的在前。"""
    if status and status not in BILL_STATUS:
        raise HTTPException(400, f"状态只能是 {' / '.join(BILL_STATUS)}")
    stmt = (
        select(Bill).where(Bill.house_id == me.house_id).options(selectinload(Bill.house).selectinload(House.building))
    )
    if status:
        stmt = stmt.where(Bill.status == status)
    rows = list(db.scalars(stmt))
    fee_order = {f: i for i, f in enumerate(FEE_TYPES)}
    unpaid = sorted((b for b in rows if b.status == "unpaid"), key=lambda b: (b.due_date, fee_order.get(b.fee_type, 9)))
    paid = sorted((b for b in rows if b.status == "paid"), key=lambda b: b.paid_at or b.updated_at, reverse=True)
    return unpaid + paid


def get_bill(db: Session, me: Resident, bill_id: int) -> Bill:
    bill = db.get(Bill, bill_id)
    if bill is None or bill.house_id != me.house_id:
        raise HTTPException(404, "没有这笔账单")
    return bill


def receipt_of(db: Session, bill: Bill) -> BillPayment | None:
    """线上缴的账单是哪张缴费单缴的（看收据用）。"""
    return db.scalars(
        select(BillPayment)
        .join(BillPaymentItem, BillPaymentItem.payment_id == BillPayment.id)
        .where(BillPaymentItem.bill_id == bill.id, BillPaymentItem.applied, BillPayment.status == "paid")
    ).first()


def _open_payments(db: Session, bill_ids: list[int]) -> list[BillPayment]:
    """含这几笔账单、还没付完的缴费单（先把过了付款期限的关掉）。"""
    found = list(
        db.scalars(
            select(BillPayment)
            .join(BillPaymentItem, BillPaymentItem.payment_id == BillPayment.id)
            .where(BillPaymentItem.bill_id.in_(bill_ids), BillPayment.status == "unpaid")
            .distinct()
        )
    )
    still = []
    for p in found:
        order = payments.by_no(db, p.pay_no)
        if order is not None:
            payments.expire(db, order)
        if p.status == "unpaid":
            still.append(p)
    return still


def payment_group(db: Session, payment: BillPayment) -> str | None:
    if payment.house_group is not None:
        return payment.house_group
    payer = db.get(Resident, payment.resident_id)
    if payer is not None and payer.house_id == payment.house_id:
        return household.group_of(payer)
    return None


def start(db: Session, me: Resident, bill_ids: list[int]) -> tuple[BillPayment, PayOrder]:
    """勾选的几笔合并缴：建缴费单和支付单（同一个事务）。金额按此刻库里的账单算。"""
    ids = list(dict.fromkeys(bill_ids))
    if not ids:
        raise HTTPException(400, "先勾选要缴的账单")
    if len(ids) > PAY_MAX_BILLS:
        raise HTTPException(400, f"一次最多合并缴 {PAY_MAX_BILLS} 笔")
    bills = list(db.scalars(select(Bill).where(Bill.id.in_(ids), Bill.house_id == me.house_id)))
    if len(bills) != len(ids):
        raise HTTPException(404, "有账单不是你家的，或已经没有了，请刷新")
    if any(b.status != "unpaid" or b.due_fen <= 0 for b in bills):
        raise HTTPException(409, "有账单已经缴过了，请刷新后再缴")
    group = household.group_of(me)
    for p in _open_payments(db, ids):
        order = payments.by_no(db, p.pay_no)
        if (
            payment_group(db, p) == group
            and {i.bill_id for i in p.items} == set(ids)
            and p.amount_fen == sum(b.due_fen for b in bills)
        ):
            return p, order  # 同一住户组选了同样账单、金额没变：接着付原来那张
        if payments.close(db, order):
            p.status = "closed"
        elif order.status in ("paid", "refunded"):
            raise HTTPException(409, "原缴费单已支付，请刷新账单")
    bills.sort(key=lambda b: (b.due_date, b.id))
    payment = BillPayment(
        house_id=me.house_id,
        resident_id=me.id,
        payer=me.name,
        house_group=group,
        amount_fen=sum(b.due_fen for b in bills),
        items=[BillPaymentItem(bill_id=b.id, amount_fen=b.due_fen) for b in bills],
    )
    db.add(payment)
    db.flush()
    fees = "、".join(dict.fromkeys(b.fee_type for b in bills))
    subject = f"{bills[0].house.label} {fees}" + (f" 等 {len(bills)} 笔" if len(bills) > 1 else "")
    order = payments.create(
        db, biz=BIZ, biz_id=payment.id, subject=subject, amount_fen=payment.amount_fen, resident_id=me.id
    )
    payment.pay_no = order.no
    db.commit()
    return payment, order


@payments.on_paid(BIZ)
def _paid(db: Session, order: PayOrder) -> None:
    payment = db.get(BillPayment, order.biz_id)
    if payment.status == "paid":
        return
    now = order.paid_at or utcnow()
    payment.status, payment.paid_at = "paid", now
    payment.receipt_no = f"SJ{cn_date(now):%Y%m%d}{payment.id:06d}"
    applied = 0
    for item in payment.items:
        bill = item.bill
        if bill.status == "unpaid" and bill.due_fen == item.amount_fen:
            bill.status, bill.paid_via, bill.paid_at, bill.updated_at = "paid", "online", now, now
            item.applied = True
            applied += 1
    payer = db.get(Resident, payment.resident_id)
    group = payment_group(db, payment)
    if group is not None:
        ledger.record_bill_payment(db, order, house_id=payment.house_id, house_group=group, paid_on=cn_date(now))
    if payer is not None and payer.house_id == payment.house_id:
        left = len(payment.items) - applied
        notify.send(
            db,
            biz=BIZ,
            title="物业费缴好了",
            body=f"{payment.house.label} 缴了 {applied} 笔，共 {money(order.amount_fen)} 元，电子收据在缴费记录里。"
            + (f"有 {left} 笔付款期间账单变了，物业财务核对后联系你。" if left else ""),
            link=f"/s/bills/receipts/{payment.id}",
            resident=payer,
        )


@payments.on_closed(BIZ)
def _closed(db: Session, order: PayOrder) -> None:
    payment = db.get(BillPayment, order.biz_id)
    if payment.status == "unpaid":
        payment.status = "closed"


def my_payments(db: Session, me: Resident, start: date | None = None, end: date | None = None) -> list[BillPayment]:
    """本户已支付的记录，筛选区间按北京时间，包含首尾日期。"""
    if start and end and start > end:
        raise HTTPException(400, "开始日期不能晚于结束日期")
    stmt = (
        select(BillPayment)
        .where(BillPayment.house_id == me.house_id, BillPayment.status == "paid")
        .options(selectinload(BillPayment.items).selectinload(BillPaymentItem.bill))
        .order_by(BillPayment.paid_at.desc(), BillPayment.id.desc())
    )
    if start and start != date.min:
        stmt = stmt.where(BillPayment.paid_at >= cn_day_start(start))
    if end and end != date.max:
        stmt = stmt.where(BillPayment.paid_at < cn_day_start(end + timedelta(days=1)))
    if start is None and end is None:
        stmt = stmt.limit(50)
    return list(db.scalars(stmt))


def get_payment(db: Session, me: Resident, payment_id: int) -> BillPayment:
    payment = db.get(BillPayment, payment_id)
    if payment is None or payment.house_id != me.house_id:
        raise HTTPException(404, "没有这条缴费记录")
    if payment.status == "unpaid":
        order = payments.by_no(db, payment.pay_no)
        if order is not None:
            payments.expire(db, order)
            db.refresh(payment)
    return payment


def summary(bills: list[Bill]) -> dict:
    unpaid = [b for b in bills if b.status == "unpaid"]
    return {
        "unpaid": len(unpaid),
        "unpaid_fen": sum(b.due_fen for b in unpaid),
        "next_due": min((b.due_date for b in unpaid), default=None),
    }


def bill_brief(b: Bill) -> str:
    """一句话说一笔账单，管家回答用：「物业服务费 2026年10–12月 待缴 483.84 元（11 月 30 日前）」。"""
    when = period_label(b.period_start, b.period_end)
    if b.status == "paid":
        return f"{b.fee_type} {when} 已缴（{'线上' if b.paid_via == 'online' else '前台'}）"
    return f"{b.fee_type} {when} 待缴 {money(b.due_fen)} 元（{b.due_date.month} 月 {b.due_date.day} 日前）"
