"""家族回忆录（A，D-132）：居民端接口，用居民会话令牌，同户成员共用。规则见 docs/rules/memoir.md。

建一本书（按默认章节）→ 每章录音口述（`POST /chapters/{id}/voice`，multipart 整段录音，转文字）或打字（`/notes`）
→ `POST /chapters/{id}/write` 大模型整理成第一人称正文 → 改正文、配照片（现传或从 AI 相册选）→ `GET /books/{id}/preview`
成书预览 → `POST /books/{id}/prints` 申请印制（一期只登记，社区工作人员线下联系）。
"""

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.memoir import MemoirPrint
from ..rules import memoir as rules
from ..serial.memoir import book_out, chapter_brief, chapter_out, print_out
from ..services import memoir as svc
from ..services.resident_points import charge
from ..timeutil import utcnow

router = APIRouter(prefix="/api/memoir", tags=["家族回忆录"])
LLM_TIMEOUT = 90


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _book(db: Session, book) -> dict:
    chapters = svc.chapters_of(db, book)
    by_chapter = svc.photos_of(db, [c.id for c in chapters])
    first = next((rows[0] for c in chapters if (rows := by_chapter.get(c.id))), None)
    cover = svc.photo_links(db, [first])[0]["thumb"] if first else None
    return book_out(book, chapters, sum(len(v) for v in by_chapter.values()), cover)


def _chapter(db: Session, chapter, book) -> dict:
    return chapter_out(chapter, book, svc.photo_links(db, svc.photos_of(db, [chapter.id]).get(chapter.id, [])))


@router.get("/meta")
def meta():
    return {
        "default_chapters": list(rules.DEFAULT_CHAPTERS),
        "audio_types": list(rules.AUDIO_TYPES),
        "audio_max_mb": rules.AUDIO_MAX_MB,
        "limits": {
            "book_title": rules.BOOK_TITLE_MAX,
            "narrator": rules.NARRATOR_MAX,
            "chapter_title": rules.CHAPTER_TITLE_MAX,
            "note": rules.NOTE_MAX,
            "text": rules.TEXT_MAX,
            "write_min": rules.WRITE_MIN_CHARS,
            "photos": rules.PHOTOS_PER_CHAPTER,
            "caption": rules.CAPTION_MAX,
            "copies": rules.PRINT_COPIES_MAX,
        },
        "print_sizes": rules.PRINT_SIZES,
    }


