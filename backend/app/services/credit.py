"""商户 AI 积分：预扣、确认、释放、过期（D-248）。

规格：`docs/issues/B-credits-spec-for-A.md`（v3）。四条硬要求，全在这里：

1. **原子扣减**：`update credit_batch set remaining = remaining - :n where remaining >= :n`，
   不看"先查再改"——并发两句同时扣，先查再改会扣成负数。
2. **幂等靠唯一键**：`idempotency_key` 冲突即视为已扣，不靠调度锁。
3. **先扣快到期的**：按 `expires_at` 排队，月赠先于运营赠送。
4. **释放后迟到回调要忽略**：只有 `pending` 的预扣能确认/释放，别的状态直接返回 False。
"""

import logging
from datetime import datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..models.credit import CreditBatch, CreditHold, CreditHoldLine, CreditLedger, MerchantCreditAccount
from ..rules.credit import EXPIRE_AT, GRANT_AT, GRANT_DAY, HOLD_STATUS, HOLD_TIMEOUT_MINUTES, MONTH_GRANT, PRICES
from ..timeutil import cn_date, utcnow
from . import jobs

log = logging.getLogger(__name__)


def balance(db: Session, merchant_id: int, *, now: datetime | None = None) -> int:
    """余额 = 未过期批次的 remaining 之和（账户上没有 balance 字段，D-248）。"""
    now = now or utcnow()
    q = select(func.coalesce(func.sum(CreditBatch.remaining), 0)).where(CreditBatch.merchant_id == merchant_id)
    q = q.where((CreditBatch.expires_at.is_(None)) | (CreditBatch.expires_at > now))
    return int(db.scalar(q) or 0)


def _batches_for(db: Session, merchant_id: int, now: datetime) -> list[CreditBatch]:
    """按有效期从近到远排（FIFO）：先花快过期的。"""
    q = (
        select(CreditBatch)
        .where(CreditBatch.merchant_id == merchant_id, CreditBatch.remaining > 0)
        .where((CreditBatch.expires_at.is_(None)) | (CreditBatch.expires_at > now))
        .order_by(CreditBatch.expires_at.is_(None), CreditBatch.expires_at, CreditBatch.id)
    )
    return list(db.scalars(q))


def hold(
    db: Session,
    merchant_id: int,
    action: str,
    *,
    amount: int,
    ref_type: str | None = None,
    ref_id: int | None = None,
    idempotency_key: str | None = None,
    now: datetime | None = None,
) -> CreditHold | None:
    """冻结 amount 分。余额不够返回 None（调用方据此走降级，不是报错）。"""
    now = now or utcnow()
    if idempotency_key:
        same = db.scalar(select(CreditLedger).where(CreditLedger.idempotency_key == idempotency_key))
        if same is not None:
            log.info("同一动作重复提交，不重复扣：%s", idempotency_key)
            return None
    if balance(db, merchant_id, now=now) < amount:
        return None
    h = CreditHold(
        merchant_id=merchant_id,
        action=action,
        amount=amount,
        status="pending",
        ref_type=ref_type,
        ref_id=ref_id,
        expires_at=now + timedelta(minutes=HOLD_TIMEOUT_MINUTES),
        at=now,
    )
    db.add(h)
    db.flush()
    left = amount
    for b in _batches_for(db, merchant_id, now):
        if left <= 0:
            break
        take = min(b.remaining, left)
        # 原子扣：只有 remaining 还够才扣得动，并发下不会扣成负数
        hit = db.execute(
            update(CreditBatch)
            .where(CreditBatch.id == b.id, CreditBatch.remaining >= take)
            .values(remaining=CreditBatch.remaining - take)
        ).rowcount
        if not hit:  # 被别的请求抢先扣走了，换下一批
            continue
        db.add(CreditHoldLine(hold_id=h.id, batch_id=b.id, amount=take))
        left -= take
    if left > 0:  # 理论上不会，余额检查过了；真出现就整体回滚，不留半截冻扣
        raise RuntimeError(f"冻结不完整，还差 {left} 分（商户 {merchant_id}）")
    if idempotency_key:
        db.add(
            CreditLedger(
                merchant_id=merchant_id,
                hold_id=h.id,
                kind="consume",
                action=action,
                delta=-amount,
                status="pending",
                ref_type=ref_type,
                ref_id=ref_id,
                idempotency_key=idempotency_key,
                at=now,
            )
        )
    db.commit()
    return h


