"""家族回忆录（A，D-132）转 JSON。AI 整理的章节正文末尾带「（内容由 AI 生成）」（docs/rules/ai_label.md）。"""

from ..models.memoir import MemoirBook, MemoirChapter, MemoirPrint
from ..rules import memoir as rules
from ..rules.ai_label import TEXT_FOOTER
from ..timeutil import cn_iso


def book_out(book: MemoirBook, chapters: list[MemoirChapter], photo_count: int, cover: str | None) -> dict:
    written = sum(1 for c in chapters if c.text.strip())
    return {
        "id": book.id,
        "title": book.title,
        "narrator": book.narrator,
        "chapters": len(chapters),
        "written": written,
        "photos": photo_count,
        "words": sum(len(c.text) for c in chapters),
        "cover": cover,
        "updated_at": cn_iso(book.updated_at),
    }


def chapter_brief(c: MemoirChapter, photos: int) -> dict:
    return {
        "id": c.id,
        "title": c.title,
        "has_raw": bool(c.raw.strip()),
        "has_text": bool(c.text.strip()),
        "words": len(c.text),
        "photos": photos,
        "ai_written": c.ai_written,
        "excerpt": c.text.strip()[:60],
    }


def chapter_out(c: MemoirChapter, book: MemoirBook, photos: list[dict]) -> dict:
    return {
        **chapter_brief(c, len(photos)),
        "book_id": book.id,
        "book_title": book.title,
        "raw": c.raw,
        "text": c.text,
        "ai_footer": TEXT_FOOTER if c.ai_written else "",
        "photo_list": photos,
        "updated_at": cn_iso(c.updated_at),
    }


_PRINT_STATUS_FALLBACK = {"pending": "已提交", "shipped": "已寄出"}


def print_out(p: MemoirPrint) -> dict:
    size_key = (p.size or "").lower()
    return {
        "id": p.id,
        "size": size_key or p.size,
        "size_text": rules.PRINT_SIZES.get(p.size) or rules.PRINT_SIZES.get(size_key) or p.size,
        "copies": p.copies,
        "contact": p.contact,
        "phone": p.phone,
        "note": p.note,
        "status": p.status,
        "status_text": rules.PRINT_STATUSES.get(p.status) or _PRINT_STATUS_FALLBACK.get(p.status, p.status),
        "created_at": cn_iso(p.created_at),
    }
