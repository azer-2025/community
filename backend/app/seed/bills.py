"""物业缴费演示数据（A，D-130、D-137）：1 栋每户近几期的账单，演示居民家有待缴的、部分在前台交过只缴剩下的、
前台已缴的，还有一笔上个季度在线上缴过、带电子收据的。

周期按「现在」往前推，演示服务器哪天打开都是近几个月的账单。每户的单价、面积按房屋台账算，记下怎么算的（calc）。
"""

import random
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.bills import Bill, BillPayment, BillPaymentItem
from ..models.houses import Building, House, Resident
from ..models.payments import PayOrder
from ..rules.payments import PAY_WITHIN
from ..timeutil import cn_date

REQUIRES = ("houses",)
DEMO_BUILDING = "1栋"  # 和 routers/dev_demo.py 的演示楼一致
PRICE_FEN = 180  # 物业服务费 1.80 元/㎡·月（演示）
HOUSES = 30  # 给前多少户出账单


def _month(today: date, back: int) -> date:
    """往前数 back 个月（负数往后）那个月的 1 号。"""
    n = today.year * 12 + today.month - 1 - back
    return date(n // 12, n % 12 + 1, 1)


def _month_end(first: date) -> date:
    nxt = _month(first, -1)
    return nxt - timedelta(days=1)


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    houses = list(
        db.scalars(select(House).join(Building).where(Building.name == DEMO_BUILDING).order_by(House.id).limit(HOUSES))
    )
    if not houses:
        return
    demo = db.scalars(
        select(Resident).where(Resident.house_id.in_([h.id for h in houses]), Resident.activated).order_by(Resident.id)
    ).first()
    today = cn_date(now)
    this = _month(today, 0)
    due = _month_end(this)
    for house in houses:
        area = house.area or round(rng.uniform(62, 128), 1)
        fee = round(area * PRICE_FEN * 3)
        calc = f"{area}㎡ × {PRICE_FEN / 100:.2f} 元/㎡·月 × 3 个月"
        # 上一季度物业费：前台已缴
        db.add(
            Bill(house_id=house.id, fee_type="物业服务费", period_start=_month(today, 4), period_end=_month(today, 2),
                 amount_fen=fee, counter_paid_fen=fee, due_date=_month_end(_month(today, 3)), status="paid",
                 paid_via="counter", paid_at=now - timedelta(days=rng.randint(40, 70)), calc=calc)
        )  # fmt: skip
        # 本季度物业费：待缴（有的户在前台先交了一部分）
        is_demo = demo is not None and house.id == demo.house_id
        part = 20000 if is_demo else (rng.choice([0, 0, 0, 10000]))
        db.add(
            Bill(house_id=house.id, fee_type="物业服务费", period_start=_month(today, 1), period_end=_month(today, -1),
                 amount_fen=fee, counter_paid_fen=min(part, fee - 100), due_date=due, calc=calc)
        )  # fmt: skip
        # 公摊水电：上个月待缴；三个月前的看是不是演示户，演示户在线上缴过
        for back in (1, 2, 3):
            amount = rng.randint(1800, 4200)
            start = _month(today, back)
            bill = Bill(house_id=house.id, fee_type="公摊水电", period_start=start, period_end=start,
                        amount_fen=amount, due_date=_month_end(_month(today, back - 1)),
                        calc="电梯、楼道照明、二次供水按户均摊")  # fmt: skip
            if back > 1 and not (is_demo and back == 3):
                bill.status, bill.paid_via, bill.counter_paid_fen = "paid", "counter", amount
                bill.paid_at = now - timedelta(days=back * 25)
            db.add(bill)
            if is_demo and back == 3:
                db.flush()
                _paid_online(db, demo, bill, now - timedelta(days=58))
    db.flush()


def _paid_online(db: Session, me: Resident, bill: Bill, at: datetime) -> None:
    """演示户三个月前在线上缴的那笔：缴费单、支付单、电子收据都齐（模拟支付）。"""
    payment = BillPayment(house_id=me.house_id, resident_id=me.id, payer=me.name, amount_fen=bill.amount_fen,
                          status="paid", created_at=at, paid_at=at,
                          items=[BillPaymentItem(bill_id=bill.id, amount_fen=bill.amount_fen, applied=True)])  # fmt: skip
    db.add(payment)
    db.flush()
    payment.receipt_no = f"SJ{cn_date(at):%Y%m%d}{payment.id:06d}"
    order = PayOrder(no=f"P{cn_date(at):%Y%m%d}DEMO{payment.id:04d}", biz="bills", biz_id=payment.id,
                     subject=f"{me.house.label} 公摊水电", amount_fen=bill.amount_fen, channel="mock", status="paid",
                     resident_id=me.id, created_at=at, expires_at=at + PAY_WITHIN, paid_at=at)  # fmt: skip
    db.add(order)
    payment.pay_no = order.no
    bill.status, bill.paid_via, bill.paid_at = "paid", "online", at
