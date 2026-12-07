"""居民消息中心（D-250）：把站内信（notify 的 app 通道）给居民看。

通知本身由各业务在 `services/notify.send` 里写库，这里只做读取和已读。
"""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.notify import NotifyMessage
from ..timeutil import iso

router = APIRouter(prefix="/api/community/messages", tags=["居民消息"])


def _out(row: NotifyMessage) -> dict:
    return {
        "id": row.id,
        "biz": row.biz,
        "title": row.title,
        "body": row.body,
        "link": row.link,
        "at": iso(row.created_at),
        "read": row.read_at is not None,
    }


@router.get("")
def list_messages(
    unread: bool = False, limit: int = 50, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    stmt = select(NotifyMessage).where(
        NotifyMessage.channel == "app", NotifyMessage.target == "resident", NotifyMessage.target_id == me.id
    )
    if unread:
        stmt = stmt.where(NotifyMessage.read_at.is_(None))
    rows = db.scalars(stmt.order_by(NotifyMessage.id.desc()).limit(min(limit, 100))).all()
    total_unread = db.scalar(
        select(func.count())
        .select_from(NotifyMessage)
        .where(
            NotifyMessage.channel == "app",
            NotifyMessage.target == "resident",
            NotifyMessage.target_id == me.id,
            NotifyMessage.read_at.is_(None),
        )
    )
    return {"items": [_out(r) for r in rows], "unread": total_unread or 0}


@router.post("/{message_id}/read")
def mark_read(message_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    row = db.get(NotifyMessage, message_id)
    if row is None or row.target != "resident" or row.target_id != me.id:
        raise HTTPException(404, "消息不存在")
    if row.read_at is None:
        from ..timeutil import utcnow

        row.read_at = utcnow()
        db.commit()
    return {"ok": True}


@router.post("/read-all")
def read_all(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(NotifyMessage).where(
            NotifyMessage.channel == "app",
            NotifyMessage.target == "resident",
            NotifyMessage.target_id == me.id,
            NotifyMessage.read_at.is_(None),
        )
    ).all()
    from ..timeutil import utcnow

    now = utcnow()
    for row in rows:
        row.read_at = now
    db.commit()
    return {"ok": True, "read": len(rows)}
