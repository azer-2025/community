"""网格走访记录转 JSON（网格助手，B）。"""

from ..models.grid import GridVisit
from ..models.houses import House, Resident
from ..models.staff import Staff
from ..timeutil import cn_today, iso


def visit_out(v: GridVisit, staff: Staff, house: House, resident: Resident | None) -> dict:
    overdue = bool(v.follow_up and not v.done_at and v.follow_up_on and v.follow_up_on < cn_today())
    return {
        "id": v.id,
        "staff": staff.name,
        "house": house.label,
        "resident": resident.name if resident else "",
        "visited_at": iso(v.visited_at),
        "topic": v.topic,
        "notes": v.notes,
        "needs": v.needs,
        "follow_up": v.follow_up,
        "follow_up_on": v.follow_up_on.isoformat() if v.follow_up_on else None,
        "done_at": iso(v.done_at) if v.done_at else None,
        "overdue": overdue,
    }
