"""Resident-controlled photo collections, album invitations, and memory sharing."""

import hashlib
import json
import re
import secrets
from datetime import date, timedelta
from html import escape

from fastapi import APIRouter, Depends, Header, HTTPException, Response, UploadFile
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from ..db import get_db
from ..deps import current_resident
from ..models.album import AlbumPhoto, AlbumPhotoTag
from ..models.album_collection import AlbumCollection
from ..models.album_story import AlbumStory
from ..models.houses import Resident
from ..models.storage import StoredFile
from ..rules import album as rules
from ..services import album, album_selection
from ..services import album_story as stories
from ..storage import client
from ..storage.buckets import BUCKETS
from ..timeutil import cn_date, cn_iso, cn_today, utcnow

router = APIRouter(prefix="/api/album/collections", tags=["家庭共享相册"])
MAX_PHOTOS = rules.COLLECTION_MAX_PHOTOS
INVITE_HOURS = rules.COLLECTION_INVITE_HOURS
SHARE_DAYS = rules.SHARE_DAYS
PRIVATE = {"Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer"}


class TitleIn(BaseModel):
    title: str = Field(min_length=1, max_length=60, pattern=r"\S")


class InviteIn(BaseModel):
    phone: str = Field(pattern=r"^1[0-9]{10}$")


class JoinIn(BaseModel):
    token: str = Field(min_length=20, max_length=64)


class PhotoIn(BaseModel):
    photo_id: int
    allow_publish: bool = False
    allow_duplicate: bool = False
    campaign_id: str | None = Field(default=None, max_length=32)


class CaptionIn(BaseModel):
    year: int | None = Field(default=None, ge=1800, le=2100)
    place: str = Field(default="", max_length=80)
    people: str = Field(default="", max_length=80)
    caption: str = Field(default="", max_length=200)


class MemoryItem(BaseModel):
    photo_id: int
    caption: str = Field(default="", max_length=200)


class MemoryIn(TitleIn):
    items: list[MemoryItem] = Field(min_length=1, max_length=MAX_PHOTOS)
    groups: list[list[int]] = Field(default_factory=list, max_length=24)


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _save(db: Session) -> None:
    try:
        db.commit()
    except StaleDataError as exc:
        db.rollback()
        raise HTTPException(409, "相册刚有更新，请刷新后重试") from exc


def _book(db: Session, book_id: int, me: Resident, *, owner: bool = False) -> AlbumCollection:
    book = db.get(AlbumCollection, book_id)
    if not book or (book.owner_id != me.id and (owner or str(me.id) not in book.members)):
        raise HTTPException(404, "没有这本相册")
    return book


def _summary(book: AlbumCollection, me: Resident) -> dict:
    return {"id": book.id, "title": book.title, "owner": book.owner_id == me.id}


def _live(db: Session, book: AlbumCollection) -> list[AlbumPhoto]:
    if not book.photos:
        return []
    return list(db.scalars(select(AlbumPhoto).where(AlbumPhoto.id.in_(list(map(int, book.photos))), album.LIVE)))


def _year(photo: AlbumPhoto, metadata: dict) -> int | None:
    return metadata.get("year") or (cn_date(photo.taken_at).year if photo.taken_at else None)


def _ordered(book: AlbumCollection, photos: list[AlbumPhoto]) -> list[AlbumPhoto]:
    return sorted(
        photos,
        key=lambda p: (_year(p, book.photos[str(p.id)]) or cn_date(p.sort_at).year, p.sort_at, p.id),
    )


def _campaign_out(book: AlbumCollection, photos: list[AlbumPhoto]) -> dict | None:
    if not book.campaign:
        return None
    contributors: dict[int, dict] = {}
    for photo in photos:
        if book.photos[str(photo.id)].get("campaign_id") == book.campaign["id"]:
            entry = contributors.setdefault(photo.uploader_id, {"name": photo.uploader_name, "photos": []})
            entry["photos"].append(photo.id)
    return {**book.campaign, "contributors": list(contributors.values())}


