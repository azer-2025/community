"""绘本伴读（D-135）：给孩子和家长看的 JSON。插图给临时链接（10 分钟有效）；读后问题的正确答案孩子答完才给。"""

from sqlalchemy.orm import Session

from ..models.picturebook import Picturebook
from ..models.storage import StoredFile
from ..rules.ai_label import LABEL_TEXT
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import iso


def _link(db: Session, file_id: int | None) -> str | None:
    f = db.get(StoredFile, file_id) if file_id else None
    return storage.temp_link(BUCKETS["picturebook"], f.key) if f else None


def book_out(db: Session, b: Picturebook, full: bool = False, reveal: bool = False) -> dict:
    cover = next((p.image_file_id for p in b.pages if p.image_file_id), None)
    out = {
        "id": b.id,
        "title": b.title or f"{b.hero}的故事",
        "theme": b.theme,
        "hero": b.hero,
        "age": b.age,
        "status": b.status,
        "error": b.error,
        "page_count": len(b.pages),
        "drawn": sum(p.status == "done" for p in b.pages),
        "cover": _link(db, cover),
        "read": b.read_at is not None,
        "created_at": iso(b.created_at),
        "ai_label": LABEL_TEXT,
    }
    if full:
        out["pages"] = [
            {"no": p.no, "text": p.text, "status": p.status, "image": _link(db, p.image_file_id)} for p in b.pages
        ]
        answered = reveal or b.read_at is not None
        out["questions"] = [
            {"q": q["q"], "options": q["options"], **({"answer": q["answer"], "why": q["why"]} if answered else {})}
            for q in b.questions
        ]
        out["answers"] = b.answers
    return out
