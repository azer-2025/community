from ..models.writing import WritingRecord
from ..rules import writing as rules
from ..rules.ai_label import LABEL_TEXT
from ..services.writing import diff, with_label
from ..timeutil import iso


def record_out(r: WritingRecord, full: bool = True) -> dict:
    title = {
        "write": rules.SCENES.get(r.scene, ""),
        "translate": f"{rules.LANGUAGES.get(r.source_lang, '自动识别')} → {rules.LANGUAGES.get(r.target_lang, '')}",
        "polish": "润色校对",
    }[r.mode]
    out = {
        "id": r.id,
        "mode": r.mode,
        "mode_name": rules.MODES.get(r.mode, r.mode),
        "title": title,
        "scene": r.scene,
        "tone": r.tone,
        "source_lang": r.source_lang,
        "target_lang": r.target_lang,
        "preview": r.result[:60],
        "from_photo": r.from_photo,
        "tokens": r.tokens,
        "created_at": iso(r.created_at),
    }
    if full:
        out |= {
            "source": r.source,
            "result": r.result,
            "copy": with_label(r.result),
            "label": LABEL_TEXT,
            "changes": r.changes,
            "diff": diff(r.source, r.result) if r.mode == "polish" else [],
        }
    return out