@router.get("/books")
def list_books(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我家的回忆录（同户成员共用）。"""
    return {"items": [_book(db, b) for b in svc.books_of(db, me)]}


class BookIn(BaseModel):
    title: str = Field(max_length=200)
    narrator: str = Field("", max_length=200)


@router.post("/books")
def create_book(body: BookIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """建一本，按默认章节（童年、求学、工作……）建好。"""
    book = svc.create_book(db, me, body.title, body.narrator)
    return get_book(book.id, me, db)


@router.get("/books/{book_id}")
def get_book(book_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = svc.book_of(db, me, book_id)
    chapters = svc.chapters_of(db, book)
    by_chapter = svc.photos_of(db, [c.id for c in chapters])
    prints = db.scalars(select(MemoirPrint).where(MemoirPrint.book_id == book.id).order_by(MemoirPrint.id.desc()))
    return {
        **_book(db, book),
        "chapter_list": [chapter_brief(c, len(by_chapter.get(c.id, []))) for c in chapters],
        "prints": [print_out(p) for p in prints],
    }


@router.patch("/books/{book_id}")
def edit_book(book_id: int, body: BookIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = svc.book_of(db, me, book_id)
    svc.check_book_fields(body.title, body.narrator)
    book.title, book.narrator = body.title.strip(), body.narrator.strip()
    svc.touch(book)
    db.commit()
    return get_book(book.id, me, db)


@router.delete("/books/{book_id}", status_code=204)
def delete_book(book_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.delete_book(db, svc.book_of(db, me, book_id))


class ChapterIn(BaseModel):
    title: str = Field(max_length=200)


@router.post("/books/{book_id}/chapters")
def add_chapter(book_id: int, body: ChapterIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = svc.book_of(db, me, book_id)
    chapter = svc.add_chapter(db, book, body.title)
    return _chapter(db, chapter, book)


@router.get("/chapters/{chapter_id}")
def get_chapter(chapter_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    chapter, book = svc.chapter_of(db, me, chapter_id)
    return _chapter(db, chapter, book)


class ChapterPatch(BaseModel):
    title: str | None = Field(None, max_length=200)
    text: str | None = Field(None, max_length=40000)
    raw: str | None = Field(None, max_length=40000, description="改口述原话（删掉认错的段落）")


@router.patch("/chapters/{chapter_id}")
def edit_chapter(
    chapter_id: int, body: ChapterPatch, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """改章节名、正文、口述原话。"""
    chapter, book = svc.chapter_of(db, me, chapter_id)
    if body.title is not None:
        svc.check_chapter_title(body.title)
        chapter.title = body.title.strip()
    if body.text is not None:
        if len(body.text) > rules.TEXT_MAX:
            raise HTTPException(400, f"一章正文不超过 {rules.TEXT_MAX} 字")
        chapter.text = body.text.strip()
    if body.raw is not None:
        if len(body.raw) > rules.RAW_MAX:
            raise HTTPException(400, f"一章口述不超过 {rules.RAW_MAX} 字")
        chapter.raw = body.raw.strip()
    chapter.updated_at = utcnow()
    svc.touch(book)
    db.commit()
    return _chapter(db, chapter, book)


@router.delete("/chapters/{chapter_id}", status_code=204)
def delete_chapter(chapter_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    chapter, book = svc.chapter_of(db, me, chapter_id)
    svc.delete_chapter(db, chapter, book)


@router.post("/chapters/{chapter_id}/voice")
def add_voice(
    chapter_id: int,
    file: UploadFile = File(description="浏览器录的一段音频（webm、m4a、mp3、wav……）"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """一段录音转文字（十几秒），记进这一章的口述。录音转完就删。"""
    chapter, book = svc.chapter_of(db, me, chapter_id)
    data = file.file.read(rules.AUDIO_MAX_MB * 1024 * 1024 + 1)
    text = svc.voice(db, chapter, book, data, file.filename or "")
    return {"heard": text, "chapter": _chapter(db, chapter, book)}


class NoteIn(BaseModel):
    text: str = Field(max_length=4000)


@router.post("/chapters/{chapter_id}/notes")
def add_note(chapter_id: int, body: NoteIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """打字记一段口述。"""
    chapter, book = svc.chapter_of(db, me, chapter_id)
    svc.append_raw(db, chapter, book, svc.TYPED, body.text)
    return _chapter(db, chapter, book)


@router.post("/chapters/{chapter_id}/write")
async def write_chapter(
    request: Request,
    response: Response,
    chapter_id: int,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """大模型把口述整理成第一人称正文（覆盖原正文），末尾带 AI 生成标识。"""
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "AI 整理暂时不能用，可以先自己写")
    chapter, book = svc.chapter_of(db, me, chapter_id)
    with charge(request, response, me, "memoir"):
        try:
            text = await svc.write(_complete, chapter, book)
        except httpx.HTTPError as e:
            raise HTTPException(502, "AI 整理暂时连不上，请稍后再试") from e
        chapter.text, chapter.ai_written, chapter.updated_at = text, True, utcnow()
        svc.touch(book)
        db.commit()
        return _chapter(db, chapter, book)


class PhotoIn(BaseModel):
    file_id: int | None = Field(None, description="POST /api/resident/uploads 传好的照片")
    album_photo_id: int | None = Field(None, description="AI 相册里的照片编号（GET /api/album/photos）")
    caption: str = Field("", max_length=200)


@router.post("/chapters/{chapter_id}/photos")
def add_photo(chapter_id: int, body: PhotoIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """给这一章配一张照片：现传的或从 AI 相册选的，二选一。"""
    chapter, book = svc.chapter_of(db, me, chapter_id)
    if (body.file_id is None) == (body.album_photo_id is None):
        raise HTTPException(400, "选一张照片")
    if body.file_id is not None:
        svc.add_upload(db, me, chapter, body.file_id, body.caption)
    else:
        svc.add_from_album(db, me, chapter, body.album_photo_id, body.caption)  # type: ignore[arg-type]
    svc.touch(book)
    db.commit()
    return _chapter(db, chapter, book)


class CaptionIn(BaseModel):
    caption: str = Field(max_length=200)


@router.patch("/photos/{photo_id}")
def edit_photo(photo_id: int, body: CaptionIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    row, chapter, book = svc.photo_of(db, me, photo_id)
    if len(body.caption) > rules.CAPTION_MAX:
        raise HTTPException(400, f"照片说明不超过 {rules.CAPTION_MAX} 字")
    row.caption = body.caption.strip()
    db.commit()
    return _chapter(db, chapter, book)


@router.delete("/photos/{photo_id}")
def delete_photo(photo_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    row, chapter, book = svc.photo_of(db, me, photo_id)
    svc.drop_photo(db, row)
    svc.touch(book)
    db.commit()
    return _chapter(db, chapter, book)


@router.get("/books/{book_id}/preview")
def preview(book_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """成书预览：封面信息 + 写好的章节（正文、照片），没写的章节不排进书里。"""
    book = svc.book_of(db, me, book_id)
    chapters = [c for c in svc.chapters_of(db, book) if c.text.strip()]
    by_chapter = svc.photos_of(db, [c.id for c in chapters])
    return {
        **_book(db, book),
        "pages": [chapter_out(c, book, svc.photo_links(db, by_chapter.get(c.id, []))) for c in chapters],
    }


class PrintIn(BaseModel):
    size: str
    copies: int = Field(ge=1, le=1000)
    contact: str = Field(max_length=200)
    phone: str = Field(max_length=40)
    note: str = Field("", max_length=1000)


@router.post("/books/{book_id}/prints")
def request_print(book_id: int, body: PrintIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请印制成书（一期只登记，社区工作人员线下联系确认排版和费用）。"""
    book = svc.book_of(db, me, book_id)
    row = svc.request_print(db, me, book, body.size, body.copies, body.contact, body.phone, body.note)
    return print_out(row)