def confirm(db: Session, hold_id: int, *, now: datetime | None = None) -> bool:
    """动作成功：预扣转正。已经是别的状态的（释放过又迟到的回调）直接忽略。"""
    now = now or utcnow()
    h = db.get(CreditHold, hold_id)
    if h is None or h.status != "pending":
        return False
    h.status = "confirmed"
    ledger = db.scalar(select(CreditLedger).where(CreditLedger.hold_id == hold_id))
    if ledger is not None:
        ledger.status = "confirmed"
    else:  # 没带幂等键的动作，这里补一条正式流水
        db.add(
            CreditLedger(
                merchant_id=h.merchant_id,
                hold_id=h.id,
                kind="consume",
                action=h.action,
                delta=-h.amount,
                status="confirmed",
                ref_type=h.ref_type,
                ref_id=h.ref_id,
                at=now,
            )
        )
    db.commit()
    return True


def release(db: Session, hold_id: int, *, note: str = "", now: datetime | None = None) -> bool:
    """动作失败或超时：把冻结的分数还回各批次。"""
    now = now or utcnow()
    h = db.get(CreditHold, hold_id)
    if h is None or h.status != "pending":
        return False
    for line in db.scalars(select(CreditHoldLine).where(CreditHoldLine.hold_id == hold_id)):
        db.execute(
            update(CreditBatch)
            .where(CreditBatch.id == line.batch_id)
            .values(remaining=CreditBatch.remaining + line.amount)
        )
    h.status = "released"
    ledger = db.scalar(select(CreditLedger).where(CreditLedger.hold_id == hold_id))
    if ledger is not None:
        ledger.status = "released"
        ledger.note = (note or "动作失败，已退回")[:200]
    db.commit()
    return True


def expire(db: Session, *, now: datetime | None = None) -> int:
    """过期清零：只清到期批次的 remaining，别的批次不动。返回清掉的分。"""
    now = now or utcnow()
    rows = list(
        db.scalars(
            select(CreditBatch).where(
                CreditBatch.remaining > 0,
                CreditBatch.expires_at.is_not(None),
                CreditBatch.expires_at <= now,
            )
        )
    )
    total = 0
    for b in rows:
        gone = b.remaining
        db.execute(update(CreditBatch).where(CreditBatch.id == b.id).values(remaining=0))
        db.add(
            CreditLedger(
                merchant_id=b.merchant_id,
                batch_id=b.id,
                kind="expire",
                delta=-gone,
                status="confirmed",
                at=now,
                note=f"{b.kind} 批次 {b.id} 到期",
            )
        )
        total += gone
    db.commit()
    return total


def release_timeouts(db: Session, *, now: datetime | None = None) -> int:
    """超时释放：pending 超过 HOLD_TIMEOUT_MINUTES 的，退回。"""
    now = now or utcnow()
    rows = list(db.scalars(select(CreditHold).where(CreditHold.status == "pending", CreditHold.expires_at <= now)))
    n = 0
    for h in rows:
        if release(db, h.id, note="超时自动退回", now=now):
            n += 1
    return n


@jobs.every("credit.release_timeouts", minutes=5)
def release_timeouts_job(db: Session, now: datetime) -> int:
    """定时任务：每 5 分钟扫一次超时预扣（同步在 credit.release_timeouts）。"""
    n = release_timeouts(db, now=now)
    if n:
        log.info("超时预扣释放了 %d 条", n)
    return n


def grant(
    db: Session, merchant_id: int, *, kind: str, amount: int, period: str | None, days: int | None
) -> CreditBatch:
    """发一批积分。同商户同种类同月份只发一次（period 唯一约束）。"""
    now = utcnow()
    account = db.scalar(select(MerchantCreditAccount).where(MerchantCreditAccount.merchant_id == merchant_id))
    if account is None:
        account = MerchantCreditAccount(merchant_id=merchant_id, granted_at=now)
        db.add(account)
        db.flush()
    b = CreditBatch(
        merchant_id=merchant_id,
        kind=kind,
        amount=amount,
        remaining=amount,
        period=period,
        granted_at=now,
        expires_at=(now + timedelta(days=days)) if days else None,
    )
    db.add(b)
    db.flush()
    account.month_grant += amount
    db.add(
        CreditLedger(
            merchant_id=merchant_id,
            batch_id=b.id,
            kind=kind,
            delta=amount,
            status="confirmed",
            at=now,
            note=f"发放 {amount} 分",
        )
    )
    db.commit()
    return b


