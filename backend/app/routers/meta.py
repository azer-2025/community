from fastapi import APIRouter, Depends

from .. import rules
from ..deps import current_staff

router = APIRouter(prefix="/api/meta", tags=["字典"], dependencies=[Depends(current_staff)])


@router.get("")
def meta():
    return {
        "roles": rules.ROLES,
        "skills": rules.SKILLS,
        "categories": list(rules.CATEGORIES),
        "category_skill": rules.CATEGORIES,
        "urgency": rules.URGENCY,
        "urgency_limit_minutes": {k: int(v.total_seconds() // 60) for k, v in rules.URGENCY_LIMIT.items()},
        "accept_timeout_minutes": int(rules.ACCEPT_TIMEOUT.total_seconds() // 60),
        "ticket_status": rules.TICKET_STATUS,
        "ticket_transitions": {k: sorted(v) for k, v in rules.TICKET_TRANSITIONS.items()},
        "alert_kind": rules.ALERT_KIND,
        "alert_status": rules.ALERT_STATUS,
        "alert_outcomes": rules.ALERT_OUTCOMES,
    }
