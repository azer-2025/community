"""通知与活动（B）。"""

from ..models.notices import Notice
from ..timeutil import iso


def notice_out(n: Notice, detail: bool = False) -> dict:
    data = {
        "id": n.id,
        "kind": n.kind,
        "title": n.title,
        "body": n.body,
        "place": n.place,
        "start_at": iso(n.start_at),
        "end_at": iso(n.end_at),
        "capacity": n.capacity,
        "published": n.published,
        "photos": n.photos or [],
        "created_at": iso(n.created_at),
        "signup_count": len([x for x in n.signups if not x.waitlisted]),
        "waitlist_count": len([x for x in n.signups if x.waitlisted]),
        "checked_count": len([x for x in n.signups if x.checked_in_at]),
    }
    if detail:
        data["signups"] = [
            {
                "waitlisted": s.waitlisted,
                "checked_in": bool(s.checked_in_at),
                "name": s.resident.name,
                "phone": s.resident.phone,
                "house": s.resident.house.label,
                "at": iso(s.created_at),
            }
            for s in n.signups
        ]
    return data
