"""值班告警（B）。"""

from ..models.alerts import Alert
from ..timeutil import iso
from .elders import elder_out


def alert_out(a: Alert, *, include_health_note: bool) -> dict:
    return {
        "id": a.id,
        "kind": a.kind,
        "status": a.status,
        "created_at": iso(a.created_at),
        "handled_at": iso(a.handled_at),
        "handled_by": a.handled_by,
        "outcome": a.outcome,
        "note": a.note,
        "ticket_id": a.ticket_id,
        "elder": elder_out(a.elder, detail=include_health_note),
        "events": [{"at": iso(ev.at), "text": ev.text} for ev in a.events],
    }
