"""家族回忆录（A，D-132）：书和章节、口述（录音转文字 / 打字）、AI 整理成第一人称章节、配照片、印制申请。规则见 docs/rules/memoir.md。

- 书挂在房屋 + 住户组上（D-109，services/household.py）：同户成员都能看、能改，别的户和不存在一样（404）。
- 录音：浏览器录好整段传上来（multipart，不进对象存储），写成临时文件交给语音识别（app/ai/asr.py），转完就删，只留文字。
- 整理：DeepSeek（app/agent/llm.py）把口述原话写成通顺的第一人称章节，提示词要求不编造；正文由居民确认、可改。
- 照片：居民端统一的拍照组件传的照片，或 AI 相册（services/album.py）里自家的照片，都转存进 hys-memoir（services/photos.py）。
"""

import tempfile
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..ai import asr, client
from ..config import DASHSCOPE_API_KEY
from ..models.album import AlbumPhoto
from ..models.houses import Resident
from ..models.memoir import MemoirBook, MemoirChapter, MemoirPhoto, MemoirPrint
from ..models.storage import StoredFile
from ..rules import memoir as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_date, utcnow
from . import album, household, photos
from .storage import finish_upload

SERVICE = "memoir"
UPLOAD_SERVICE = "tickets"  # 居民端统一的拍照组件传进报修照片桶
BUCKET = BUCKETS[SERVICE]
VOICE, TYPED = "录音", "打字"

# 模型调用：(消息, 工具定义) → 模型这一轮的消息。正式用 llm.complete，测试换成假的
Complete = Callable[[list[dict[str, Any]], list[dict[str, Any]]], Awaitable[dict[str, Any]]]

WRITE_PROMPT = """你在帮社区里的老人整理家族回忆录。下面是老人讲「{chapter}」这一章时的口述原话（语音转的文字和家人帮着打的字，
可能有错字、重复和口头禅）。讲述人：{narrator}。

请把它整理成一篇通顺的第一人称回忆文章：
- 用「我」来写，保留老人的说法、方言词和语气，读起来像老人自己在讲；
- 按时间顺序理顺，分成几个自然段，去掉重复和「那个」「就是说」这类口头禅，改正明显的语音识别错字；
- 只写原话里有的内容，不编造人名、地名、年份和事情，不加评论和升华；原话里没说清的地方就照原样含糊带过；
- 直接输出正文，不要标题、不要任何说明。"""


def uploader_of(me: Resident) -> str:
    return f"resident:{me.id}"


# ---- 书和章节 ----


def books_of(db: Session, me: Resident) -> list[MemoirBook]:
    return list(
        db.scalars(
            select(MemoirBook)
            .where(MemoirBook.house_id == me.house_id, MemoirBook.household_group == household.group_of(me))
            .order_by(MemoirBook.id.desc())
        )
    )


def book_of(db: Session, me: Resident, book_id: int) -> MemoirBook:
    book = db.get(MemoirBook, book_id)
    if book is None or book.house_id != me.house_id or book.household_group != household.group_of(me):
        raise HTTPException(404, "没有这本回忆录")
    return book


def chapter_of(db: Session, me: Resident, chapter_id: int) -> tuple[MemoirChapter, MemoirBook]:
    chapter = db.get(MemoirChapter, chapter_id)
    if chapter is None:
        raise HTTPException(404, "没有这一章")
    return chapter, book_of(db, me, chapter.book_id)


def chapters_of(db: Session, book: MemoirBook) -> list[MemoirChapter]:
    return list(
        db.scalars(
            select(MemoirChapter).where(MemoirChapter.book_id == book.id).order_by(MemoirChapter.sort, MemoirChapter.id)
        )
    )


def check_book_fields(title: str, narrator: str) -> None:
    if not title.strip():
        raise HTTPException(400, "给回忆录起个名字")
    if len(title) > rules.BOOK_TITLE_MAX or len(narrator) > rules.NARRATOR_MAX:
        raise HTTPException(400, f"书名不超过 {rules.BOOK_TITLE_MAX} 字，讲述人不超过 {rules.NARRATOR_MAX} 字")


def check_chapter_title(title: str) -> None:
    if not title.strip() or len(title) > rules.CHAPTER_TITLE_MAX:
        raise HTTPException(400, f"章节名 1～{rules.CHAPTER_TITLE_MAX} 字")


def create_book(db: Session, me: Resident, title: str, narrator: str) -> MemoirBook:
    check_book_fields(title, narrator)
    book = MemoirBook(
        house_id=me.house_id,
        household_group=household.group_of(me),
        created_by=me.id,
        title=title.strip(),
        narrator=narrator.strip(),
    )
    db.add(book)
    db.flush()
    for sort, name in enumerate(rules.DEFAULT_CHAPTERS):
        db.add(MemoirChapter(book_id=book.id, sort=sort, title=name))
    db.commit()
    return book


