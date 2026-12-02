from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_staff
from ..models.alerts import Alert
from ..models.audit import AuditLog
from ..models.handoffs import Handoff
from ..models.houses import House, Resident
from ..models.staff import Staff
from ..models.tickets import Ticket
from ..rules.family_care import DEMO_TICKET_SOURCE
from ..rules.tickets import CATEGORIES, OPEN_STATUSES
from ..serial.alerts import alert_out
from ..serial.tickets import ticket_out
from ..timeutil import cn_day_start, cn_today, utcnow

router = APIRouter(prefix="/api/dashboard", tags=["概览"], dependencies=[Depends(current_staff)])


@router.get("")
def dashboard(db: Session = Depends(get_db), staff: Staff = Depends(current_staff)):
    now = utcnow()
    week_ago = now - timedelta(days=7)
    open_tickets = db.scalars(
        select(Ticket).where(Ticket.status.in_(OPEN_STATUSES), Ticket.source != DEMO_TICKET_SOURCE)
    ).all()
    week = db.scalars(select(Ticket).where(Ticket.created_at >= week_ago, Ticket.source != DEMO_TICKET_SOURCE)).all()
    finished = [t for t in week if t.finished_at]
    rated = [t.rating for t in week if t.rating]
    houses = db.scalar(select(func.count()).select_from(House)) or 0
    activated = db.scalar(select(func.count(func.distinct(Resident.house_id))).where(Resident.activated.is_(True))) or 0

    daily = []
    today = cn_today()
    for i in range(6, -1, -1):
        day_date = today - timedelta(days=i)
        start = cn_day_start(day_date)
        end = start + timedelta(days=1)
        day = [t for t in week if start <= t.created_at < end]
        daily.append(
            {
                "date": day_date.strftime("%m-%d"),
                "ai": sum(t.source == "ai" for t in day),
                "other": sum(t.source != "ai" for t in day),
            }
        )

    open_alerts = db.scalars(select(Alert).where(Alert.status != "handled").order_by(Alert.id.desc())).all()
    urgent = sorted(open_tickets, key=lambda t: t.due_at)[:6]
    return {
        "open_tickets": len(open_tickets),
        "overdue": sum(t.due_at < now for t in open_tickets),
        "pending_assign": sum(t.status == "pending" for t in open_tickets),
        "week_tickets": len(week),
        "ai_ratio": round(sum(t.source == "ai" for t in week) / len(week), 3) if week else 0,
        "avg_hours": round(
            sum((t.finished_at - t.created_at).total_seconds() for t in finished) / len(finished) / 3600, 1
        )
        if finished
        else None,
        "avg_rating": round(sum(rated) / len(rated), 2) if rated else None,
        "houses": houses,
        "activated_houses": activated,
        "waiting_handoffs": db.scalar(select(func.count()).select_from(Handoff).where(Handoff.status == "waiting"))
        or 0,
        "calls_today": db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.at >= cn_day_start(today)))
        or 0,
        "daily": daily,
        "by_category": [{"name": c, "count": sum(t.category == c for t in week)} for c in CATEGORIES],
        "alerts": [alert_out(a, include_health_note=staff.role in {"manager", "admin"}) for a in open_alerts[:5]],
        "urgent_tickets": [ticket_out(t) for t in urgent],
    }
