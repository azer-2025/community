"""学情周报（D-135）：给家长看的 JSON。"""

from sqlalchemy.orm import Session

from ..models.weekly import WeeklyOrg, WeeklyReport
from ..rules.ai_label import LABEL_TEXT
from ..timeutil import iso


def org_out(o: WeeklyOrg) -> dict:
    return {
        "id": o.id,
        "kind": o.kind,
        "name": o.name,
        "tags": o.tags,
        "ages": [o.age_min, o.age_max],
        "address": o.address,
        "hours": o.hours,
        "price": o.price,
        "phone": o.phone,
        "intro": o.intro,
    }


def report_out(db: Session, r: WeeklyReport, full: bool = False) -> dict:
    out = {
        "id": r.id,
        "week_start": r.week_start.isoformat(),
        "week_end": r.data.get("week_end"),
        "total_minutes": r.data.get("total_minutes", 0),
        "weak": r.data.get("weak", []),
        "created_at": iso(r.created_at),
    }
    if full:
        orgs = [db.get(WeeklyOrg, i) for i in r.org_ids]
        out.update(
            data=r.data,
            comment=r.comment,
            advice=r.advice,
            orgs=[org_out(o) for o in orgs if o],
            ai_label=LABEL_TEXT,
        )
    return out
