from fastapi import APIRouter, Depends

from ..deps import current_staff
from ..rules.eldercare import ALERT_KIND, ALERT_OUTCOMES, ALERT_STATUS
from ..rules.staff import ROLES
from ..rules.tickets import (
    ACCEPT_TIMEOUT,
    CATEGORIES,
    SKILLS,
    TICKET_STATUS,
    TICKET_TRANSITIONS,
    URGENCY,
    URGENCY_LIMIT,
)

router = APIRouter(prefix="/api/meta", tags=["字典"], dependencies=[Depends(current_staff)])


@router.get("")
def meta():
    return {
        "roles": ROLES,
        "skills": SKILLS,
        "categories": list(CATEGORIES),
        "category_skill": CATEGORIES,
        "urgency": URGENCY,
        "urgency_limit_minutes": {k: int(v.total_seconds() // 60) for k, v in URGENCY_LIMIT.items()},
        "accept_timeout_minutes": int(ACCEPT_TIMEOUT.total_seconds() // 60),
        "ticket_status": TICKET_STATUS,
        "ticket_transitions": {k: sorted(v) for k, v in TICKET_TRANSITIONS.items()},
        "alert_kind": ALERT_KIND,
        "alert_status": ALERT_STATUS,
        "alert_outcomes": ALERT_OUTCOMES,
    }
