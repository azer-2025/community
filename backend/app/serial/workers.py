"""师傅（B）。"""

from ..models.workers import Worker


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
