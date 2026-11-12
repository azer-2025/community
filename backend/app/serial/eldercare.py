"""银发守护居民端（A，D-138）：老人状态、告警时间线。不带老人的健康信息（健康信息只给后台、且要单独同意）。"""

from datetime import datetime

from ..models.alerts import Alert
from ..models.elders import Elder
from ..models.tickets import Ticket
from ..rules import eldercare as rules
from ..rules.tickets import TICKET_STATUS, URGENCY
from ..services.eldercare import NOTIFIED, away_on, device_online, due_at
from ..timeutil import cn_date, iso


def alert_brief(a: Alert) -> dict:
    return {
        "id": a.id,
        "kind": a.kind,
        "kind_name": rules.ALERT_KIND.get(a.kind, a.kind),
        "status": a.status,
        "status_name": rules.ALERT_STATUS.get(a.status, a.status),
        "source_name": rules.SOS_SOURCES.get(a.source, ""),
        "created_at": iso(a.created_at),
        "active": a.status in rules.ACTIVE_STATUSES,
    }


def _stages(a: Alert, ticket: Ticket | None) -> list[dict]:
    """时间线的几个大步骤：发起 → 通知家属 → 家属确认 / 升级值班 → 特急工单 → 处置结果。"""
    notified = next((ev for ev in a.events if ev.text.startswith(NOTIFIED)), None)
    out = [
        {"key": "raise", "title": "发起", "done": True, "at": iso(a.created_at), "text": alert_brief(a)["source_name"]},
        {
            "key": "notify",
            "title": "通知家属",
            "done": notified is not None,
            "at": iso(notified.at) if notified else None,
            "text": notified.text.removeprefix(NOTIFIED) if notified else "",
        },
    ]
    if a.escalated_at:
        out.append({"key": "escalate", "title": "升级值班", "done": True, "at": iso(a.escalated_at), "text": ""})
    else:
        ack = rules.ACK_ACTIONS.get(a.ack_action, "")
        out.append(
            {
                "key": "ack",
                "title": "家属确认",
                "done": a.acked_at is not None,
                "at": iso(a.acked_at),
                "text": f"{a.acked_by} 点了「{ack}」" if a.acked_at else "",
            }
        )
    if a.kind in ("sos", "fall") and (a.escalated_at or a.status in rules.ACTIVE_STATUSES):
        out.append(
            {
                "key": "ticket",
                "title": "特急工单",
                "done": ticket is not None,
                "at": iso(ticket.created_at) if ticket else None,
                "text": f"{ticket.no} · {URGENCY[ticket.urgency]} · {TICKET_STATUS[ticket.status]}" if ticket else "",
            }
        )
    closed = a.status in ("handled", "cancelled")
    out.append(
        {
            "key": "result",
            "title": "处置结果",
            "done": closed,
            "at": iso(a.handled_at) if a.status == "handled" else (iso(a.events[-1].at) if closed else None),
            "text": (
                f"{a.handled_by}：{a.outcome}{'，' + a.note if a.note else ''}"
                if a.status == "handled"
                else ("已解除" if closed else "")
            ),
        }
    )
    return out


def alert_detail(a: Alert, ticket: Ticket | None, *, me_is_elder: bool) -> dict:
    data = alert_brief(a)
    active = a.status in rules.ACTIVE_STATUSES
    data.update(
        {
            "elder": {"id": a.elder.id, "name": a.elder.name, "house": a.elder.house.label},
            "acked_at": iso(a.acked_at),
            "acked_by": a.acked_by,
            "ack_action": a.ack_action,
            "escalated_at": iso(a.escalated_at),
            "escalate_seconds": int(rules.SOS_ESCALATE_AFTER.total_seconds()),
            "outcome": a.outcome,
            "ticket": {"no": ticket.no, "status_name": TICKET_STATUS[ticket.status]} if ticket else None,
            "stages": _stages(a, ticket),
            "events": [{"at": iso(ev.at), "text": ev.text} for ev in a.events],
            # 家属能点的确认；老人本人只能对跌倒点「我没事」
            "can_ack": (not me_is_elder) and active,
            "can_false_alarm": (not me_is_elder) and a.kind == "fall" and a.status in ("open", "notified", "acked"),
            "can_safe": me_is_elder and a.kind == "fall" and a.status in ("open", "notified", "acked"),
        }
    )
    return data


def elder_status(e: Elder, now: datetime, active: Alert | None, recent: list[Alert], relation: str = "") -> dict:
    today = cn_date(now)
    checked = e.last_checkin == today
    away = away_on(e, today)
    due = due_at(e, today)
    return {
        "id": e.id,
        "name": e.name,
        "age": e.age,
        "house": e.house.label,
        "relation": relation,
        "consent": e.consent_at is not None,
        "checkin_time": e.checkin_time,
        "checked_in_today": checked,
        "last_checkin_at": iso(e.last_checkin_at),
        "last_checkin": e.last_checkin.isoformat() if e.last_checkin else None,
        # 今天的报平安状态：done 已报 / away 外出暂停 / waiting 还没到点 / late 过点没报
        "checkin_state": "done" if checked else ("away" if away else ("waiting" if now < due else "late")),
        "away": (
            {"from": e.away_from.isoformat(), "to": e.away_to.isoformat(), "note": e.away_note, "now": away}
            if e.away_from and e.away_to and e.away_to >= today
            else None
        ),
        "device": (
            {
                "id": e.device_id,
                "online": device_online(e, now),
                "seen_at": iso(e.device_seen_at),
                "battery": e.device_battery,
            }
            if e.device_id
            else None
        ),
        "contacts": [{"name": c.name, "relation": c.relation} for c in e.contacts],
        "active_alert": alert_brief(active) if active else None,
        "recent_alerts": [alert_brief(a) for a in recent],
    }
