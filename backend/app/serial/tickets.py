"""工单（A / B）。"""

from ..models.tickets import Ticket
from ..rules.tickets import OPEN_STATUSES
from ..services.ticket_photos import photo_out
from ..services.tickets import due_soon_at
from ..timeutil import iso, utcnow


def ticket_out(t: Ticket, detail: bool = False) -> dict:
    now = utcnow()
    is_open = t.status in OPEN_STATUSES
    data = {
        "id": t.id,
        "no": t.no,
        "title": t.title,
        "category": t.category,
        "urgency": t.urgency,
        "status": t.status,
        "source": t.source,
        "house": t.house.label,
        "house_id": t.house_id,
        "resident": t.resident.name if t.resident else "",
        "resident_phone": t.resident.phone if t.resident else "",
        "worker": t.worker.name if t.worker else "",
        "worker_id": t.worker_id,
        "created_at": iso(t.created_at),
        "assigned_at": iso(t.assigned_at),
        "due_at": iso(t.due_at),
        "finished_at": iso(t.finished_at),
        "overdue": is_open and t.due_at < now,
        "due_soon": is_open and now <= t.due_at <= due_soon_at(t.urgency, now),
        "rating": t.rating,
    }
    if detail:
        data["description"] = t.description
        data["comment"] = t.comment
        data["events"] = [
            {
                "at": iso(e.at),
                "actor": e.actor,
                "action": e.action,
                "note": e.note,
                "photos": [photo_out(p) for p in e.photos],
            }
            for e in t.events
        ]
    return data
