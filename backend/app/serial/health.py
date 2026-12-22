"""AI 问诊（A）：问诊对话、预约、医生、转家庭医生转 JSON。时间给北京时间（cn_iso），日期、几点另给一份方便页面显示。"""

from datetime import timedelta

from ..models.health import HealthAppointment, HealthChat, HealthDoctor, HealthReferral, HealthShift
from ..models.houses import Resident
from ..rules import health as rules
from ..timeutil import cn_date, cn_iso


def message_out(m: dict) -> dict:
    """一条消息。AI 的回答不管什么时候存的，都带上免责（A5-43）。"""
    if m["role"] != "ai":
        return {"role": "user", "text": m["text"], "at": m.get("at")}
    return {
        "role": "ai",
        "text": m["text"],
        "at": m.get("at"),
        "triage": m.get("triage"),
        "emergency": m.get("emergency"),
        "unsure": bool(m.get("unsure")),
        "disclaimer": rules.DISCLAIMER,
    }


def chat_out(chat: HealthChat, detail: bool = False) -> dict:
    data = {
        "id": chat.id,
        "title": chat.title,
        "created_at": cn_iso(chat.created_at),
        "expires_on": cn_date(chat.created_at + timedelta(days=rules.RETENTION_DAYS)).isoformat(),
        "triage": chat.triage,
        "emergency": chat.emergency,
        "has_summary": chat.summary is not None,
        "shared": chat.shared,
    }
    if detail:
        data["messages"] = [message_out(m) for m in chat.messages]
        data["summary"] = chat.summary
    return data


def doctor_out(d: HealthDoctor, shifts: list[HealthShift] | None = None) -> dict:
    data = {"id": d.id, "name": d.name, "dept": d.dept, "title": d.title, "good_at": d.good_at, "family": d.family}
    if shifts is not None:
        data["shifts"] = [{"weekday": s.weekday, "half": s.half} for s in shifts]
    return data


def person_out(r: Resident) -> dict:
    return {"id": r.id, "name": r.name}


def _local(at):
    local = at + timedelta(hours=8)
    return local.date().isoformat(), f"{local:%H:%M}"


def appointment_out(
    a: HealthAppointment, patient: Resident, doctor: HealthDoctor, booker: Resident | None = None, desk: bool = False
) -> dict:
    day, at = _local(a.starts_at)
    data = {
        "id": a.id,
        "no": f"H{cn_date(a.created_at):%m%d}-{a.id:04d}",
        "status": a.status,
        "status_name": rules.APPT_STATUS.get(a.status, a.status),
        "starts_at": cn_iso(a.starts_at),
        "day": day,
        "at": at,
        "doctor": doctor_out(doctor),
        "patient": person_out(patient),
        "booked_by": person_out(booker) if booker else None,
        "note": a.note,
        "summary": a.summary,
        "created_at": cn_iso(a.created_at),
        "moved_from": cn_iso(a.moved_from),
        "move_reason": a.move_reason,
        "cancelled_by": a.cancelled_by,
        "cancel_reason": a.cancel_reason,
    }
    if desk:
        data["patient"] = {
            "id": patient.id,
            "name": patient.name,
            "house": patient.house.label,
            "phone_tail": patient.phone[-4:],
        }
        data["summary_review"] = a.summary_review
    return data


def referral_out(r: HealthReferral, doctor: HealthDoctor, resident: Resident | None = None) -> dict:
    data = {
        "id": r.id,
        "doctor": doctor.name,
        "question": r.question,
        "summary": r.summary,
        "status": r.status,
        "status_name": rules.REFERRAL_STATUS.get(r.status, "待回复" if r.status == "pending" else r.status),
        "reply": r.reply,
        "created_at": cn_iso(r.created_at),
        "replied_at": cn_iso(r.replied_at),
    }
    if resident is not None:
        data["resident"] = {"id": resident.id, "name": resident.name, "house": resident.house.label}
    return data