def statuses() -> tuple[str, ...]:
    return HOLD_STATUS


class InsufficientCredits(Exception):
    """余额不够。调用方翻译成 402（D-248），并把可用的降级动作告诉商户。"""

    def __init__(self, need: int, have: int):
        self.need, self.have = need, have
        super().__init__(f"积分不够：需要 {need}，还剩 {have}")


class Charge:
    """一次计费：`with` 块正常结束就确认扣分，抛异常就退回。"""

    def __init__(self, db: Session, hold: CreditHold | None):
        self.db, self.hold = db, hold

    def __enter__(self) -> "Charge":
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        if self.hold is None:  # 没开通积分的商户：不扣也不退
            return False
        if exc_type is None:
            confirm(self.db, self.hold.id)
        else:
            release(self.db, self.hold.id, note="动作失败，已退回")
        return False


def charge(
    db: Session,
    merchant_id: int,
    action: str,
    *,
    ref_type: str | None = None,
    ref_id: int | None = None,
    idempotency_key: str | None = None,
) -> Charge:
    """按动作冻结积分。余额不够抛 `InsufficientCredits`，别的地方不用再查余额。"""
    amount = PRICES[action]
    # 没有积分账户的租户不参与计费（试点之外的商户，D-248）：开通了才开始扣
    if db.scalar(select(MerchantCreditAccount.id).where(MerchantCreditAccount.merchant_id == merchant_id)) is None:
        return Charge(db, None)
    if idempotency_key and db.scalar(select(CreditLedger).where(CreditLedger.idempotency_key == idempotency_key)):
        # 重复提交：不再扣，但也不报错——按"已经扣过"返回一个已确认的假 hold
        same = db.scalar(select(CreditLedger).where(CreditLedger.idempotency_key == idempotency_key))
        h = db.get(CreditHold, same.hold_id) if same and same.hold_id else None
        if h is not None:
            h.status = "confirmed"
            return Charge(db, h)
    held = hold(
        db, merchant_id, action, amount=amount, ref_type=ref_type, ref_id=ref_id, idempotency_key=idempotency_key
    )
    if held is None:
        raise InsufficientCredits(amount, balance(db, merchant_id))
    return Charge(db, held)


def grant_month(db: Session, *, now: datetime | None = None) -> int:
    """给审核通过的商户发本月月赠。同商户同月份只发一次（period 唯一约束兜底）。"""
    now = now or utcnow()
    today = cn_date(now)
    if today.day != GRANT_DAY:
        return 0
    period = today.strftime("%Y-%m")
    from ..models.merchant import Merchant  # 放这里避免循环导入

    ids = db.scalars(select(Merchant.id).where(Merchant.status == "approved")).all()
    n = 0
    for merchant_id in ids:
        exists = db.scalar(
            select(CreditBatch.id).where(
                CreditBatch.merchant_id == merchant_id,
                CreditBatch.kind == "grant_month",
                CreditBatch.period == period,
            )
        )
        if exists is not None:
            continue
        grant(
            db,
            merchant_id,
            kind="grant_month",
            amount=MONTH_GRANT,
            period=period,
            days=None,
        )
        n += 1
    return n


@jobs.daily("credit.grant_month", GRANT_AT)
def grant_month_job(db: Session, now: datetime) -> int:
    """定时任务：每月 1 号发月赠（同步在 credit.grant_month）。"""
    n = grant_month(db, now=now)
    if n:
        log.info("给 %d 个商户发了月赠 %d 分", n, MONTH_GRANT)
    return n


@jobs.daily("credit.expire", EXPIRE_AT)
def expire_job(db: Session, now: datetime) -> int:
    """每天清一次过期积分（同步在 credit.expire）。"""
    n = expire(db, now=now)
    if n:
        log.info("清掉 %d 分过期积分", n)
    return n
