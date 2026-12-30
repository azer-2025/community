"""AI 相册（A，D-101）：居民端接口，用居民会话令牌。同一个住户组看到同一本相册，别的组、别的户看不到（D-109）。

人物识别（A3-31～A3-35）：户主在同意页开启后本机识别人脸、聚成人物，可改名、合并、「这张不是 TA」、标「这是我」、
删自己的人脸数据；户主关闭时全户清空。场景标签（A3-33）由千问看图打，时间线可按标签、人物筛。

W4～W5（D-120）：回收站（A5-34）、修复与上色（A4-31～A4-33）、一句话搜索（A4-34，内部接口给相册 MCP，A4-35）、
回忆视频与分享（A5-31～A5-33）、打包导出（A5-35）。

上传一张照片三步：`POST /api/album/uploads` 申请直传表单（查格式、家庭空间）→ 浏览器直传对象存储 →
`POST /api/album/photos` 登记（核对文件、读 EXIF 拍摄时间、生成缩略图）。
"""

from datetime import UTC, datetime
from html import escape
from pathlib import Path
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from ..config import DASHSCOPE_API_KEY
from ..db import get_db
from ..deps import current_resident
from ..models.album import Album, AlbumFace, AlbumFix, AlbumPerson, AlbumPhoto, AlbumPhotoTag, AlbumVideo
from ..models.houses import House, Resident
from ..models.storage import StoredFile
from ..rules import album as rules
from ..rules.album import PAGE_SIZE, PHOTO_MAX_MB, PHOTO_TYPES, QUOTA_WARN_PERCENT, UPLOAD_BATCH_MAX
from ..serial.album import export_out, fix_out, person_out, photo_detail, photo_out, trash_out, video_out
from ..serial.payments import order_out
from ..services import album as svc
from ..timeutil import utcnow
from ..services import household, payments
from ..services.album import album_of, check_room, check_type, register, space_of, space_out, uploader_of
from ..services.storage import finish_upload, start_upload
from ..storage import client
from ..timeutil import cn_date, cn_iso

router = APIRouter(prefix="/api/album", tags=["AI 相册"])
CURSOR_FORMAT = "%Y%m%d%H%M%S%f"  # 排序时间（UTC）到微秒 + "-" + 照片 id
SHARE_PAGE = Path(__file__).resolve().parents[1] / "serial" / "album_share.html"
SHARE_LINK_EXPIRES = 6 * 3600  # 分享页里视频的临时链接：打开页面后几小时内都能播


