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


def report_out(row: Report, me_id: int) -> dict:
    return {
        **report_brief(row),
        "pages": row.pages,
        "summary": row.summary,
        "items": [{**i, "flag_name": rules.FLAGS.get(i.get("flag", ""), i.get("flag", ""))} for i in row.items],
        "rechecks": row.rechecks,
        "note": row.note,
        "can_delete": me_id in (row.resident_id, row.uploaded_by),
        "label": LABEL_TEXT,
        "disclaimer": DISCLAIMER,
    }
