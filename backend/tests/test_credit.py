"""积分预扣与流水（D-248）：先扣快到期的、原子扣减、幂等、超时释放、过期只清对应批次。"""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.models.credit import CreditBatch, CreditHold, CreditHoldLine, CreditLedger, MerchantCreditAccount
from app.models.merchant import Merchant
from app.services import credit
from app.timeutil import utcnow


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    for model in (Merchant, MerchantCreditAccount, CreditBatch, CreditHold, CreditHoldLine, CreditLedger):
        model.__table__.create(engine)
    with Session(engine) as s:
        yield s


def add_batch(db, merchant_id=1, amount=10, days=30, kind="grant_promo"):
    # 有账户才计费：没账户的商户不扣钱（试点之外）
    if db.scalar(select(MerchantCreditAccount).where(MerchantCreditAccount.merchant_id == merchant_id)) is None:
        db.add(MerchantCreditAccount(merchant_id=merchant_id, granted_at=utcnow()))
        db.commit()
    b = CreditBatch(
        merchant_id=merchant_id,
        kind=kind,
        amount=amount,
        remaining=amount,
        granted_at=utcnow(),
        expires_at=utcnow() + timedelta(days=days),
        note="",
    )
    db.add(b)
    db.commit()
    return b


def test_hold_takes_from_earliest_expiring_first(db):
    soon = add_batch(db, amount=5, days=1)
    later = add_batch(db, amount=10, days=60)
    h = credit.hold(db, 1, "ai_chat", amount=7)
    assert h is not None and h.amount == 7
    db.refresh(soon)
    db.refresh(later)
    assert soon.remaining == 0  # 快过期的先花完
    assert later.remaining == 8
    lines = db.scalars(select(CreditHoldLine).where(CreditHoldLine.hold_id == h.id)).all()
    assert sorted(line.amount for line in lines) == [2, 5]


def test_hold_returns_none_when_not_enough(db):
    add_batch(db, amount=3)
    assert credit.hold(db, 1, "ai_image", amount=30) is None
    assert credit.balance(db, 1) == 3  # 没冻成功，余额不动


def test_confirm_keeps_deduction_and_marks_ledger(db):
    add_batch(db, amount=10)
    h = credit.hold(db, 1, "ai_chat", amount=5, idempotency_key="chat:1")
    assert credit.confirm(db, h.id) is True
    assert credit.balance(db, 1) == 5
    (row,) = db.scalars(select(CreditLedger).where(CreditLedger.hold_id == h.id)).all()
    assert row.kind == "consume" and row.delta == -5 and row.status == "confirmed"


def test_release_returns_points(db):
    add_batch(db, amount=10)
    h = credit.hold(db, 1, "ai_marketing", amount=8)
    assert credit.release(db, h.id) is True
    assert credit.balance(db, 1) == 10


def test_late_callback_after_release_is_ignored(db):
    add_batch(db, amount=10)
    h = credit.hold(db, 1, "ai_chat", amount=5)
    credit.release(db, h.id)
    assert credit.confirm(db, h.id) is False  # 释放后迟到的确认要忽略
    assert credit.balance(db, 1) == 10


def test_idempotency_key_prevents_double_hold(db):
    add_batch(db, amount=20)
    assert credit.hold(db, 1, "ai_chat", amount=5, idempotency_key="chat:9") is not None
    assert credit.hold(db, 1, "ai_chat", amount=5, idempotency_key="chat:9") is None
    assert credit.balance(db, 1) == 15  # 只扣了一次


def test_expire_only_touches_expired_batch(db):
    old = add_batch(db, amount=4, days=1)
    fresh = add_batch(db, amount=6, days=30)
    later = utcnow() + timedelta(days=2)
    assert credit.expire(db, now=later) == 4
    db.refresh(old)
    db.refresh(fresh)
    assert old.remaining == 0 and fresh.remaining == 6
    assert credit.balance(db, 1, now=later) == 6


def test_timeout_release_returns_points(db):
    add_batch(db, amount=10)
    h = credit.hold(db, 1, "ai_chat", amount=5)
    assert credit.release_timeouts(db, now=h.expires_at + timedelta(seconds=1)) == 1
    assert credit.balance(db, 1) == 10


def test_charge_confirms_on_success(db):
    add_batch(db, amount=20)
    with credit.charge(db, 1, "ai_chat"):
        pass
    assert credit.balance(db, 1) == 15  # 5 分扣掉了
    (row,) = db.scalars(select(CreditLedger).where(CreditLedger.kind == "consume")).all()
    assert row.status == "confirmed" and row.delta == -5


def test_charge_releases_on_failure(db):
    add_batch(db, amount=20)
    try:
        with credit.charge(db, 1, "ai_chat"):
            raise RuntimeError("模型挂了")
    except RuntimeError:
        pass
    assert credit.balance(db, 1) == 20  # 全部退回


def test_charge_raises_when_not_enough(db):
    add_batch(db, amount=3)
    with pytest.raises(credit.InsufficientCredits) as exc:
        credit.charge(db, 1, "ai_image")
    assert exc.value.need == 30 and exc.value.have == 3
    assert credit.balance(db, 1) == 3


def test_charge_is_idempotent(db):
    add_batch(db, amount=20)
    with credit.charge(db, 1, "ai_chat", idempotency_key="k1"):
        pass
    with credit.charge(db, 1, "ai_chat", idempotency_key="k1"):
        pass
    assert credit.balance(db, 1) == 15  # 只扣一次


def test_grant_month_only_on_first_day(db):
    # 不是 1 号：不发
    assert credit.grant_month(db, now=datetime(2026, 12, 5, 1, 0, tzinfo=UTC).replace(tzinfo=None)) == 0
    assert credit.balance(db, 1) == 0


def test_grant_month_idempotent(db):
    db.add(
        Merchant(
            id=1,
            name="测试商户",
            credit_code="91420100MA4K000001",
            contact_name="张三",
            contact_phone="13900000000",
            category="餐饮",
            status="approved",
        )
    )
    db.commit()
    now = datetime(2026, 12, 1, 0, 30, tzinfo=UTC).replace(tzinfo=None)
    assert credit.grant_month(db, now=now) == 1
    assert credit.balance(db, 1) == 500
    # 同月再跑：不重复发
    assert credit.grant_month(db, now=now) == 0
    assert credit.balance(db, 1) == 500


def test_expire_job_clears_only_expired(db):
    from datetime import UTC, datetime

    old = add_batch(db, amount=4, days=1)
    fresh = add_batch(db, amount=6, days=30)
    later = datetime(2026, 12, 31, 0, 30, tzinfo=UTC).replace(tzinfo=None)
    # 直接调任务函数：说明该清的清、该留的留
    credit.expire(db, now=later)
    db.refresh(old)
    db.refresh(fresh)
    assert old.remaining == 0
    assert fresh.remaining == 6