@router.get("/summary")
def summary(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """相册首页顶部：哪一户、几位成员、家庭空间用量，以及上传限制（前端选照片时先拦）。"""
    album = album_of(db, me)
    members = household.members(db, me)
    return {
        "house": db.get(House, me.house_id).label,
        "household": household.GROUP_NAMES[album.household],
        "members": [r.name for r in members],
        "voice_ready": bool(DASHSCOPE_API_KEY.strip()),
        "space": {**space_out(space_of(db, album)), "warn_percent": QUOTA_WARN_PERCENT},
        "upload": {"batch_max": UPLOAD_BATCH_MAX, "photo_max_mb": PHOTO_MAX_MB, "types": list(PHOTO_TYPES)},
    }


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int = Field(description="文件字节数，浏览器 File.size")


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张照片。格式不对、单张超过上限、家庭空间放不下都在这一步拒绝。"""
    check_type(body.content_type)
    check_room(db, album_of(db, me), body.size)
    return start_upload(db, "album", body.filename, body.content_type, body.size, uploader_of(me))


class PhotoIn(BaseModel):
    file_id: int = Field(description="POST /api/album/uploads 返回的 id，浏览器直传完成后登记")


@router.post("/photos")
def add_photo(body: PhotoIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """登记一张传完的照片：核对文件，读 EXIF 拍摄时间，生成缩略图。重复登记同一个文件返回同一张。"""
    f = finish_upload(db, body.file_id, uploader_of(me), "album")
    photo = register(db, me, album_of(db, me), f)
    return {**photo_out(photo), "space": space_out(space_of(db, album_of(db, me)))}


def parse_cursor(cursor: str) -> tuple[datetime, int]:
    sort_at, _, photo_id = cursor.partition("-")
    try:
        naive_utc = datetime.strptime(sort_at + "+0000", CURSOR_FORMAT + "%z").astimezone(UTC).replace(tzinfo=None)
        return naive_utc, int(photo_id)
    except ValueError as e:
        raise HTTPException(400, "翻页参数不对，请刷新后再试") from e


@router.get("/photos")
def list_photos(
    cursor: str = Query("", description="上一页返回的 next_cursor；第一页不传"),
    limit: int = Query(PAGE_SIZE, ge=1, le=200),
    tag: str = Query("", description="只看这个场景标签的（A3-33）"),
    person: int | None = Query(None, description="只看有这个人物的（A3-34）"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """时间线：新的在前。按 (排序时间, id) 翻页，往下翻多少页都一样快，翻页时新传的照片不会让列表错位。
    带 tag、person 就只看这个场景、这个人的照片，翻页方式一样。"""
    album = album_of(db, me)
    query = select(AlbumPhoto).where(AlbumPhoto.album_id == album.id, svc.LIVE)
    if tag:
        query = query.where(AlbumPhoto.id.in_(select(AlbumPhotoTag.photo_id).where(AlbumPhotoTag.tag == tag)))
    if person is not None:
        svc.person_of(db, album, person)
        query = query.where(AlbumPhoto.id.in_(select(AlbumFace.photo_id).where(AlbumFace.person_id == person)))
    if cursor:
        sort_at, photo_id = parse_cursor(cursor)
        query = query.where(
            or_(AlbumPhoto.sort_at < sort_at, and_(AlbumPhoto.sort_at == sort_at, AlbumPhoto.id < photo_id))
        )
    photos = list(db.scalars(query.order_by(AlbumPhoto.sort_at.desc(), AlbumPhoto.id.desc()).limit(limit + 1)))
    more = len(photos) > limit
    photos = photos[:limit]
    last = photos[-1] if more else None
    return {
        "items": [photo_out(p) for p in photos],
        "next_cursor": f"{last.sort_at:{CURSOR_FORMAT}}-{last.id}" if last else None,
    }


@router.get("/photos/{photo_id}")
def get_photo(photo_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """大图：原图的短时链接和照片信息、我能不能删；修复出来的照片带原照片，原照片带修复出来的几张。
    别的户的、回收站里的照片一律说没有。"""
    album = album_of(db, me)
    photo = svc.photo_of(db, album, photo_id)
    people = db.execute(
        select(AlbumPerson.id, AlbumPerson.name)
        .join(AlbumFace, AlbumFace.person_id == AlbumPerson.id)
        .where(AlbumFace.photo_id == photo.id)
        .distinct()
    ).all()
    tags = db.scalars(select(AlbumPhotoTag.tag).where(AlbumPhotoTag.photo_id == photo.id)).all()
    source = db.get(AlbumPhoto, photo.source_photo_id) if photo.source_photo_id else None
    derived = db.scalars(
        select(AlbumPhoto).where(AlbumPhoto.source_photo_id == photo.id, svc.LIVE).order_by(AlbumPhoto.id)
    ).all()
    return {
        **photo_detail(photo, db.get(StoredFile, photo.file_id)),
        "people": [{"id": pid, "name": name} for pid, name in people],
        "tags": [t for t in rules.SCENE_TAGS if t in tags],
        "can_delete": svc.can_delete(me, photo),
        "can_contribute": photo.uploader_id == me.id,
        "fix_kind": photo.fix_kind,
        "source": source and source.deleted_at is None and {"id": source.id, "thumb": photo_out(source)["thumb"]},
        "derived": [{"id": d.id, "kind": d.fix_kind, "thumb": photo_out(d)["thumb"]} for d in derived],
    }


# ---- 人物识别开关（A3-31、A3-35） ----


@router.get("/face")
def face_status(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """人物识别开没开、谁开的、我能不能开关、同意页的说明、识别进度。"""
    album = album_of(db, me)
    by = db.get(Resident, album.face_by) if album.face_by else None
    return {
        "on": svc.face_on(album),
        "can_manage": svc.is_manager(me),
        "manager": rules.FACE_MANAGERS[album.household],
        "by": by.name if by else "",
        "on_at": album.face_on_at and f"{album.face_on_at:%Y-%m-%dT%H:%M:%SZ}",
        "version": rules.FACE_CONSENT_VERSION,
        "items": list(rules.FACE_CONSENT_ITEMS),
        "progress": svc.face_progress(db, album),
        "has_me": db.scalar(
            select(AlbumPerson.id).where(AlbumPerson.album_id == album.id, AlbumPerson.resident_id == me.id)
        )
        is not None,
    }


class ConsentIn(BaseModel):
    version: int = Field(description="同意时看到的说明版本，和现在的不一样要重新看")


@router.post("/face/consent")
def face_consent(body: ConsentIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """户主开启人物识别：开了就把全户已有的照片识别一遍。"""
    if body.version != rules.FACE_CONSENT_VERSION:
        raise HTTPException(409, "说明更新过了，请重新看一遍再同意")
    svc.turn_on(db, me, album_of(db, me))
    return {"on": True}


@router.delete("/face")
def face_off(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """户主关闭人物识别，全户人脸特征、人物、名字马上删掉（A3-35）。"""
    svc.turn_off(db, me, album_of(db, me))
    return {"on": False}


@router.delete("/face/me")
def face_forget_me(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """成员删自己的人脸数据：标了「这是我」的人物和它的人脸特征（A3-35）。"""
    return {"deleted": svc.forget_me(db, me, album_of(db, me))}


# ---- 人物与场景（A3-32～A3-34） ----


def _people_out(db: Session, me: Resident, rows: list[tuple[AlbumPerson, int]]) -> list[dict]:
    covers = svc.cover_faces(db, [p.id for p, _ in rows])
    return [
        person_out(p, n, covers.get(p.id), covers.get(p.id) and db.get(AlbumPhoto, covers[p.id].photo_id), me.id)
        for p, n in rows
    ]


def _require_on(db: Session, me: Resident):
    album = album_of(db, me)
    if not svc.face_on(album):
        raise HTTPException(400, f"人物识别还没开启，要{rules.FACE_MANAGERS[album.household]}在相册里开启")
    return album


@router.get("/people")
def list_people(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """人物：照片多的在前。只出现过一次的放在 others（人物页收在「其他人」里）。"""
    rows = svc.people_of(db, _require_on(db, me))
    out = _people_out(db, me, rows)
    return {
        "items": [p for p in out if p["photos"] > 1 or p["name"]],
        "others": [p for p in out if p["photos"] <= 1 and not p["name"]],
    }


@router.get("/people/{person_id}")
def get_person(person_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    album = _require_on(db, me)
    person = svc.person_of(db, album, person_id)
    count = next((n for p, n in svc.people_of(db, album) if p.id == person.id), 0)
    return _people_out(db, me, [(person, count)])[0]


class PersonIn(BaseModel):
    name: str | None = Field(None, max_length=40)
    is_me: bool | None = Field(None, description="标或取消「这是我」")


@router.patch("/people/{person_id}")
def update_person(
    person_id: int, body: PersonIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """改名字（全户可见）、标「这是我」。"""
    album = _require_on(db, me)
    person = svc.person_of(db, album, person_id)
    if body.name is not None:
        svc.rename(db, person, body.name)
    if body.is_me is not None:
        svc.mark_me(db, me, album, person, body.is_me)
    return get_person(person.id, me, db)


class MergeIn(BaseModel):
    into: int = Field(description="合进哪个人物（留下的那个）")


@router.post("/people/{person_id}/merge")
def merge_person(
    person_id: int, body: MergeIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """把这个人物合进 into：照片归到 into，这个人物删掉（A3-32）。"""
    album = _require_on(db, me)
    keep = svc.person_of(db, album, body.into)
    svc.merge(db, album, keep, svc.person_of(db, album, person_id))
    return get_person(keep.id, me, db)


@router.delete("/people/{person_id}/photos/{photo_id}")
def remove_from_person(
    person_id: int, photo_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """「这张不是 TA」：这张照片从人物里移出，以后不再自动归给 TA。"""
    album = _require_on(db, me)
    svc.not_this_person(db, album, svc.person_of(db, album, person_id), photo_id)
    return {"ok": True}


@router.get("/tags")
def list_tags(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """场景：有照片的标签、张数、封面（这个标签里最新传的一张），还有几张在等着打标签。"""
    album = album_of(db, me)
    waiting = db.scalar(
        select(func.count(AlbumPhoto.id)).where(AlbumPhoto.album_id == album.id, AlbumPhoto.tags_at.is_(None), svc.LIVE)
    )
    return {
        "items": [
            {"tag": t, "photos": n, "cover": photo_out(cover)["thumb"]} for t, n, cover in svc.tags_of(db, album)
        ],
        "waiting": waiting or 0,
    }


# ---- 回收站（A5-34） ----


class IdsIn(BaseModel):
    ids: list[int] = Field(max_length=UPLOAD_BATCH_MAX * 4)


@router.delete("/photos/{photo_id}")
def delete_photo(photo_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """删一张照片：先进回收站，30 天内能恢复。成员只能删自己传的，户主能删全部。"""
    return {"deleted": svc.trash(db, me, album_of(db, me), [photo_id])}


@router.get("/trash")
def list_trash(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """回收站：最近删的在前，每张写还剩几天彻底删掉、我能不能恢复。"""
    album = album_of(db, me)
    photos = db.scalars(
        select(AlbumPhoto)
        .where(AlbumPhoto.album_id == album.id, AlbumPhoto.deleted_at.is_not(None))
        .order_by(AlbumPhoto.deleted_at.desc(), AlbumPhoto.id.desc())
    ).all()
    names = {r.id: r.name for r in db.scalars(select(Resident).where(Resident.id.in_({p.deleted_by for p in photos})))}
    return {
        "items": [trash_out(p, names.get(p.deleted_by, ""), svc.can_restore(me, p)) for p in photos],
        "keep_days": rules.TRASH_KEEP_DAYS,
    }


@router.post("/trash/restore")
def restore_photos(body: IdsIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return {"restored": svc.restore(db, me, album_of(db, me), body.ids)}


@router.post("/trash/erase")
def erase_photos(body: IdsIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """彻底删除：原图、缩略图、人脸特征都删掉，不能再恢复。"""
    return {"erased": svc.erase(db, me, album_of(db, me), body.ids)}


# ---- 修复与上色（A4-31～A4-33） ----


def _quota_out(db: Session, album) -> dict:
    q = svc.fix_quota(db, album)
    return {
        "used": q.used,
        "limit": rules.FIX_MONTHLY_FREE,
        "left": q.left,
        "resets_on": f"{q.resets_on:%Y-%m-%d}",
        "price_fen": rules.FIX_PRICE_FEN,
        "kinds": [{"key": k, "name": v} for k, v in rules.FIX_KINDS.items()],
    }


@router.get("/fix/quota")
def fix_quota(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """这个月全家还剩几次免费修复、上色，用完以后每次多少钱。"""
    return _quota_out(db, album_of(db, me))


def _fix_detail(db: Session, fix: AlbumFix) -> dict:
    source = db.get(AlbumPhoto, fix.photo_id)
    result = db.get(AlbumPhoto, fix.result_photo_id) if fix.result_photo_id else None
    pay = payments.by_no(db, fix.pay_no) if fix.pay_no else None

    def pic(p: AlbumPhoto | None) -> dict | None:
        if p is None or p.deleted_at is not None:
            return None
        return {
            "id": p.id,
            "thumb": photo_out(p)["thumb"],
            "url": photo_detail(p, db.get(StoredFile, p.file_id))["url"],
        }

    return fix_out(fix, pic(source), pic(result), pay and {**order_out(pay), "prepay": payments.prepay(pay)})


class FixIn(BaseModel):
    points: bool = False
    kind: str = Field(description="restore 老照片修复 / colorize 黑白上色")


@router.post("/photos/{photo_id}/fix")
def start_fix(
    request: Request,
    photo_id: int,
    body: FixIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """修复或上色一张照片。有免费次数直接排队；用完了返回 pay（待支付），付了再排队（D-120）。"""
    album = album_of(db, me)
    fix, _ = svc.start_fix(
        db, me, album, svc.photo_of(db, album, photo_id), body.kind, request if body.points else None
    )
    return _fix_detail(db, fix)


@router.get("/fixes/{fix_id}")
def get_fix(fix_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一次修复的进度和结果（原图、结果图都给，页面上前后对比）。"""
    fix = db.get(AlbumFix, fix_id)
    if fix is None or fix.album_id != album_of(db, me).id:
        raise HTTPException(404, "没有这次修复")
    svc.refresh_fix(db, fix)
    return _fix_detail(db, fix)


# ---- 智能搜索（A4-34） ----


def _search_out(result: svc.SearchResult, by: str, query: str) -> dict:
    return {
        "query": query,
        "by": by,
        "summary": svc.search_summary(result),
        "time": result.cond.time_text,
        "people": result.people,
        "scenes": result.cond.scenes,
        "notes": result.notes,
        "total": result.total,
        "items": [photo_out(p) for p in result.photos],
    }


@router.get("/search")
async def search(
    q: str = Query(description="一句话，如「去年春节在外婆家的照片」"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """一句话搜照片：管家拆成时间、人物、场景再找（没配大模型时按关键词拆，by=keywords）。"""
    result, by = await svc.search_text(db, me, album_of(db, me), q)
    return _search_out(result, by, q.strip())


class VoiceSearch(BaseModel):
    q: str = Field(max_length=rules.SEARCH_QUERY_MAX)
    photo_ids: list[Annotated[int, Field(strict=True, gt=0)]] | None = Field(
        default=None, min_length=1, max_length=rules.SEARCH_RESULTS_MAX
    )


@router.post("/search/voice")
async def voice_search(body: VoiceSearch, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """语音转写从请求体读取；可只在上轮候选里筛选，始终限制当前相册和未删除照片。"""
    result, by = await svc.search_text(db, me, album_of(db, me), body.q, within=body.photo_ids)
    return _search_out(result, by, body.q.strip())


# ---- 回忆视频（A5-31～A5-33） ----


def _video_out(db: Session, me: Resident, v: AlbumVideo, detail: bool = False) -> dict:
    out = video_out(v, svc.videos_ahead(db, v), v.resident_id == me.id or svc.is_manager(me))
    if detail:
        out["photos"] = [
            photo_out(p) for p in (db.get(AlbumPhoto, i) for i in v.photo_ids) if p is not None and p.deleted_at is None
        ]
    return out


@router.get("/videos/options")
def video_options(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """做视频前选什么：有照片的年份和张数、5 首配乐、张数和标题的限制。"""
    album = album_of(db, me)
    return {
        "years": [{"year": y, "photos": n} for y, n in svc.video_years(db, album)],
        "music": [{"key": k, "name": v} for k, v in rules.MUSIC.items()],
        "photos_min": rules.VIDEO_PHOTOS_MIN,
        "photos_max": rules.VIDEO_PHOTOS_MAX,
        "title_max": rules.VIDEO_TITLE_MAX,
        "seconds": rules.VIDEO_SECONDS,
        "house": db.get(House, me.house_id).label,
    }


@router.get("/videos/pick")
def pick_video_photos(
    year: int = Query(ge=1900, le=2100), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """这一年中台挑的照片（每个月轮着挑，有人脸、有场景的优先），居民可以去掉不要的。"""
    return {"items": [photo_out(p) for p in svc.pick_photos(db, album_of(db, me), year)]}


class VideoIn(BaseModel):
    year: int = Field(ge=1900, le=2100)
    title: str = Field(max_length=40)
    music: str
    photo_ids: list[int] = Field(max_length=rules.VIDEO_PHOTOS_MAX * 2)


@router.post("/videos", status_code=201)
def create_video(body: VideoIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """做一段回忆视频：排进队，做好了发站内信（A5-32）。"""
    video = svc.start_video(db, me, album_of(db, me), body.year, body.title, body.music, body.photo_ids)
    return _video_out(db, me, video, detail=True)


def _seed_demo_videos(db: Session, me: Resident, album: Album) -> list[AlbumVideo]:
    photos = list(
        db.scalars(
            select(AlbumPhoto)
            .where(AlbumPhoto.album_id == album.id, svc.LIVE)
            .order_by(AlbumPhoto.sort_at.desc(), AlbumPhoto.id.desc())
            .limit(20)
        )
    )
    if len(photos) < rules.VIDEO_PHOTOS_MIN:
        return []
    now = utcnow()
    specs = [
        ("2026 春节全家福", 2026, "festive", photos[: min(10, len(photos))]),
        ("宝宝生日与周末时光", 2026, "warm", photos[1 : min(9, len(photos))] if len(photos) >= 7 else photos[:6]),
        ("仲夏海边与公园漫步", 2025, "light", photos[2 : min(10, len(photos))] if len(photos) >= 8 else photos[:6]),
        ("爸妈温暖日常纪念", 2025, "nostalgic", photos[-min(8, len(photos)) :]),
    ]
    created: list[AlbumVideo] = []
    for title, year, music, slice_photos in specs:
        if len(slice_photos) < rules.VIDEO_PHOTOS_MIN:
            slice_photos = photos[: rules.VIDEO_PHOTOS_MIN]
        v = AlbumVideo(
            album_id=album.id,
            resident_id=me.id,
            resident_name=me.name or "家人",
            title=title,
            year=year,
            music=music,
            photo_ids=[p.id for p in slice_photos],
            status="queued",
            file_key="",
            cover_key=slice_photos[0].thumb_key,
            created_at=now,
        )
        db.add(v)
        created.append(v)
    db.commit()
    svc.kick_media()
    return list(reversed(created))


@router.get("/videos")
def list_videos(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """全家做过的回忆视频，新的在前。"""
    album = album_of(db, me)
    videos = list(
        db.scalars(select(AlbumVideo).where(AlbumVideo.album_id == album.id).order_by(AlbumVideo.id.desc())).all()
    )
    if not videos:
        videos = _seed_demo_videos(db, me, album)
    else:
        upgraded = False
        for v in videos:
            if v.status == "done" and not v.file_key and len(v.photo_ids) >= rules.VIDEO_PHOTOS_MIN:
                v.status = "queued"
                v.done_at = None
                upgraded = True
        if upgraded:
            db.commit()
            svc.kick_media()
    return {"items": [_video_out(db, me, v) for v in videos]}


@router.get("/videos/{video_id}")
def get_video(video_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    video = svc.video_of(db, album_of(db, me), video_id)
    if video.status in ("queued", "running"):
        svc.kick_media()  # 服务重启后有人来看，接着做
    return _video_out(db, me, video, detail=True)


@router.delete("/videos/{video_id}")
def remove_video(video_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.delete_video(db, me, svc.video_of(db, album_of(db, me), video_id))
    return {"ok": True}


@router.post("/videos/{video_id}/share")
def share_video(video_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """分享链接：7 天有效，过期了再点换一个新的（A5-33）。"""
    video = svc.share_video(db, svc.video_of(db, album_of(db, me), video_id))
    return _video_out(db, me, video)["share"]


@router.delete("/videos/{video_id}/share")
def unshare_video(video_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.unshare_video(db, svc.video_of(db, album_of(db, me), video_id))
    return {"ok": True}


@router.get("/share/{token}", response_class=HTMLResponse, include_in_schema=False)
def share_page(token: str, db: Session = Depends(get_db)):
    """分享页：不用登录，只有这一段视频。过期、取消了的打不开（A5-33）。"""
    video, expired = svc.shared_video(db, token)
    page = SHARE_PAGE.read_text(encoding="utf-8")
    if video is None or expired:
        why = "这个分享已经过期了（分享链接 7 天有效）" if expired else "这个分享已经取消了"
        body = f'<p class="gone">{why}，请让家人重新分享一次</p>'
        return HTMLResponse(page.replace("{{title}}", "分享已失效").replace("{{body}}", body), status_code=410)
    media = client.temp_link(svc.BUCKET, video.file_key, SHARE_LINK_EXPIRES)
    cover = client.temp_link(svc.BUCKET, video.cover_key, SHARE_LINK_EXPIRES)
    expires = cn_date(video.share_expires_at)
    body = (
        f'<video src="{escape(media)}" poster="{escape(cover)}" controls playsinline webkit-playsinline '
        f'x5-playsinline preload="metadata" aria-label="{escape(video.title)}"></video>'
        f'<p class="from">{escape(video.title)} · {escape(video.resident_name)} 分享 · '
        f"{expires.month}月{expires.day}日前有效</p>"
    )
    return HTMLResponse(page.replace("{{title}}", escape(video.title)).replace("{{body}}", body))


# ---- 打包导出（A5-35） ----


def _export_detail(db: Session, album) -> dict:
    exp = svc.latest_export(db, album)
    url = client.temp_link(svc.BUCKET, exp.file_key) if exp and exp.status == "done" else None
    space = space_of(db, album)
    return {"export": exp and export_out(exp, url), "photos": space.photos - _trashed(db, album)}


def _trashed(db: Session, album) -> int:
    return (
        db.scalar(
            select(func.count(AlbumPhoto.id)).where(AlbumPhoto.album_id == album.id, AlbumPhoto.deleted_at.is_not(None))
        )
        or 0
    )


@router.get("/export")
def get_export(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """最近一次打包：在打、打好了（给 10 分钟有效的下载链接）、过期了。"""
    album = album_of(db, me)
    exp = svc.latest_export(db, album)
    if exp is not None and exp.status in ("queued", "running"):
        svc.kick_media()
    return _export_detail(db, album)


@router.post("/export")
def start_export(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """把全部照片（不含回收站）打成一个 zip，打好了发站内信。"""
    album = album_of(db, me)
    svc.start_export(db, me, album)
    return _export_detail(db, album)


# ---- 内部接口：给相册 MCP 用（A4-35，mcp/hys_album/） ----

internal = APIRouter(prefix="/album", tags=["内部：AI 相册"])
CARD_PHOTOS = 6  # 对话里的照片卡最多几张（D-101）


class InternalSearchIn(BaseModel):
    resident_id: int
    house_id: int
    query: str = Field(max_length=200)


@internal.post("/search")
async def internal_search(body: InternalSearchIn, db: Session = Depends(get_db)):
    """家庭管家搜照片：网关注入的居民身份，回照片卡（最多 6 张缩略图 + 在相册里看全部的链接）。
    居民没绑定这套房返回 403，话说不清返回 400，detail 都能直接转告居民。"""
    me = db.get(Resident, body.resident_id)
    if me is None or not me.activated or me.house_id != body.house_id:
        raise HTTPException(403, "您还没有绑定房屋，绑定后才能用家庭相册")
    result, by = await svc.search_text(db, me, album_of(db, me), body.query)
    query = body.query.strip()
    return {
        "query": query,
        "summary": svc.search_summary(result),
        "total": result.total,
        "notes": result.notes,
        "photos": [
            {"id": p.id, "thumb": photo_out(p)["thumb"], "taken_at": cn_iso(p.taken_at)}
            for p in result.photos[:CARD_PHOTOS]
        ],
        "link": f"/s/album/search?q={quote(query)}",
        "by": by,
    }
