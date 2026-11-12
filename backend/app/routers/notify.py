"""消息通知（D-119）：居民端「消息」（站内信）；后台按功能查发送记录（A3-26）。"""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident, require
from ..models.houses import Resident
from ..models.notify import NotifyMessage
from ..rules.notify import CHANNELS, RESULTS, TARGETS
from ..services import notify
from ..timeutil import iso

router = APIRouter(prefix="/api/notify", tags=["消息通知"])


def message_out(m: NotifyMessage) -> dict:
    return {
        "id": m.id,
        "biz": m.biz,
        "title": m.title,
        "body": m.body,
        "link": m.link,
        "created_at": iso(m.created_at),
        "read": m.read_at is not None,
    }


@router.get("/inbox")
def inbox(before: int | None = None, me: Resident = Depends(current_resident), db: Session = Depends(get_db)) -> dict:
    items = notify.inbox(db, me, before)
    return {"items": [message_out(m) for m in items], "unread": notify.unread(db, me)}


@router.post("/inbox/{message_id}/read", status_code=204)
def read_one(message_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)) -> None:
    notify.read(db, me, message_id)


@router.post("/inbox/read-all", status_code=204)
def read_all(me: Resident = Depends(current_resident), db: Session = Depends(get_db)) -> None:
    notify.read(db, me)


@router.get("/logs", dependencies=[Depends(require())])
def logs(
    biz: str = "",
    channel: str = "",
    limit: int = Query(100, le=500),
    db: Session = Depends(get_db),
) -> dict:
    """发送记录：渠道、对象、内容、结果、费用（只给平台管理员）。"""
    q = select(NotifyMessage)
    if biz:
        q = q.where(NotifyMessage.biz == biz)
    if channel:
        q = q.where(NotifyMessage.channel == channel)
    rows = db.scalars(q.order_by(NotifyMessage.id.desc()).limit(limit))
    return {
        "channels": CHANNELS,
        "results": RESULTS,
        "targets": TARGETS,
        "items": [
            {
                **message_out(m),
                "channel": m.channel,
                "target": m.target,
                "target_id": m.target_id,
                "phone": m.phone[:3] + "****" + m.phone[-4:] if len(m.phone) >= 7 else m.phone,
                "result": m.result,
                "reason": m.reason,
                "cost_fen": m.cost_fen,
            }
            for m in rows
        ],
    }