def add_chapter(db: Session, book: MemoirBook, title: str) -> MemoirChapter:
    check_chapter_title(title)
    rows = chapters_of(db, book)
    if len(rows) >= rules.CHAPTERS_MAX:
        raise HTTPException(400, f"一本最多 {rules.CHAPTERS_MAX} 章")
    chapter = MemoirChapter(book_id=book.id, sort=(rows[-1].sort + 1) if rows else 0, title=title.strip())
    db.add(chapter)
    touch(book)
    db.commit()
    return chapter


def touch(book: MemoirBook) -> None:
    book.updated_at = utcnow()


def delete_chapter(db: Session, chapter: MemoirChapter, book: MemoirBook) -> None:
    for p in photos_of(db, [chapter.id]).get(chapter.id, []):
        drop_photo(db, p)
    db.delete(chapter)
    touch(book)
    db.commit()


def delete_book(db: Session, book: MemoirBook) -> None:
    chapters = chapters_of(db, book)
    for chapter in chapters:
        for p in photos_of(db, [chapter.id]).get(chapter.id, []):
            drop_photo(db, p)
        db.delete(chapter)
    for row in db.scalars(select(MemoirPrint).where(MemoirPrint.book_id == book.id)):
        db.delete(row)
    db.flush()
    db.delete(book)
    db.commit()


# ---- 口述 ----


def append_raw(db: Session, chapter: MemoirChapter, book: MemoirBook, how: str, text: str) -> None:
    text = text.strip()
    if not text:
        raise HTTPException(400, "没听清说了什么，请大点声再录一段" if how == VOICE else "写点什么再保存")
    if how == TYPED and len(text) > rules.NOTE_MAX:
        raise HTTPException(400, f"一段不超过 {rules.NOTE_MAX} 字，分几段写")
    stamp = f"{cn_date(utcnow()):%m-%d}"
    merged = f"{chapter.raw}\n\n（{how} {stamp}）{text}".strip()
    if len(merged) > rules.RAW_MAX:
        raise HTTPException(400, f"这一章口述已经很长了（最多 {rules.RAW_MAX} 字），先整理一下，或者分成两章")
    chapter.raw = merged
    chapter.updated_at = utcnow()
    touch(book)
    db.commit()


def transcribe(http: httpx.Client, db: Session, path: Path) -> str:
    """录音 → 文字。测试里换成假的。"""
    return asr.transcribe(http, db, path, caller="memoir").text


def voice(db: Session, chapter: MemoirChapter, book: MemoirBook, data: bytes, filename: str) -> str:
    """一段录音转文字，记进口述。录音只写临时文件，转完就删。"""
    suffix = Path(filename).suffix.lower().lstrip(".")
    if suffix not in rules.AUDIO_TYPES:
        raise HTTPException(415, f"录音格式只收 {'、'.join(rules.AUDIO_TYPES)}")
    if not data:
        raise HTTPException(400, "没录上声音，请再录一次")
    if len(data) > rules.AUDIO_MAX_MB * 1024 * 1024:
        raise HTTPException(400, f"一段录音不超过 {rules.AUDIO_MAX_MB} MB，分几段录")
    if not DASHSCOPE_API_KEY:
        raise HTTPException(503, "语音转文字还没开通，请先打字记下来")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / f"voice.{suffix}"
        path.write_bytes(data)
        try:
            with client.new_http() as http:
                text = transcribe(http, db, path)
        except (client.AiError, httpx.HTTPError) as e:
            raise HTTPException(502, "语音转文字暂时连不上，请稍后再试，或者先打字记下来") from e
    append_raw(db, chapter, book, VOICE, text)
    return text


async def write(complete: Complete, chapter: MemoirChapter, book: MemoirBook) -> str:
    """口述原话 → 第一人称章节正文。"""
    if len(chapter.raw.strip()) < rules.WRITE_MIN_CHARS:
        raise HTTPException(400, f"口述太少了（至少 {rules.WRITE_MIN_CHARS} 字），多讲一点再整理")
    messages = [
        {
            "role": "system",
            "content": WRITE_PROMPT.format(chapter=chapter.title, narrator=book.narrator or "家里的长辈"),
        },
        {"role": "user", "content": chapter.raw},
    ]
    text = ((await complete(messages, [])).get("content") or "").strip()
    if not text:
        raise HTTPException(502, "这次没整理出来，请再试一次")
    return text[: rules.TEXT_MAX]


# ---- 照片 ----


