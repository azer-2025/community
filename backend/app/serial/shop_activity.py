"""商家活动转 JSON（B）。"""

from ..models.shop_activity import ShopActivity
from ..rules.shop_activity import EVENT_JOIN_MODES, EVENT_PHASES, EVENT_STATUS
from ..timeutil import iso, utcnow


def phase_of(a: ShopActivity) -> tuple[str, str]:
    """按状态和时间算页面阶段：草稿 / 已取消照状态，已发布再分未开始、进行中、已结束。"""
    if a.status != "published":
        return a.status, EVENT_STATUS[a.status]
    now = utcnow()
    if now < a.starts_at:
        return "scheduled", EVENT_PHASES["scheduled"]
    if now >= a.ends_at:
        return "ended", EVENT_PHASES["ended"]
    return "live", EVENT_PHASES["live"]


def photo_ids(rows: list[ShopActivity]) -> list[int]:
    ids: list[int] = []
    for a in rows:
        for i in (a.poster_file_id, a.poster_thumb_file_id):
            if i:
                ids.append(i)
    return ids


def out(a: ShopActivity, links: dict[int, str]) -> dict:
    phase, phase_name = phase_of(a)
    return {
        "id": a.id,
        "store_id": a.store_id,
        "store": a.store.name if a.store else "",
        "title": a.title,
        "body": a.body,
        "place": a.place,
        "join_mode": a.join_mode,
        "join_mode_name": EVENT_JOIN_MODES.get(a.join_mode, a.join_mode),
        "fee_fen": a.fee_fen,
        "capacity": a.capacity,
        "joined": a.joined,
        "cancel_rule": a.cancel_rule,
        "poster": links.get(a.poster_file_id) if a.poster_file_id else None,
        "thumb": links.get(a.poster_thumb_file_id) if a.poster_thumb_file_id else None,
        "starts_at": iso(a.starts_at),
        "ends_at": iso(a.ends_at),
        "signup_deadline": iso(a.signup_deadline),
        "status": a.status,
        "status_name": EVENT_STATUS[a.status],
        "phase": phase,
        "phase_name": phase_name,
        "cancel_reason": a.cancel_reason,
        "created_by": a.created_by,
        "creator": a.creator.name if a.creator else "",
        "created_at": iso(a.created_at),
        "updated_at": iso(a.updated_at),
        "published_at": iso(a.published_at),
        "cancelled_at": iso(a.cancelled_at),
    }
