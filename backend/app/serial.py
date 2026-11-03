"""模型 → 接口 JSON。"""

from . import rules
from .models import Alert, Elder, Handoff, House, Notice, Resident, Ticket, Worker
from .services import due_soon_at
from .timeutil import iso, utcnow


def house_out(h: House) -> dict:
    return {"id": h.id, "building": h.building.name, "unit": h.unit, "room": h.room, "area": h.area, "label": h.label}


def resident_out(r: Resident) -> dict:
    return {
        "id": r.id,
        "name": r.name,
        "phone": r.phone,
        "relation": r.relation,
        "activated": r.activated,
        "house_id": r.house_id,
        "house": r.house.label,
    }


def worker_out(w: Worker, open_count: int = 0) -> dict:
    return {
        "id": w.id,
        "name": w.name,
        "phone": w.phone,
        "skills": [s for s in w.skills.split(",") if s],
        "area": w.area,
        "shift_days": w.shift_days,
        "on_duty": w.on_duty,
        "open_tickets": open_count,
    }


def ticket_out(t: Ticket, detail: bool = False) -> dict:
    now = utcnow()
    is_open = t.status in rules.OPEN_STATUSES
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
            {"at": iso(e.at), "actor": e.actor, "action": e.action, "note": e.note, "photos": e.photos}
            for e in t.events
        ]
    return data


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
        "created_at": iso(n.created_at),
        "signup_count": len(n.signups),
    }
    if detail:
        data["signups"] = [
            {
                "name": s.resident.name,
                "phone": s.resident.phone,
                "house": s.resident.house.label,
                "at": iso(s.created_at),
            }
            for s in n.signups
        ]
    return data


def elder_out(e: Elder, detail: bool = False) -> dict:
    data = {
        "id": e.id,
        "name": e.name,
        "age": e.age,
        "phone": e.phone,
        "lives_alone": e.lives_alone,
        "house": e.house.label,
        "house_id": e.house_id,
        "device_id": e.device_id,
        "checkin_time": e.checkin_time,
        "last_checkin": e.last_checkin.isoformat() if e.last_checkin else None,
        "consent_at": iso(e.consent_at),
        "health_consent": e.health_consent,
        "contacts": [
            {"id": c.id, "name": c.name, "phone": c.phone, "relation": c.relation, "priority": c.priority}
            for c in e.contacts
        ],
    }
    # 健康信息只有在单独同意后才返回
    data["health_note"] = e.health_note if (detail and e.health_consent) else ""
    return data


def alert_out(a: Alert) -> dict:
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
        "elder": elder_out(a.elder, detail=True),
        "events": [{"at": iso(ev.at), "text": ev.text} for ev in a.events],
    }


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