def photos_of(db: Session, chapter_ids: list[int]) -> dict[int, list[MemoirPhoto]]:
    out: dict[int, list[MemoirPhoto]] = {}
    if chapter_ids:
        rows = db.scalars(
            select(MemoirPhoto)
            .where(MemoirPhoto.chapter_id.in_(chapter_ids))
            .order_by(MemoirPhoto.sort, MemoirPhoto.id)
        )
        for p in rows:
            out.setdefault(p.chapter_id, []).append(p)
    return out


def photo_links(db: Session, rows: list[MemoirPhoto]) -> list[dict]:
    ids = [r.file_id for r in rows] + [r.thumb_id for r in rows]
    files = {f.id: f for f in db.scalars(select(StoredFile).where(StoredFile.id.in_(ids)))} if ids else {}
    return [
        {
            "id": r.id,
            "url": storage.temp_link(BUCKET, files[r.file_id].key, photos.LINK_SECONDS),
            "thumb": storage.temp_link(BUCKET, files[r.thumb_id].key, photos.LINK_SECONDS),
            "width": r.width,
            "height": r.height,
            "caption": r.caption,
            "source": r.source,
        }
        for r in rows
    ]


def _room(db: Session, chapter: MemoirChapter) -> int:
    count = db.scalar(select(func.count()).select_from(MemoirPhoto).where(MemoirPhoto.chapter_id == chapter.id))
    if count >= rules.PHOTOS_PER_CHAPTER:
        raise HTTPException(400, f"一章最多配 {rules.PHOTOS_PER_CHAPTER} 张照片")
    return count


def _add(db: Session, me: Resident, chapter: MemoirChapter, data: bytes, name: str, source: str, caption: str):
    if len(caption) > rules.CAPTION_MAX:
        raise HTTPException(400, f"照片说明不超过 {rules.CAPTION_MAX} 字")
    sort = _room(db, chapter)
    p = photos.from_bytes(db, SERVICE, data, name, uploader_of(me))
    row = MemoirPhoto(
        chapter_id=chapter.id,
        file_id=p.large.id,
        thumb_id=p.thumb.id,
        width=p.width,
        height=p.height,
        caption=caption.strip(),
        source=source,
        sort=sort,
        created_by=me.id,
    )
    db.add(row)
    db.commit()
    return row


def add_upload(db: Session, me: Resident, chapter: MemoirChapter, file_id: int, caption: str) -> MemoirPhoto:
    _room(db, chapter)
    f = finish_upload(db, file_id, uploader_of(me), UPLOAD_SERVICE)
    return _add(db, me, chapter, storage.read(BUCKETS[UPLOAD_SERVICE], f.key), f.filename, "upload", caption)


def add_from_album(db: Session, me: Resident, chapter: MemoirChapter, photo_id: int, caption: str) -> MemoirPhoto:
    """从自家 AI 相册选一张（别家的照片和不存在一样，404）。"""
    _room(db, chapter)
    picked: AlbumPhoto = album.photo_of(db, album.album_of(db, me), photo_id)
    f = db.get(StoredFile, picked.file_id)
    return _add(db, me, chapter, storage.read(album.BUCKET, f.key), f.filename, "album", caption)


def photo_of(db: Session, me: Resident, photo_id: int) -> tuple[MemoirPhoto, MemoirChapter, MemoirBook]:
    row = db.get(MemoirPhoto, photo_id)
    if row is None:
        raise HTTPException(404, "没有这张照片")
    chapter, book = chapter_of(db, me, row.chapter_id)
    return row, chapter, book


def drop_photo(db: Session, row: MemoirPhoto) -> None:
    files = [db.get(StoredFile, row.file_id), db.get(StoredFile, row.thumb_id)]
    db.delete(row)
    db.flush()
    for f in files:
        if f:
            storage.delete(BUCKET, f.key)
            db.delete(f)


# ---- 印制申请 ----


def request_print(
    db: Session, me: Resident, book: MemoirBook, size: str, copies: int, contact: str, phone: str, note: str
) -> MemoirPrint:
    if size not in rules.PRINT_SIZES:
        raise HTTPException(400, "选一个开本")
    if not 1 <= copies <= rules.PRINT_COPIES_MAX:
        raise HTTPException(400, f"一次印 1～{rules.PRINT_COPIES_MAX} 本")
    if not any(c.text.strip() for c in chapters_of(db, book)):
        raise HTTPException(400, "还没有写好的章节，先整理几章再申请印制")
    if not contact.strip() or not phone.strip():
        raise HTTPException(400, "留个联系人和电话，社区工作人员好联系你")
    row = MemoirPrint(
        book_id=book.id,
        resident_id=me.id,
        size=size,
        copies=copies,
        contact=contact.strip()[:40],
        phone=phone.strip()[:20],
        note=note.strip()[:200],
    )
    db.add(row)
    db.commit()
    return row
