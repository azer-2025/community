"""操作日志（D-221，docs/rules/merchant.md「操作日志」）：商户端改数据、发内容的接口在提交前记一条，店长在「经营 → 操作日志」看。

记日志和改数据在同一个事务里：改成功了才有日志，改失败（报错回滚）就没有。
"""

from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.merchant import MerchantLog, MerchantUser
from ..rules.merchant import LOG_ACTIONS, LOG_DAYS
from ..timeutil import utcnow

PAGE = 50


def add(
    db: Session, user: MerchantUser, action: str, target: str = "", detail: str = "", store_id: int | None = None
) -> None:
    """记一条（不提交，跟着接口的提交一起写进去）。action 必须是 LOG_ACTIONS 里的。"""
    if action not in LOG_ACTIONS:
        raise ValueError(f"没有这个日志动作：{action}")  # 写代码时的错，不是用户的错
    db.add(
        MerchantLog(
            merchant_id=user.merchant_id,
            user_id=user.id,
            store_id=store_id,
            action=action,
            target=target[:60],
            detail=detail[:200],
        )
    )


def page(
    db: Session, user: MerchantUser, group: str = "", user_id: int | None = None, before: int | None = None
) -> list[MerchantLog]:
    """这个商户最近 LOG_DAYS 天的日志，新的在前，一页 PAGE 条。group 按分组筛，user_id 按人筛。"""
    groups = {g for _, g in LOG_ACTIONS.values()}
    if group and group not in groups:
        raise HTTPException(400, "没有这个分组")
    q = select(MerchantLog).where(
        MerchantLog.merchant_id == user.merchant_id, MerchantLog.created_at >= utcnow() - timedelta(days=LOG_DAYS)
    )
    if group:
        q = q.where(MerchantLog.action.in_([k for k, (_, g) in LOG_ACTIONS.items() if g == group]))
    if user_id:
        q = q.where(MerchantLog.user_id == user_id)
    if before:
        q = q.where(MerchantLog.id < before)
    return list(db.scalars(q.order_by(MerchantLog.id.desc()).limit(PAGE)))
