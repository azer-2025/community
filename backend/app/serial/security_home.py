"""AI 家庭安防（A）：设备、事件 → JSON。截图给的是会过期的临时链接。"""

from sqlalchemy.orm import Session

from ..models.security_home import SecurityArm, SecurityDevice, SecurityEvent
from ..models.tickets import Ticket
from ..rules.security_home import DEVICE_TYPES, EVENT_STATUS, EVENT_TYPES, LEVELS
from ..rules.tickets import TICKET_STATUS
from ..services.security_home import snapshot_link
from ..timeutil import iso


def device_out(d: SecurityDevice) -> dict:
    return {
        "id": d.id,
        "no": d.no,
        "kind": d.kind,
        "kind_name": DEVICE_TYPES.get(d.kind, d.kind),
        "name": d.name,
        "bound_at": iso(d.bound_at),
        "last_seen": iso(d.last_seen),
        "events": [{"kind": k, "name": v[0]} for k, v in EVENT_TYPES.items() if v[1] == d.kind],
    }


def arm_out(row: SecurityArm | None) -> dict:
    return {
        "armed": bool(row and row.armed),
        "changed_by": row.changed_by if row else "",
        "changed_at": iso(row.changed_at) if row else None,
    }


def event_out(db: Session, e: SecurityEvent, *, snapshot: bool = True) -> dict:
    ticket = db.get(Ticket, e.ticket_id) if e.ticket_id else None
    return {
        "id": e.id,
        "kind": e.kind,
        "kind_name": (EVENT_TYPES.get(e.kind) or (e.kind,))[0],
        "level": e.level,
        "level_name": LEVELS.get(e.level, e.level),
        "at": iso(e.at),
        "detail": e.detail,
        "device": {
            "id": e.device.id,
            "no": e.device.no,
            "kind": e.device.kind,
            "kind_name": DEVICE_TYPES.get(e.device.kind, e.device.kind),
            "name": e.device.name,
        },  # fmt: skip
        "snapshot": snapshot_link(db, e) if snapshot else None,
        "has_snapshot": e.snapshot_id is not None,
        "snapshot_purged": e.snapshot_purged,
        "armed": e.armed,
        "notified": e.notified,
        "ticket": ticket
        and {"id": ticket.id, "no": ticket.no, "status_name": TICKET_STATUS.get(ticket.status, ticket.status)},
        "status": e.status,
        "status_name": EVENT_STATUS.get(e.status, e.status),
        "handled_by": e.handled_by,
        "handled_at": iso(e.handled_at),
        "ai_note": e.ai_note,
        "simulated": e.simulated,
    }