def _book_out(db: Session, book: AlbumCollection, me: Resident) -> dict:
    photos = list(reversed(_ordered(book, _live(db, book))))
    return {
        **_summary(book, me),
        "members": book.members,
        "campaign": _campaign_out(book, photos),
        "photos": [
            {
                "id": p.id,
                "uploader": p.uploader_name,
                "mine": p.uploader_id == me.id,
                "taken_at": cn_iso(p.taken_at),
                "uploaded_at": cn_iso(p.created_at),
                **{k: v for k, v in book.photos[str(p.id)].items() if k not in {"digest", "signature"}},
            }
            for p in photos
        ],
        "memory": book.memory or None,
        "sharing": book.share_expires_at is not None and book.share_expires_at > utcnow(),
    }


def _seed_demo_collections(db: Session, me: Resident, existing: list[AlbumCollection]) -> list[AlbumCollection]:
    existing_titles = {b.title for b in existing}
    album_row = album.album_of(db, me)
    photos = list(
        db.scalars(
            select(AlbumPhoto)
            .where(AlbumPhoto.album_id == album_row.id, album.LIVE)
            .order_by(AlbumPhoto.sort_at.desc(), AlbumPhoto.id.desc())
            .limit(16)
        )
    )
    specs = [
        ("2026 春节团圆饭", "家里客厅", "全家合影", "年夜饭热热闹闹，大家一起举杯迎接新年。", 0, 5),
        ("周末公园踏青", "社区银杏大道", "爸妈、孩子", "秋日暖阳正好，在公园散步拍下最轻松的笑容。", 3, 7),
        ("宝宝成长日记", "家里餐厅", "宝宝、妈妈", "生日蜡烛点亮的一刻，记下每一年长大的模样。", 5, 9),
        ("爷爷奶奶的日常", "小院石桌", "爷爷、奶奶", "午后泡一壶热茶，阳光洒在院子里很惬意。", 7, 12),
    ]
    added: list[AlbumCollection] = []
    for title, place, people, caption, start, end in specs:
        if title in existing_titles:
            continue
        chosen = photos[start:end] if len(photos) > start else photos[:4]
        photo_map = {
            str(p.id): {
                "year": cn_date(p.taken_at or p.sort_at).year,
                "place": place,
                "people": people,
                "caption": caption,
                "allow_publish": False,
            }
            for p in chosen
        }
        book = AlbumCollection(
            title=title,
            owner_id=me.id,
            members={},
            photos=photo_map,
        )
        db.add(book)
        added.append(book)
    if added:
        db.commit()
        for b in added:
            db.refresh(b)
    return list(
        db.scalars(
            select(AlbumCollection)
            .where(or_(AlbumCollection.owner_id == me.id, AlbumCollection.members[str(me.id)].as_string().is_not(None)))
            .order_by(AlbumCollection.id.desc())
        )
    )


