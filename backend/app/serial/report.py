from ..models.report import Report
from ..rules import report as rules
from ..rules.ai_label import LABEL_TEXT
from ..timeutil import cn_iso

DISCLAIMER = "解读由 AI 生成，仅供参考，不替代医生诊断；要不要治疗、怎么治疗请听医生的"


def report_brief(row: Report) -> dict:
    abnormal = [i["name"] for i in row.items if i["flag"] != "normal"]
    return {
        "id": row.id,
        "resident_id": row.resident_id,
        "kind": row.kind,
        "kind_name": rules.KINDS.get(row.kind, row.kind),
        "title": row.title,
        "hospital": row.hospital,
        "report_date": row.report_date.isoformat() if row.report_date else None,
        "items": len(row.items),
        "abnormal": len(abnormal),
        "abnormal_names": abnormal[:4],
        "rechecks": len(row.rechecks),
        "urgent": row.urgent,
        "created_at": cn_iso(row.created_at),
    }


def _recheck_out(entry) -> dict | None:
    if isinstance(entry, str):
        text = entry.strip()
        return {"item": text, "department": "", "why": ""} if text else None
    if isinstance(entry, dict):
        item = str(entry.get("item") or entry.get("title") or "").strip()
        dept = str(entry.get("department") or entry.get("dept") or "").strip()
        why = str(entry.get("why") or entry.get("reason") or entry.get("advice") or "").strip()
        if not item and not why:
            return None
        return {"item": item or why, "department": dept, "why": why if item else ""}
    return None


def report_out(row: Report, me_id: int) -> dict:
    rechecks = [rc for entry in (row.rechecks or []) if (rc := _recheck_out(entry)) is not None]
    return {
        **report_brief(row),
        "pages": row.pages,
        "summary": row.summary,
        "items": [{**i, "flag_name": rules.FLAGS.get(i.get("flag", ""), i.get("flag", ""))} for i in row.items],
        "rechecks": rechecks,
        "note": row.note,
        "can_delete": me_id in (row.resident_id, row.uploaded_by),
        "label": LABEL_TEXT,
        "disclaimer": DISCLAIMER,
    }
