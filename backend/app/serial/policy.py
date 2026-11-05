"""政策库（B）。"""

from ..models.policy import Policy
from ..timeutil import cn_today, iso


def _day(value) -> str | None:
    return value.isoformat() if value else None


def policy_brief(p: Policy) -> dict:
    """列表用：不含原文长字段。"""
    return {
        "id": p.id,
        "code": p.code,
        "name": p.name,
        "audience": p.audience,
        "topic": p.topic,
        "summary": p.summary,
        "region": p.region,
        "amount": p.amount,
        "payout": p.payout,
        "effective_to": _day(p.effective_to),
        "expired": bool(p.effective_to and p.effective_to < cn_today()),
        "status": p.status,
        "review": p.review,
        "url": p.url,
        "conditions": len(p.conditions),
        "materials": len(p.materials),
        "channels": len(p.channels),
        "updated_at": iso(p.updated_at),
    }


def policy_detail(p: Policy) -> dict:
    return {
        **policy_brief(p),
        "eligibility": p.eligibility,
        "exclusive": p.exclusive,
        "benefit": p.benefit,
        "time_limit": p.time_limit,
        "effective_from": _day(p.effective_from),
        "apply_from": _day(p.apply_from),
        "apply_to": _day(p.apply_to),
        "issuer": p.issuer,
        "doc_no": p.doc_no,
        "source": p.source,
        "validity": p.validity,
        "compiled_by": p.compiled_by,
        "compiled_on": _day(p.compiled_on),
        "condition_rows": [
            {"group_no": c.group_no, "field": c.field, "op": c.op, "value": c.value, "note": c.note}
            for c in p.conditions
        ],
        "material_rows": [
            {"name": m.name, "copies": m.copies, "note": m.note, "needed_when": m.needed_when} for m in p.materials
        ],
        "channel_rows": [{"mode": c.mode, "name": c.name, "address": c.address, "phone": c.phone} for c in p.channels],
    }
