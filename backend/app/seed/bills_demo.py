"""给联调房屋补一组生活缴费演示数据。

已有开发库运行：``python -m app.seed.bills_demo``。
房屋已经有账单时直接跳过，不会和 ``seed/bills.py`` 的空库数据重复。
"""

import random
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.bills import Bill, BillPayment, BillPaymentItem
from ..models.houses import Resident
from ..models.payments import PayOrder
from ..rules.payments import PAY_WITHIN
from ..services import household, ledger, notify
from ..timeutil import cn_date

REQUIRES: tuple[str, ...] = ("bills", "houses")
PRICE_FEN = 180


def _month(today: date, back: int) -> date:
    number = today.year * 12 + today.month - 1 - back
    return date(number // 12, number % 12 + 1, 1)


def _month_end(month_start: date) -> date:
    return _month(month_start, -1) - timedelta(days=1)


def _resident(db: Session) -> Resident | None:
    row = db.get(Resident, 900001)
    if row is not None:
        return row
    return db.scalar(select(Resident).where(Resident.activated).order_by(Resident.id))


def _online_payment(
    db: Session,
    resident: Resident,
    bills: list[Bill],
    paid_at: datetime,
) -> BillPayment:
    amount = sum(bill.amount_fen for bill in bills)
    payment = BillPayment(
        house_id=resident.house_id,
        resident_id=resident.id,
        house_group=household.group_of(resident),
        payer=resident.name,
        amount_fen=amount,
        status="paid",
        created_at=paid_at,
        paid_at=paid_at,
        items=[BillPaymentItem(bill_id=bill.id, amount_fen=bill.amount_fen, applied=True) for bill in bills],
    )
    db.add(payment)
    db.flush()
    payment.receipt_no = f"SJ{cn_date(paid_at):%Y%m%d}{payment.id:06d}"
    order = PayOrder(
        no=f"P{cn_date(paid_at):%Y%m%d}BILL{payment.id:04d}",
        biz="bills",
        biz_id=payment.id,
        subject=f"{resident.house.label} " + "、".join(dict.fromkeys(bill.fee_type for bill in bills)),
        amount_fen=amount,
        channel="mock",
        status="paid",
        resident_id=resident.id,
        created_at=paid_at,
        expires_at=paid_at + PAY_WITHIN,
        paid_at=paid_at,
    )
    db.add(order)
    db.flush()
    payment.pay_no = order.no
    for bill in bills:
        bill.status = "paid"
        bill.paid_via = "online"
        bill.paid_at = paid_at
        bill.updated_at = paid_at
    ledger.record_bill_payment(
        db,
        order,
        house_id=resident.house_id,
        house_group=household.group_of(resident),
        paid_on=cn_date(paid_at),
    )
    return payment


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    del rng
    resident = _resident(db)
    if resident is None or db.scalar(select(Bill).where(Bill.house_id == resident.house_id)):
        return
    today = cn_date(now)
    house = resident.house
    area = house.area or 89.2
    property_fee = round(area * PRICE_FEN * 3)
    calc = f"{area}㎡ × {PRICE_FEN / 100:.2f} 元/㎡·月 × 3 个月"

    previous_quarter = Bill(
        house_id=house.id,
        fee_type="物业服务费",
        period_start=_month(today, 4),
        period_end=_month(today, 2),
        amount_fen=property_fee,
        due_date=_month_end(_month(today, 3)),
        calc=calc,
        created_at=now - timedelta(days=100),
        updated_at=now - timedelta(days=76),
    )
    current_quarter = Bill(
        house_id=house.id,
        fee_type="物业服务费",
        period_start=_month(today, 1),
        period_end=_month(today, -1),
        amount_fen=property_fee,
        counter_paid_fen=20_000,
        due_date=_month_end(_month(today, 0)),
        calc=calc,
        created_at=now - timedelta(days=36),
        updated_at=now - timedelta(days=4),
    )
    utilities = [
        Bill(
            house_id=house.id,
            fee_type="公摊水电",
            period_start=_month(today, back),
            period_end=_month(today, back),
            amount_fen=amount,
            due_date=_month_end(_month(today, back - 1)),
            calc="电梯、楼道照明、二次供水按户均摊",
            created_at=now - timedelta(days=back * 30 + 3),
            updated_at=now - timedelta(days=back * 30 + 3),
        )
        for back, amount in ((0, 3_680), (1, 3_145), (2, 2_960), (3, 3_280))
    ]
    db.add_all([previous_quarter, current_quarter, *utilities])
    db.flush()

    _online_payment(
        db,
        resident,
        [previous_quarter],
        now - timedelta(days=76, hours=3),
    )
    utilities[2].status = "paid"
    utilities[2].paid_via = "counter"
    utilities[2].counter_paid_fen = utilities[2].amount_fen
    utilities[2].paid_at = now - timedelta(days=48)
    _online_payment(
        db,
        resident,
        [utilities[1], utilities[3]],
        now - timedelta(days=18, hours=2),
    )

    messages = notify.send(
        db,
        biz="bills",
        title="本月生活账单已生成",
        body=f"{house.label} 有 {2} 笔待缴账单，可在生活缴费中一起支付。",
        link="/s/bills/",
        channels=("app",),
        resident=resident,
    )
    for message in messages:
        message.created_at = now - timedelta(hours=2)


if __name__ == "__main__":
    from ..config import DEV_MODE
    from ..db import SessionLocal
    from ..timeutil import utcnow

    if not DEV_MODE:
        raise SystemExit("仅可在开发环境生成演示数据")
    with SessionLocal() as session:
        seed(session, random.Random(0), utcnow())
        session.commit()
        resident = _resident(session)
        bills = list(session.scalars(select(Bill).where(Bill.house_id == resident.house_id)))
        payments = list(session.scalars(select(BillPayment).where(BillPayment.house_id == resident.house_id)))
        print(f"生活缴费演示数据已就位：{resident.house.label}，账单 {len(bills)} 笔，线上缴费记录 {len(payments)} 笔")
