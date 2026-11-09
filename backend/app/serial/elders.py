"""老人与家属（B）。"""

from ..models.elders import Elder
from ..timeutil import iso


def elder_out(e: Elder, detail: bool = False) -> dict:
    data = {
        "id": e.id,
        "name": e.name,
        "age": e.age,
        "phone": e.phone,
        "lives_alone": e.lives_alone,
        "house": e.house.label,
        "house_id": e.house_id,
        "resident_id": e.resident_id,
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