@router.get("")
def list_books(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    books = list(
        db.scalars(
            select(AlbumCollection)
            .where(or_(AlbumCollection.owner_id == me.id, AlbumCollection.members[str(me.id)].as_string().is_not(None)))
            .order_by(AlbumCollection.id.desc())
        )
    )
    if len(books) <= 1:
        books = _seed_demo_collections(db, me, books)
    return [_summary(book, me) for book in books]


@router.post("")
def create_book(body: TitleIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = AlbumCollection(title=body.title.strip(), owner_id=me.id)
    db.add(book)
    _save(db)
    return _summary(book, me)


@router.post("/{book_id}/campaign")
def start_campaign(
    book_id: int, body: TitleIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    book = _book(db, book_id, me, owner=True)
    if book.campaign.get("open"):
        raise HTTPException(409, "先结束当前征集，再发起新的征集")
    book.campaign = {"id": secrets.token_hex(8), "title": body.title.strip(), "open": True}
    _save(db)
    return _campaign_out(book, [])


@router.delete("/{book_id}/campaign", status_code=204)
def close_campaign(book_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = _book(db, book_id, me, owner=True)
    if book.campaign.get("open"):
        book.campaign = {**book.campaign, "open": False}
        _save(db)


@router.post("/{book_id}/invite")
def invite(book_id: int, body: InviteIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = _book(db, book_id, me, owner=True)
    token = secrets.token_urlsafe(24)
    book.invitation = {
        "digest": _digest(token),
        "phone": body.phone,
        "expires": (utcnow() + timedelta(hours=INVITE_HOURS)).isoformat(),
    }
    _save(db)
    return {"token": token}


@router.post("/join")
def join(body: JoinIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    digest = _digest(body.token)
    book = db.scalar(select(AlbumCollection).where(AlbumCollection.invitation["digest"].as_string() == digest))
    if not book or book.invitation.get("phone") != me.phone or book.invitation["expires"] <= utcnow().isoformat():
        raise HTTPException(404, "邀请无效，请用受邀手机号绑定居民身份后重试")
    if book.owner_id != me.id:
        book.members = {**book.members, str(me.id): me.name}
    book.invitation = {}
    _save(db)
    return _summary(book, me)


@router.delete("/{book_id}/members/{resident_id}", status_code=204)
def revoke_member(
    book_id: int, resident_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    book = _book(db, book_id, me, owner=True)
    book.members = {key: value for key, value in book.members.items() if key != str(resident_id)}
    _save(db)


@router.get("/{book_id}")
def get_book(book_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return _book_out(db, _book(db, book_id, me), me)


class SearchIn(BaseModel):
    query: str = Field(default="", max_length=100)
    start: date | None = None
    end: date | None = None
    people: list[str] | None = Field(default=None, max_length=12)
    scenes: list[str] | None = Field(default=None, max_length=12)
    use_filters: bool = False


@router.post("/{book_id}/search")
def search_book(book_id: int, body: SearchIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = _book(db, book_id, me)
    photos = _ordered(book, _live(db, book))
    if body.use_filters:
        if body.start and body.end and body.start > body.end:
            raise HTTPException(400, "开始日期不能晚于结束日期")
        ranges = [(body.start or date.min, body.end or date.max)] if body.start or body.end else []
        people, scenes = body.people or [], body.scenes or []
    else:
        today = cn_today()
        names = {
            name.strip()
            for photo in photos
            for name in book.photos[str(photo.id)]["people"].replace("，", "、").split("、")
            if name.strip()
        }
        condition = album.conditions_of(album.keyword_parse(body.query, today, sorted(names)), today)
        ranges, people, scenes = condition.ranges, condition.people, condition.scenes

    tags: dict[int, set[str]] = {}
    if scenes and photos:
        for photo_id, tag in db.execute(
            select(AlbumPhotoTag.photo_id, AlbumPhotoTag.tag).where(
                AlbumPhotoTag.photo_id.in_([photo.id for photo in photos])
            )
        ):
            tags.setdefault(photo_id, set()).add(tag)
    matches = []
    for photo in reversed(photos):
        meta = book.photos[str(photo.id)]
        if ranges:
            captured = cn_date(photo.taken_at) if photo.taken_at else None
            year = _year(photo, meta)
            if not year or not any(
                start <= captured <= end if captured and captured.year == year else start.year <= year <= end.year
                for start, end in ranges
            ):
                continue
        if any(person not in meta["people"] for person in people):
            continue
        if scenes and not any(scene in tags.get(photo.id, ()) or scene in meta["caption"] for scene in scenes):
            continue
        if (
            not (ranges or people or scenes)
            and body.query
            and not body.use_filters
            and not any(body.query.strip() in meta[key] for key in ("place", "people", "caption"))
        ):
            continue
        matches.append(photo.id)
    return {
        "ids": matches,
        "start": ranges[0][0] if ranges and ranges[0][0] != date.min else None,
        "end": ranges[-1][1] if ranges and ranges[-1][1] != date.max else None,
        "people": people,
        "scenes": scenes,
    }


@router.post("/{book_id}/photos", status_code=204)
def add_photo(book_id: int, body: PhotoIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = _book(db, book_id, me)
    if body.campaign_id and (book.campaign.get("id") != body.campaign_id or not book.campaign.get("open")):
        raise HTTPException(409, "这次照片征集已结束")
    photo = album.photo_of(db, album.album_of(db, me), body.photo_id)
    if photo.uploader_id != me.id:
        raise HTTPException(403, "只能加入自己上传的照片")
    key = str(photo.id)
    if key in book.photos:
        return
    if len(_live(db, book)) >= MAX_PHOTOS:
        raise HTTPException(409, "这本相册最多放 100 张照片")
    file = db.get(StoredFile, photo.file_id)
    data = client.read(BUCKETS["album"], file.key)
    digest = hashlib.sha256(data).hexdigest()
    if not body.allow_duplicate and any(book.photos[str(p.id)].get("digest") == digest for p in _live(db, book)):
        raise HTTPException(409, "相册里已经有相同的照片", headers={"X-Album-Duplicate": "1"})
    book.photos = {
        **book.photos,
        key: {
            **CaptionIn().model_dump(),
            "digest": digest,
            "allow_publish": body.allow_publish,
            "signature": album_selection.signature(data),
            "campaign_id": body.campaign_id,
        },
    }
    _save(db)


def _photo(db: Session, book: AlbumCollection, photo_id: int) -> AlbumPhoto:
    photo = db.get(AlbumPhoto, photo_id) if str(photo_id) in book.photos else None
    if not photo or photo.deleted_at is not None:
        raise HTTPException(404, "没有这张照片")
    return photo


@router.patch("/{book_id}/photos/{photo_id}", status_code=204)
def caption(
    book_id: int,
    photo_id: int,
    body: CaptionIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    book = _book(db, book_id, me)
    photo = _photo(db, book, photo_id)
    if me.id not in (book.owner_id, photo.uploader_id):
        raise HTTPException(403, "只有创建者或上传者能编辑说明")
    key = str(photo.id)
    book.photos = {**book.photos, key: {**book.photos[key], **body.model_dump()}}
    _save(db)


@router.delete("/{book_id}/photos/{photo_id}", status_code=204)
def remove_photo(book_id: int, photo_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = db.get(AlbumCollection, book_id)
    photo = _photo(db, book, photo_id) if book else None
    if not book or not photo or me.id not in (book.owner_id, photo.uploader_id):
        raise HTTPException(404, "没有这张照片")
    book.photos = {key: value for key, value in book.photos.items() if key != str(photo_id)}
    # Invalidate the snapshot too, so adding a removed photo again cannot revive its old external link.
    if any(item["photo_id"] == photo_id for item in book.published.get("items", [])):
        book.share_token = None
        book.share_expires_at = None
        book.published = {}
    _save(db)


def _image(db: Session, photo: AlbumPhoto, full: bool = False) -> Response:
    if full:
        file = db.get(StoredFile, photo.file_id)
        return Response(client.read(BUCKETS["album"], file.key), media_type=file.content_type, headers=PRIVATE)
    return Response(client.read(BUCKETS["album"], photo.thumb_key), media_type="image/jpeg", headers=PRIVATE)


@router.get("/{book_id}/photos/{photo_id}/image")
def image(
    book_id: int,
    photo_id: int,
    full: bool = False,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    return _image(db, _photo(db, _book(db, book_id, me), photo_id), full)


class StoryIn(BaseModel):
    text: str = Field(max_length=stories.TEXT_MAX, pattern=r"\S")
    allow_publish: bool = False


def _story_out(story: AlbumStory, me: Resident) -> dict:
    return {
        "id": story.id,
        "narrator": story.narrator,
        "text": story.text,
        "confirmed": story.confirmed,
        "mine": story.resident_id == me.id,
        "allow_publish": story.allow_publish,
    }


def _story_of(db: Session, book: AlbumCollection, photo_id: int, story_id: int) -> AlbumStory:
    _photo(db, book, photo_id)
    story = db.get(AlbumStory, story_id)
    if not story or story.collection_id != book.id or story.photo_id != photo_id:
        raise HTTPException(404, "没有这段故事")
    return story


@router.get("/{book_id}/photos/{photo_id}/stories")
def photo_stories(book_id: int, photo_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = _book(db, book_id, me)
    _photo(db, book, photo_id)
    rows = db.scalars(
        select(AlbumStory)
        .where(
            AlbumStory.collection_id == book.id,
            AlbumStory.photo_id == photo_id,
            or_(AlbumStory.confirmed.is_(True), AlbumStory.resident_id == me.id),
        )
        .order_by(AlbumStory.id)
    )
    return [_story_out(story, me) for story in rows]


@router.post("/{book_id}/photos/{photo_id}/stories", status_code=201)
def record_story(
    book_id: int,
    photo_id: int,
    file: UploadFile,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    book = _book(db, book_id, me)
    _photo(db, book, photo_id)
    audio = stories.normalize(file.file.read(stories.BUCKET.max_bytes + 1), file.content_type or "")
    return _story_out(stories.create(db, book, photo_id, me, audio), me)


@router.post("/{book_id}/photos/{photo_id}/stories/{story_id}/transcribe")
def transcribe_story(
    book_id: int, photo_id: int, story_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    story = _story_of(db, _book(db, book_id, me), photo_id, story_id)
    if story.resident_id != me.id:
        raise HTTPException(404, "没有这段故事")
    return {"text": stories.transcribe(db, story)}


@router.put("/{book_id}/photos/{photo_id}/stories/{story_id}")
def confirm_story(
    book_id: int,
    photo_id: int,
    story_id: int,
    body: StoryIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    book = _book(db, book_id, me)
    story = _story_of(db, book, photo_id, story_id)
    if story.resident_id != me.id:
        raise HTTPException(404, "没有这段故事")
    story.text = body.text.strip()
    story.confirmed = True
    story.allow_publish = body.allow_publish
    published = book.published.get("stories", {})
    if not body.allow_publish and str(story.id) in published:
        book.published = {
            **book.published,
            "stories": {key: item for key, item in published.items() if key != str(story.id)},
        }
    _save(db)
    return _story_out(story, me)


@router.delete("/{book_id}/photos/{photo_id}/stories/{story_id}", status_code=204)
def remove_story(
    book_id: int, photo_id: int, story_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    story = db.get(AlbumStory, story_id)
    if not story or (story.collection_id, story.photo_id, story.resident_id) != (book_id, photo_id, me.id):
        raise HTTPException(404, "没有这段故事")
    stories.delete(db, story)


def _audio(story: AlbumStory, byte_range: str | None = None) -> Response:
    data = stories.read(story)
    headers = {**PRIVATE, "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff"}
    if not byte_range:
        return Response(data, media_type="audio/mpeg", headers=headers)
    match = re.fullmatch(r"bytes=([0-9]{0,12})-([0-9]{0,12})", byte_range)
    if match and any(match.groups()):
        first, last = match.groups()
        start = int(first) if first else max(0, len(data) - int(last))
        end = min(int(last), len(data) - 1) if first and last else len(data) - 1
        if 0 <= start <= end:
            headers["Content-Range"] = f"bytes {start}-{end}/{len(data)}"
            return Response(data[start : end + 1], status_code=206, media_type="audio/mpeg", headers=headers)
    return Response(status_code=416, headers={**headers, "Content-Range": f"bytes */{len(data)}"})


@router.get("/{book_id}/photos/{photo_id}/stories/{story_id}/audio")
def private_story_audio(
    book_id: int, photo_id: int, story_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    story = _story_of(db, _book(db, book_id, me), photo_id, story_id)
    if not story.confirmed and me.id != story.resident_id:
        raise HTTPException(404, "没有这段故事")
    return _audio(story)


class ShareIn(BaseModel):
    include_audio: bool = False
    preview_hash: str | None = Field(default=None, min_length=64, max_length=64)


@router.get("/{book_id}/memory/suggest")
def suggest(
    book_id: int,
    campaign_id: str | None = None,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    book = _book(db, book_id, me, owner=True)
    photos = _ordered(book, _live(db, book))
    title = book.title
    if campaign_id:
        if campaign_id != book.campaign.get("id"):
            raise HTTPException(404, "没有这次征集")
        photos = [photo for photo in photos if book.photos[str(photo.id)].get("campaign_id") == campaign_id]
        title = book.campaign["title"]
    selections = album_selection.groups(photos, book.photos)[: rules.COLLECTION_DRAFT_MAX]
    items = []
    alternates = []
    for first, *other in selections:
        meta = book.photos[str(first.id)]
        details = " · ".join(str(value) for value in (_year(first, meta), meta["place"], meta["people"]) if value)
        items.append({"photo_id": first.id, "caption": meta["caption"] or details})
        if other:
            alternates.append([first.id, *[photo.id for photo in other]])
    return {"title": f"{title[:55]} · 回忆", "items": items, "groups": alternates}


@router.put("/{book_id}/memory", status_code=204)
def save_memory(book_id: int, body: MemoryIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = _book(db, book_id, me, owner=True)
    live_ids = {p.id for p in _live(db, book)}
    ids = {item.photo_id for item in body.items}
    if len(ids) != len(body.items) or not ids <= live_ids:
        raise HTTPException(400, "回忆册含重复或已移除的照片")
    groups = [
        list(dict.fromkeys(photo_id for photo_id in group[:MAX_PHOTOS] if photo_id in live_ids))
        for group in body.groups
    ]
    book.memory = {**body.model_dump(), "groups": [group for group in groups if len(group) > 1]}
    _save(db)


def _share_candidate(db: Session, book: AlbumCollection, me: Resident, include_audio: bool) -> tuple[dict, list[int]]:
    if not book.memory:
        raise HTTPException(400, "先保存回忆册")
    photos = {photo.id: photo for photo in _live(db, book)}
    blocked = [
        item["photo_id"]
        for item in book.memory["items"]
        if item["photo_id"] not in photos
        or (photos[item["photo_id"]].uploader_id != me.id and not book.photos[str(item["photo_id"])]["allow_publish"])
    ]
    items = [item for item in book.memory["items"] if item["photo_id"] not in blocked]
    recordings = {}
    if include_audio and items:
        permitted = db.scalars(
            select(AlbumStory)
            .where(
                AlbumStory.collection_id == book.id,
                AlbumStory.photo_id.in_([item["photo_id"] for item in items]),
                AlbumStory.confirmed.is_(True),
                AlbumStory.allow_publish.is_(True),
            )
            .order_by(AlbumStory.id)
        )
        recordings = {str(story.id): {"photo_id": story.photo_id, "text": story.text} for story in permitted}
    return {"title": book.memory["title"], "items": items, "stories": recordings}, blocked


def _share_fingerprint(payload: dict) -> str:
    return _digest(json.dumps(payload, ensure_ascii=False, sort_keys=True))


@router.post("/{book_id}/share/preview")
def preview_share(book_id: int, body: ShareIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = _book(db, book_id, me, owner=True)
    payload, blocked = _share_candidate(db, book, me, body.include_audio)
    return {**payload, "blocked": blocked, "preview_hash": _share_fingerprint(payload)}


@router.post("/{book_id}/share")
def publish(
    book_id: int, body: ShareIn | None = None, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    book = _book(db, book_id, me, owner=True)
    payload, blocked = _share_candidate(db, book, me, bool(body and body.include_audio))
    if blocked:
        raise HTTPException(403, "请移除无法公开的照片后重新预览")
    if body and body.preview_hash and body.preview_hash != _share_fingerprint(payload):
        raise HTTPException(409, "回忆册或分享授权已更新，请重新预览")
    token = secrets.token_urlsafe(32)
    book.share_token = _digest(token)
    book.share_expires_at = utcnow() + timedelta(days=SHARE_DAYS)
    book.published = payload
    _save(db)
    return {"path": f"/api/album/collections/shared/{token}", "expires_at": cn_iso(book.share_expires_at)}


@router.delete("/{book_id}/share", status_code=204)
def unpublish(book_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    book = _book(db, book_id, me, owner=True)
    book.share_token = None
    book.share_expires_at = None
    book.published = {}
    _save(db)


def _shared(db: Session, token: str) -> AlbumCollection:
    book = db.scalar(select(AlbumCollection).where(AlbumCollection.share_token == _digest(token)))
    if not book or not book.share_expires_at or book.share_expires_at <= utcnow():
        raise HTTPException(404, "分享已失效")
    return book


def _published_stories(db: Session, book: AlbumCollection) -> dict[int, list[tuple[int, str]]]:
    entries = book.published.get("stories", {})
    if not entries:
        return {}
    rows = db.scalars(
        select(AlbumStory)
        .where(
            AlbumStory.id.in_([int(key) for key in entries]),
            AlbumStory.collection_id == book.id,
            AlbumStory.confirmed.is_(True),
            AlbumStory.allow_publish.is_(True),
        )
        .order_by(AlbumStory.id)
    )
    published: dict[int, list[tuple[int, str]]] = {}
    for story in rows:
        published.setdefault(story.photo_id, []).append((story.id, entries[str(story.id)]["text"]))
    return published


def _shared_recordings(token: str, recordings: list[tuple[int, str]]) -> str:
    return "".join(
        f'<div class="story"><p>{escape(text)}</p>'
        f'<audio controls preload="none" src="{escape(token)}/audio/{story_id}"></audio></div>'
        for story_id, text in recordings
    )


@router.get("/shared/{token}", response_class=HTMLResponse)
def shared(token: str, db: Session = Depends(get_db)):
    book = _shared(db, token)
    live_ids = {p.id for p in _live(db, book)}
    title = escape(book.published["title"])
    recordings = _published_stories(db, book)
    items = "".join(
        f'<figure><img loading="lazy" src="{escape(token)}/image/{item["photo_id"]}" alt="">'
        f"<figcaption>{escape(item['caption'])}</figcaption>"
        f"{_shared_recordings(token, recordings.get(item['photo_id'], []))}</figure>"
        for item in book.published["items"]
        if item["photo_id"] in live_ids
    )
    return HTMLResponse(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        "<style>body{font:1rem system-ui;max-width:42rem;margin:auto;padding:1rem;background:#faf8f4}"
        "figure{margin:1rem 0}img{width:100%;height:auto}figcaption{padding:.4rem 0}"
        ".story{background:white;border-radius:12px;padding:12px;margin:.5rem 0}.story p{white-space:pre-wrap}"
        "audio{width:100%}</style>"
        f"<title>{title}</title><main><h1>{title}</h1>{items}</main></html>",
        headers={
            **PRIVATE,
            "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
        },
    )


@router.get("/shared/{token}/image/{photo_id}")
def shared_image(token: str, photo_id: int, db: Session = Depends(get_db)):
    book = _shared(db, token)
    if not any(item["photo_id"] == photo_id for item in book.published["items"]):
        raise HTTPException(404, "没有这张照片")
    return _image(db, _photo(db, book, photo_id))


@router.get("/shared/{token}/audio/{story_id}")
def shared_story_audio(
    token: str,
    story_id: int,
    byte_range: str | None = Header(default=None, alias="Range"),
    db: Session = Depends(get_db),
):
    book = _shared(db, token)
    entry = book.published.get("stories", {}).get(str(story_id))
    if not entry:
        raise HTTPException(404, "没有这段故事")
    story = _story_of(db, book, entry["photo_id"], story_id)
    if not story.confirmed or not story.allow_publish:
        raise HTTPException(404, "没有这段故事")
    return _audio(story, byte_range)
