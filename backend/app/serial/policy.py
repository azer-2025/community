"""政策库（B）。"""

from ..models.policy import Policy, PolicyApplication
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


# ---------- 居民端（惠民政策助手，D-217） ----------


def resident_brief(p: Policy, m: dict | None = None) -> dict:
    """居民端列表：政策是什么、能领多少、和我的匹配结果。"""
    return {
        "code": p.code,
        "name": p.name,
        "topic": p.topic,
        "summary": p.summary,
        "region": p.region,
        "amount": p.amount,
        "payout": p.payout,
        "effective_to": _day(p.effective_to),
        "apply_to": _day(p.apply_to),
        "status": p.status,
        "match": m,
    }


def resident_detail(p: Policy, m: dict | None = None) -> dict:
    return {
        **resident_brief(p, m),
        "eligibility": p.eligibility,
        "exclusive": p.exclusive,
        "benefit": p.benefit,
        "time_limit": p.time_limit,
        "effective_from": _day(p.effective_from),
        "apply_from": _day(p.apply_from),
        "issuer": p.issuer,
        "doc_no": p.doc_no,
        "url": p.url,
        "compiled_on": _day(p.compiled_on),
        "review": p.review,
        "channels": [{"mode": c.mode, "name": c.name, "address": c.address, "phone": c.phone} for c in p.channels],
    }


def application_out(a: PolicyApplication) -> dict:
    return {
        "id": a.id,
        "code": a.policy.code,
        "name": a.policy.name,
        "policy_status": a.policy.status,
        "status": a.status,
        "note": a.note,
        "ready": a.ready or [],
        "materials": len(a.policy.materials),
        "remind_on": _day(a.remind_on),
        "reminded": a.reminded_at is not None,
        "time_limit": a.policy.time_limit,
        "created_at": iso(a.created_at),
        "updated_at": iso(a.updated_at),
    }
