"""法律咨询（D-134）给页面的 JSON。每条初步意见都带「仅供参考」和「AI 生成」。"""

from ..models.legal import LegalBooking, LegalCase, LegalDoc, LegalTurn
from ..rules import legal as rules
from ..rules.ai_label import LABEL_TEXT
from ..timeutil import cn_iso


def turn_out(t: LegalTurn) -> dict:
    ai = t.role == "ai"
    return {
        "id": t.id,
        "role": t.role,
        "text": t.text,
        "laws": t.laws or [],
        "steps": t.steps or [],
        "urgent": t.urgent,
        "urgent_phone": rules.URGENT_PHONE if t.urgent and ai else None,
        "label": LABEL_TEXT if ai else "",
        "disclaimer": rules.DISCLAIMER if ai else "",
        "created_at": cn_iso(t.created_at),
    }


def case_out(c: LegalCase, turns: bool = False) -> dict:
    out = {
        "id": c.id,
        "scene": c.scene,
        "scene_name": rules.SCENES.get(c.scene, c.scene),
        "title": c.title,
        "count": len(c.turns) // 2,
        "created_at": cn_iso(c.created_at),
        "updated_at": cn_iso(c.updated_at),
    }
    if turns:
        out["turns"] = [turn_out(t) for t in c.turns]
    return out


def doc_out(d: LegalDoc, full: bool = True) -> dict:
    out = {
        "id": d.id,
        "template": d.template,
        "name": (rules.TEMPLATES.get(d.template) or ("律师函/通知书" if d.template == "notice" else d.template,))[0],
        "label": LABEL_TEXT,
        "disclaimer": rules.DISCLAIMER,
        "created_at": cn_iso(d.created_at),
    }
    if full:
        out["fields"] = d.fields
        out["text"] = d.text
    return out


def booking_out(b: LegalBooking, *, active: bool) -> dict:
    return {
        "id": b.id,
        "scene": b.scene,
        "scene_name": rules.SCENES.get(b.scene, b.scene),
        "day": b.day.isoformat(),
        "weekday": "一二三四五六日"[b.day.weekday()],
        "slot": b.slot,
        "place": rules.LAWYER_PLACE,
        "phone": b.phone,
        "summary": b.summary,
        "case_id": b.case_id,
        "status": b.status,
        "active": active,
        "status_name": (
            "时段已过 · 未确认"
            if b.status == "booked" and not active
            else rules.BOOKING_STATUS.get(b.status, "已确认" if b.status == "confirmed" else b.status)
        ),
        "created_at": cn_iso(b.created_at),
    }
