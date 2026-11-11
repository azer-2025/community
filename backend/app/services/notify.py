"""消息通知通道（A3-24～A3-26，D-119）：短信、外呼、模板消息、站内信统一从这里发。

用法：notify.send(db, biz="medication", title="该吃药了", body="…", resident=r, channels=("app", "voice"))
每个渠道写一条 NotifyMessage。站内信直接进居民端「消息」；短信、外呼、模板消息的服务商还没签，
只记录、不真发（结果 logged），不会假装发出去了（docs/rules/notify.md）。
"""

from collections.abc import Iterable

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.notify import NotifyMessage
from ..models.staff import Staff
from ..rules.notify import CHANNELS, COST_FEN
from ..timeutil import utcnow

NOT_OPEN = "短信、外呼、模板消息的服务商还没接，测试环境只记录不发"


def send(
    db: Session,
    *,
    biz: str,
    title: str,
    body: str = "",
    link: str = "",
    channels: Iterable[str] = ("app",),
    resident: Resident | None = None,
    staff: Staff | None = None,
    phone: str = "",
) -> list[NotifyMessage]:
    """给一个人发一条通知；收件人三选一：居民、员工、只有手机号。不 commit，跟调用方的事务一起提交。"""
    if sum(x is not None and x != "" for x in (resident, staff, phone)) != 1:
        raise ValueError("收件人要且只能给一个：resident、staff 或 phone")
    if resident is not None:
        target, target_id, to_phone = "resident", resident.id, resident.phone
    elif staff is not None:
        target, target_id, to_phone = "staff", staff.id, staff.phone
    else:
        target, target_id, to_phone = "phone", None, phone
    out = []
    for ch in channels:
        if ch not in CHANNELS:
            raise ValueError(f"没有这个渠道：{ch}")
        if ch == "app" and target == "phone":
            raise ValueError("站内信只能发给居民或员工")
        app = ch == "app"
        m = NotifyMessage(
            channel=ch,
            target=target,
            target_id=target_id,
            phone="" if app else to_phone,
            biz=biz,
            title=title[:60],
            body=body,
            link=link,
            result="sent" if app else "logged",
            reason="" if app else NOT_OPEN,
            cost_fen=COST_FEN[ch] if app else 0,
        )
        db.add(m)
        out.append(m)
    db.flush()
    return out


def _inbox(target: str, target_id: int):
    return select(NotifyMessage).where(
        NotifyMessage.target == target, NotifyMessage.target_id == target_id, NotifyMessage.channel == "app"
    )


def inbox(db: Session, resident: Resident, before: int | None = None, limit: int = 30) -> list[NotifyMessage]:
    q = _inbox("resident", resident.id)
    if before:
        q = q.where(NotifyMessage.id < before)
    return list(db.scalars(q.order_by(NotifyMessage.id.desc()).limit(limit)))


def unread(db: Session, resident: Resident) -> int:
    q = _inbox("resident", resident.id).where(NotifyMessage.read_at.is_(None))
    return db.scalar(select(func.count()).select_from(q.subquery())) or 0


def read(db: Session, resident: Resident, message_id: int | None = None) -> None:
    """点开一条（message_id）或全部标已读。"""
    q = update(NotifyMessage).where(
        NotifyMessage.target == "resident",
        NotifyMessage.target_id == resident.id,
        NotifyMessage.channel == "app",
        NotifyMessage.read_at.is_(None),
    )
    if message_id is not None:
        m = db.get(NotifyMessage, message_id)
        if not m or m.target != "resident" or m.target_id != resident.id:
            raise HTTPException(404, "没有这条消息")
        q = q.where(NotifyMessage.id == message_id)
    db.execute(q.values(read_at=utcnow()))
    db.commit()


def sent_to(db: Session, biz: str, **who) -> list[NotifyMessage]:
    """某功能发给某人的全部记录（测试、后台排查用）：sent_to(db, "medication", resident_id=3)。"""
    q = select(NotifyMessage).where(NotifyMessage.biz == biz)
    if "resident_id" in who:
        q = q.where(NotifyMessage.target == "resident", NotifyMessage.target_id == who["resident_id"])
    if "staff_id" in who:
        q = q.where(NotifyMessage.target == "staff", NotifyMessage.target_id == who["staff_id"])
    if "phone" in who:
        q = q.where(NotifyMessage.phone == who["phone"])
    return list(db.scalars(q.order_by(NotifyMessage.id)))
