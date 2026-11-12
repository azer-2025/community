"""社区 OPC 转 JSON（D-124）。主理人用邻里社区的昵称和「几栋几单元」显示，不露真名和门牌号。"""

from datetime import datetime

from sqlalchemy.orm import Session

from ..models.opc import OpcBooking, OpcEvent, OpcSpace, OpcStudio
from ..models.policy import Policy
from ..rules.opc import EVENT_KINDS, FIELDS, SLOTS, SPACE_KINDS, STUDIO_STATUS
from ..services import community, opc
from ..timeutil import cn_date, iso
from .community import person


def studios_out(db: Session, rows: list[OpcStudio], now: datetime, *, full: bool = False) -> list[dict]:
    """主理人卡片；full 多给简介全文、审核状态和原因（自己看、后台看）。"""
    people = community.profiles(db, [s.owner for s in rows])
    done = opc.done_counts(db, [s.resident_id for s in rows])
    out = []
    for s in rows:
        item = {
            "id": s.id,
            "name": s.name,
            "field": s.field,
            "field_name": FIELDS[s.field],
            "intro": s.intro,
            "services": s.services,
            "tags": s.tags,
            "owner": person(s.owner, people[s.resident_id]),
            "done": done.get(s.resident_id, 0),
            # 入驻第几天（按北京时间的日历天，入驻当天算第 1 天）
            "days": (cn_date(now) - cn_date(s.approved_at)).days + 1 if s.approved_at else 0,
        }
        if full:
            item |= {
                "status": s.status,
                "status_name": STUDIO_STATUS[s.status],
                "reject_reason": s.reject_reason,
                "updated_at": iso(s.updated_at),
            }
        out.append(item)
    return out


def space_out(space: OpcSpace) -> dict:
    return {
        "id": space.id,
        "name": space.name,
        "kind": space.kind,
        "kind_name": SPACE_KINDS[space.kind],
        "seats": space.seats,
        "capacity": opc.capacity(space),
        "place": space.place,
        "facilities": space.facilities,
    }


def availability_out(rows: list[dict]) -> list[dict]:
    return [
        {
            **space_out(r["space"]),
            "days": [{"day": d["day"].isoformat(), "slots": d["slots"]} for d in r["days"]],
        }
        for r in rows
    ]


def booking_out(b: OpcBooking) -> dict:
    name, start, end = SLOTS[b.slot]
    return {
        "id": b.id,
        "space": space_out(b.space),
        "day": b.day.isoformat(),
        "slot": b.slot,
        "slot_name": name,
        "time": f"{start}–{end}",
        "created_at": iso(b.created_at),
    }


def events_out(events: list[OpcEvent], counts: dict[int, int], mine: set[int]) -> list[dict]:
    return [
        {
            "id": e.id,
            "title": e.title,
            "kind": e.kind,
            "kind_name": EVENT_KINDS[e.kind],
            "starts_at": iso(e.starts_at),
            "ends_at": iso(e.ends_at),
            "place": e.place,
            "host": e.host,
            "intro": e.intro,
            "capacity": e.capacity,
            "signed": counts.get(e.id, 0),
            "mine": e.id in mine,
        }
        for e in events
    ]


def policy_out(p: Policy) -> dict:
    return {
        "code": p.code,
        "name": p.name,
        "topic": p.topic,
        "summary": p.summary,
        "amount": p.amount,
        "payout": p.payout,
    }
