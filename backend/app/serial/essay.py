"""作文批改（D-135）：给孩子和家长看的 JSON。范文标「参考范文」「AI 生成」由页面显示，这里带上 label。"""

from ..models.essay import EssayReview
from ..rules.ai_label import LABEL_TEXT
from ..rules.kids_learning import MODEL_ESSAY_LABEL
from ..timeutil import iso


def review_out(r: EssayReview, full: bool = False) -> dict:
    out = {
        "id": r.id,
        "title": r.title,
        "grade": r.grade,
        "source": r.source,
        "status": r.status,
        "score": r.score,
        "band": r.band,
        "error": r.error,
        "size": len("".join(r.text.split())),
        "created_at": iso(r.created_at),
        "done_at": iso(r.done_at) if r.done_at else None,
    }
    if full:
        out.update(
            text=r.text,
            overall=r.overall,
            paragraphs=r.paragraphs,
            typos=r.typos,
            model_essay=r.model_essay,
            model_label=MODEL_ESSAY_LABEL,
            ai_label=LABEL_TEXT,
        )
    return out
