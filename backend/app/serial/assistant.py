from ..models.assistant import AssistantDraft, AssistantItem
from ..rules import assistant as rules
from ..rules.ai_label import LABEL_TEXT
from ..services.assistant import cn_hhmm
from ..services.writing import with_label
from ..timeutil import iso


def item_out(r: AssistantItem) -> dict:
    return {
        "id": r.id,
        "kind": r.kind,
        "kind_name": rules.KINDS.get(r.kind, r.kind),
        "title": r.title,
        "note": r.note,
        "day": r.day.isoformat() if r.day else None,
        "time": cn_hhmm(r.start_at),
        "end_time": cn_hhmm(r.end_at),
        "remind_before": r.remind_before,
        "remind_at": iso(r.remind_at),
        "reminded_at": iso(r.reminded_at),
        "done": r.done,
        "done_at": iso(r.done_at),
        "said": r.said,
        "created_at": iso(r.created_at),
        "updated_at": iso(r.updated_at),
    }


def draft_out(d: AssistantDraft) -> dict:
    full = (f"主题：{d.subject}\n\n" if d.subject else "") + d.content
    return {
        "id": d.id,
        "kind": d.kind,
        "kind_name": rules.DRAFT_KINDS.get(d.kind, "通知" if d.kind == "notice" else d.kind),
        "scene": d.scene,
        "scene_name": rules.DRAFT_SCENES.get(d.scene, d.scene),
        "tone": d.tone,
        "to": d.to,
        "points": d.points,
        "subject": d.subject,
        "content": d.content,
        "copy": with_label(full),
        "label": LABEL_TEXT,
        "created_at": iso(d.created_at),
    }
