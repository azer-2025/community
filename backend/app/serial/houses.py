"""房屋与居民（B）。"""

from ..models.houses import House, Resident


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
