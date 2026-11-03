"""人工坐席（B）。"""

from ..models.handoffs import Handoff
from ..timeutil import iso
from .houses import resident_out


def handoff_out(h: Handoff, detail: bool = False) -> dict:
    last = h.messages[-1] if h.messages else None
    data = {
        "id": h.id,
        "status": h.status,
        "reason": h.reason,
        "created_at": iso(h.created_at),
        "closed_at": iso(h.closed_at),
        "staff": h.staff.name if h.staff else "",
        "resident": resident_out(h.resident),
        "last_message": last.text if last else "",
        "last_at": iso(last.at) if last else None,
    }
    if detail:
        data["messages"] = [{"id": m.id, "sender": m.sender, "text": m.text, "at": iso(m.at)} for m in h.messages]
    return data
