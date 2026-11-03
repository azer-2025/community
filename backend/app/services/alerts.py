"""呼救落库：告警 + 特急工单（呼救链路，A）。"""

from sqlalchemy.orm import Session

from ..models.alerts import Alert, AlertEvent
from ..models.elders import Elder
from ..rules.eldercare import ALERT_KIND
from ..timeutil import utcnow
from .tickets import create_ticket


def raise_sos(db: Session, elder: Elder, kind: str = "sos") -> Alert:
    """W5 规则引擎的后台侧落库：建告警 + 特急工单。真正的外呼/短信由规则引擎调用通知 MCP。"""
    now = utcnow()
    alert = Alert(elder=elder, kind=kind, status="open", created_at=now)
    alert.events.append(AlertEvent(at=now, text=f"{ALERT_KIND[kind]}触发（设备 {elder.device_id or '—'}）"))
    if kind == "sos":
        primary = elder.contacts[0] if elder.contacts else None
        if primary:
            alert.status = "notified"
            alert.events.append(
                AlertEvent(at=now, text=f"已电话 + 短信通知 {primary.relation} {primary.name} {primary.phone}")
            )
        ticket = create_ticket(
            db,
            house_id=elder.house_id,
            resident_id=None,
            category="其他",
            urgency="critical",
            title=f"银发呼救：{elder.name}",
            description=f"{elder.house.label} {elder.name}（{elder.age} 岁）按下呼救按钮",
            source="alarm",
            actor="规则引擎",
            at=now,
        )
        alert.ticket_id = ticket.id
        alert.events.append(AlertEvent(at=now, text=f"已生成特急工单 {ticket.no}"))
    db.add(alert)
    db.flush()
    return alert
