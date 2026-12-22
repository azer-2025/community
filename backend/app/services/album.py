"""AI 相册（A，D-101）：找到居民的相册、家庭空间、登记照片（读 EXIF 拍摄时间、生成缩略图）；
人物识别（A3-31、A3-32、A3-35，户主开启后本机 insightface 识别人脸、聚成人物）和场景标签（A3-33，千问看图）。

识别和打标签在后台线程里一张张做：照片登记后、户主开启人物识别后叫醒它（`kick`），服务重启时接着做（`resume_unfinished`）。

W4～W5（D-120）：回收站（A5-34，30 天后定时任务彻底删）；老照片修复、黑白上色（A4-31～A4-33，百炼改图，结果另存新照片，
每户每月免费次数，超出走模拟支付）；一句话智能搜索（A4-34，DeepSeek 拆成时间 + 人物 + 场景，没配模型按关键词拆）；
回忆视频（A5-31～A5-33，中台合成配乐、字幕，ffmpeg 编码，分享链接 7 天有效）；打包导出（A5-35）。
修复、视频、打包在另一个后台线程里排队做（`kick_media`），做完发站内信（A5-32）。

命令行（backend/ 下运行）：

    python -m app.services.album fix-samples          # 10 张老照片样例跑修复、上色，出前后对比图（要 DASHSCOPE_API_KEY）
    python -m app.services.album eval-search          # 10 条搜索句子让真模型拆条件、判分（要 DEEPSEEK_API_KEY）
    python -m app.services.album sample-video out.mp4 # 用原型里的演示照片合成一段 1 分钟回忆视频（不用密钥）
    python -m app.services.album eval-faces <目录>      # 人物聚类评测（A3-31）
"""

import io
import json
import re
import secrets
import subprocess
import tempfile
import threading
import tomllib
import wave
import zipfile
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import httpx
import numpy as np
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps, UnidentifiedImageError
from sqlalchemy import and_, delete, event, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..agent.llm import complete
from ..ai import client as ai_client
from ..ai import faces, label, vision
from ..ai import image as ai_image
from ..config import AGENTS_DIR, BASE_DIR, DASHSCOPE_API_KEY, DEEPSEEK_API_KEY, REPO_DIR
from ..db import SessionLocal
from ..models.ai import AiCall
from ..models.album import Album, AlbumExport, AlbumFace, AlbumFix, AlbumPerson, AlbumPhoto, AlbumPhotoTag, AlbumVideo
from ..models.houses import Resident
from ..models.payments import PayOrder
from ..models.storage import UPLOAD_DONE, StoredFile
from ..rules import album as rules
from ..rules.album import PHOTO_TYPES, QUOTA_BYTES, QUOTA_WARN_PERCENT, THUMB_SHORT_SIDE
from ..services import album_story, jobs, notify, payments
from ..services.household import group_of
from ..services.storage import reject
from ..storage import client
from ..storage.buckets import BUCKETS
from ..timeutil import CN, cn_date, cn_day_start, cn_today, utcnow
from .resident_points import finish_job, reserve_in_db

BUCKET = BUCKETS["album"]
EARLIEST = datetime(1900, 1, 1, tzinfo=UTC).replace(tzinfo=None)  # 比这还早的拍摄时间是相机没设时间
# EXIF 里的拍摄时间：DateTimeOriginal、DateTimeDigitized（在 Exif 子目录 0x8769 里），时区 OffsetTimeOriginal
EXIF_IFD, TAKEN_TAGS, OFFSET_TAG = 0x8769, (36867, 36868), 36881
ORIENTATION_TAG = 0x0112
LIVE = AlbumPhoto.deleted_at.is_(None)  # 不在回收站里的照片（A5-34）


def uploader_of(resident: Resident) -> str:
    return f"resident:{resident.id}"


def album_of(db: Session, resident: Resident) -> Album:
    """居民所在住户组的相册，组里第一次有人打开时建。"""
    household = group_of(resident)
    query = select(Album).where(Album.house_id == resident.house_id, Album.household == household)
    album = db.scalar(query)
    if album is None:
        album = Album(house_id=resident.house_id, household=household)
        db.add(album)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            album = db.scalar(query)
            if album is None:
                raise
    return album


@dataclass(frozen=True)
class Space:
    used: int
    photos: int

    @property
    def percent(self) -> int:
        return min(100, self.used * 100 // QUOTA_BYTES)

    @property
    def left(self) -> int:
        return max(0, QUOTA_BYTES - self.used)


def space_of(db: Session, album: Album) -> Space:
    used, photos = db.execute(
        select(func.coalesce(func.sum(AlbumPhoto.size + AlbumPhoto.thumb_size), 0), func.count(AlbumPhoto.id)).where(
            AlbumPhoto.album_id == album.id
        )
    ).one()
    return Space(int(used), int(photos))


def space_out(space: Space) -> dict:
    return {
        "used": space.used,
        "total": QUOTA_BYTES,
        "percent": space.percent,
        "warn": space.percent >= QUOTA_WARN_PERCENT,
        "photos": space.photos,
    }


def size_text(size: int) -> str:
    return f"{size / 1024**2:.1f} MB" if size >= 1024**2 else f"{-(-size // 1024)} KB"


def check_room(db: Session, album: Album, size: int) -> None:
    """放不下这么大的照片就拒绝：申请上传时查一次，登记时再查一次（几张同时传，申请时都还放得下）。"""
    space = space_of(db, album)
    if size > space.left:
        raise HTTPException(
            400,
            f"家庭空间满了：每户 {QUOTA_BYTES // 1024**3} GB，只剩 {size_text(space.left)}，这张有 {size_text(size)}",
        )


def check_type(content_type: str) -> None:
    if content_type not in PHOTO_TYPES:
        raise HTTPException(400, f"只能上传{'、'.join(PHOTO_TYPES.values())}格式的照片")


def taken_at_of(image: Image.Image) -> datetime | None:
    """EXIF 拍摄时间转成 UTC。照片里没写时区（OffsetTimeOriginal）的按北京时间算；读不出、明显不对的当没有。"""
    exif = image.getexif().get_ifd(EXIF_IFD)
    for tag in TAKEN_TAGS:
        text = str(exif.get(tag) or "").strip("\x00 ")
        zone = str(exif.get(OFFSET_TAG) or "").strip("\x00 ") or "+08:00"
        try:
            taken = datetime.strptime(f"{text} {zone}", "%Y:%m:%d %H:%M:%S %z").astimezone(UTC).replace(tzinfo=None)
        except ValueError:
            continue
        if EARLIEST <= taken <= utcnow() + timedelta(days=1):
            return taken
    return None


def upright_size(image: Image.Image) -> tuple[int, int]:
    """按 EXIF 方向转正后的宽高：方向是 5～8（手机竖着拍）时宽高对调。只读文件头，不解码像素。"""
    width, height = image.size
    return (height, width) if image.getexif().get(ORIENTATION_TAG) in (5, 6, 7, 8) else (width, height)


def thumbnail(image: Image.Image) -> bytes:
    """按 EXIF 方向转正，短边缩到 THUMB_SHORT_SIDE 的 JPEG。"""
    image.draft("RGB", (THUMB_SHORT_SIDE, THUMB_SHORT_SIDE))  # JPEG 解码时就按 1/2、1/4、1/8 先缩，大图省内存和时间
    upright = ImageOps.exif_transpose(image)
    scale = THUMB_SHORT_SIDE / min(upright.size)
    if scale < 1:
        upright = upright.resize(
            (round(upright.width * scale), round(upright.height * scale)), Image.Resampling.LANCZOS
        )
    if upright.mode != "RGB":
        background = Image.new("RGB", upright.size, "white")  # 透明的 PNG、WebP 垫白底
        background.paste(upright, mask=upright.convert("RGBA").getchannel("A"))
        upright = background
    out = io.BytesIO()
    upright.save(out, "JPEG", quality=82, optimize=True)
    return out.getvalue()


def register(db: Session, resident: Resident, album: Album, f: StoredFile) -> AlbumPhoto:
    """把传完、校验过的原图登记成相册照片。同一个文件重复登记（断网重试）返回同一张。"""
    photo = db.scalar(select(AlbumPhoto).where(AlbumPhoto.file_id == f.id))
    if photo is not None:
        return photo
    check_room(db, album, f.size)
    data = client.read(BUCKET, f.key)
    try:
        with Image.open(io.BytesIO(data)) as image:
            width, height = upright_size(image)  # 要在 thumbnail 缩小解码之前读
            taken_at = taken_at_of(image)
            thumb = thumbnail(image)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError) as e:
        reject(db, f)
        raise HTTPException(400, f"「{f.filename}」打不开，可能已损坏，已删除，请换一张") from e
    check_room(db, album, f.size + len(thumb))
    thumb_key = f.key.rsplit(".", 1)[0] + "_thumb.jpg"
    client.put_bytes(BUCKET, thumb_key, thumb, "image/jpeg")
    photo = AlbumPhoto(
        album_id=album.id,
        file_id=f.id,
        thumb_key=thumb_key,
        thumb_size=len(thumb),
        size=f.size,
        width=width,
        height=height,
        taken_at=taken_at,
        sort_at=taken_at or utcnow(),
        uploader_id=resident.id,
        uploader_name=resident.name,
    )
    db.add(photo)
    db.commit()
    kick()
    return photo


# ---- 人物识别开关（A3-31、A3-35，D-116） ----


def is_manager(me: Resident) -> bool:
    """户主：业主组里台账关系是「业主」的，租户组里的租户（D-116）。家属不能替户主开关人物识别。"""
    return me.relation == rules.FACE_MANAGERS[group_of(me)]


def require_manager(me: Resident) -> None:
    if not is_manager(me):
        raise HTTPException(403, f"人物识别要{rules.FACE_MANAGERS[group_of(me)]}本人开启或关闭")


def face_on(album: Album) -> bool:
    """开着、并且是按现在这版说明同意的。说明改了升版本，旧版本同意的要户主重新同意。"""
    return album.face_on_at is not None and album.face_version == rules.FACE_CONSENT_VERSION


def turn_on(db: Session, me: Resident, album: Album) -> None:
    require_manager(me)
    album.face_on_at, album.face_by, album.face_version = utcnow(), me.id, rules.FACE_CONSENT_VERSION
    db.commit()
    kick()


def _drop_faces(db: Session, album: Album, person_ids: list[int] | None) -> None:
    """删人脸特征和人物：person_ids 为空是全户。真删，不留特征。"""
    faces = delete(AlbumFace).where(AlbumFace.album_id == album.id)
    people = delete(AlbumPerson).where(AlbumPerson.album_id == album.id)
    if person_ids is not None:
        faces = faces.where(AlbumFace.person_id.in_(person_ids))
        people = people.where(AlbumPerson.id.in_(person_ids))
        # 别的脸上「不是 TA」指着这些人物的，人物都没了，记号也去掉
        db.execute(
            update(AlbumFace)
            .where(AlbumFace.album_id == album.id, AlbumFace.not_person_id.in_(person_ids))
            .values(not_person_id=None)
        )
    db.execute(faces)
    db.execute(people)


def turn_off(db: Session, me: Resident, album: Album) -> None:
    """户主关闭：全户的人脸特征、人物和名字马上删掉，照片不动（A3-35）。"""
    require_manager(me)
    _drop_faces(db, album, None)
    db.execute(update(AlbumPhoto).where(AlbumPhoto.album_id == album.id).values(faces_at=None))
    album.face_on_at = album.face_by = album.face_version = None
    db.commit()


def forget_me(db: Session, me: Resident, album: Album) -> int:
    """成员删掉自己的人脸数据：标了「这是我」的人物连同人脸特征一起删。返回删了几个人物。"""
    mine = list(
        db.scalars(select(AlbumPerson.id).where(AlbumPerson.album_id == album.id, AlbumPerson.resident_id == me.id))
    )
    if not mine:
        raise HTTPException(400, "还没有标「这是我」的人物：先在人物里找到自己，标一下「这是我」再删")
    _drop_faces(db, album, mine)
    db.commit()
    return len(mine)


def face_progress(db: Session, album: Album) -> dict:
    total = db.scalar(select(func.count(AlbumPhoto.id)).where(AlbumPhoto.album_id == album.id)) or 0
    done = db.scalar(
        select(func.count(AlbumPhoto.id)).where(AlbumPhoto.album_id == album.id, AlbumPhoto.faces_at.is_not(None))
    )
    return {"done": done or 0, "total": total}


# ---- 识别：人脸和场景标签 ----


def _vector(face: AlbumFace) -> np.ndarray:
    return np.frombuffer(face.embedding, dtype=np.float32)


def nearest(vec: np.ndarray, groups: dict[int, np.ndarray], skip: int | None = None) -> tuple[int | None, float]:
    """和每个人物最像的 FACE_TOP 张脸的平均相似度，取最高的那个人物；够不上 FACE_SAME 返回 (None, 分数)。"""
    best, best_score = None, -1.0
    for person_id, vecs in groups.items():
        if person_id == skip:
            continue
        sims = np.sort(vecs @ vec)[::-1][: rules.FACE_TOP]
        score = float(sims.mean())
        if score > best_score:
            best, best_score = person_id, score
    return (best if best_score >= rules.FACE_SAME else None), best_score


def _groups(db: Session, album: Album) -> dict[int, np.ndarray]:
    groups: dict[int, list[np.ndarray]] = {}
    for face in db.scalars(select(AlbumFace).where(AlbumFace.album_id == album.id, AlbumFace.person_id.is_not(None))):
        groups.setdefault(face.person_id, []).append(_vector(face))  # type: ignore[arg-type]
    return {k: np.vstack(v) for k, v in groups.items()}


def _read_upright(photo: AlbumPhoto, db: Session, side: int) -> Image.Image:
    """原图转正，长边缩到 side（识别不用原图那么大，省内存和时间）。"""
    f = db.get(StoredFile, photo.file_id)
    with Image.open(io.BytesIO(client.read(BUCKET, f.key))) as image:
        image.draft("RGB", (side, side))
        upright = ImageOps.exif_transpose(image).convert("RGB")
    upright.thumbnail((side, side), Image.Resampling.LANCZOS)
    return upright


def find_faces(db: Session, album: Album, photo: AlbumPhoto) -> int:
    """识别一张照片的人脸，归进已有人物或新建人物。返回找到几张脸。模型没装就报错（部署问题，不当成没有脸）。"""
    image = _read_upright(photo, db, rules.FACE_ANALYZE_SIDE)
    found = faces.faces_in(image, min_score=rules.FACE_MIN_SCORE, min_px=rules.FACE_MIN_PX)
    groups = _groups(db, album)
    for face in found:
        person_id, _ = nearest(face.embedding, groups)
        if person_id is None:
            person = AlbumPerson(album_id=album.id)
            db.add(person)
            db.flush()
            person_id = person.id
        x, y, w, h = face.box
        db.add(
            AlbumFace(
                album_id=album.id,
                photo_id=photo.id,
                person_id=person_id,
                x=x,
                y=y,
                w=w,
                h=h,
                score=face.score,
                embedding=face.embedding.tobytes(),
            )
        )
        groups[person_id] = (
            np.vstack([groups[person_id], face.embedding]) if person_id in groups else face.embedding[None]
        )
    photo.faces_at = utcnow()
    db.commit()
    return len(found)


TAG_PROMPT = (
    "这是一张家庭相册里的照片。从下面的标签里挑出最符合这张照片的，最多 {n} 个，"
    "只回标签本身、用顿号隔开，一个都不符合就回「无」：{tags}"
)


def parse_tags(text: str) -> list[str]:
    """模型回的话里按规则里的顺序挑出标签，最多 TAGS_PER_PHOTO 个。"""
    return [t for t in rules.SCENE_TAGS if t in text][: rules.TAGS_PER_PHOTO]


def tag_photo(db: Session, http: httpx.Client, photo: AlbumPhoto) -> list[str]:
    """千问看图打场景标签。调用失败记在照片上、不再自动重试，错误也记在 ai_call 里。"""
    image = _read_upright(photo, db, rules.TAG_IMAGE_SIDE)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "photo.jpg"
        image.save(path, "JPEG", quality=85)
        prompt = TAG_PROMPT.format(n=rules.TAGS_PER_PHOTO, tags="、".join(rules.SCENE_TAGS))
        try:
            text = vision.describe(http, db, path, prompt, caller="album-tags").text
        except (ai_client.AiError, httpx.HTTPError) as e:
            photo.tags_at, photo.tags_error = utcnow(), f"{type(e).__name__}: {e}"[:300]
            db.commit()
            return []
    tags = parse_tags(text)
    db.execute(delete(AlbumPhotoTag).where(AlbumPhotoTag.photo_id == photo.id))
    db.add_all(AlbumPhotoTag(photo_id=photo.id, tag=t) for t in tags)
    photo.tags_at, photo.tags_error = utcnow(), ""
    db.commit()
    return tags


def _next(db: Session) -> AlbumPhoto | None:
    """下一张要做的，旧的先做：开着人物识别、还没识别人脸的（要装了人脸模型），还没打标签的（要配了百炼密钥）。
    做不了的不排进来：没装模型、没配密钥的环境（本地、CI）后台线程看一眼就退出。"""
    todo = []
    if faces.installed():
        on = select(Album.id).where(Album.face_on_at.is_not(None), Album.face_version == rules.FACE_CONSENT_VERSION)
        todo.append(AlbumPhoto.faces_at.is_(None) & AlbumPhoto.album_id.in_(on))
    if DASHSCOPE_API_KEY:
        todo.append(AlbumPhoto.tags_at.is_(None))
    if not todo:
        return None
    return db.scalars(select(AlbumPhoto).where(LIVE, or_(*todo)).order_by(AlbumPhoto.id).limit(1)).first()


def analyze_one(db: Session, http: httpx.Client | None, photo: AlbumPhoto) -> None:
    """一张照片：要识别人脸就识别，要打标签就打。存储读不出的照片两项都记为做过（原因记下），免得卡住队列。"""
    album = db.get(Album, photo.album_id)
    try:
        if photo.faces_at is None and face_on(album) and faces.installed():
            find_faces(db, album, photo)
        if photo.tags_at is None and http is not None:
            tag_photo(db, http, photo)
    except (BotoCoreError, ClientError, UnidentifiedImageError, OSError) as e:
        db.rollback()
        photo.tags_at = photo.tags_at or utcnow()
        photo.faces_at = photo.faces_at or utcnow()
        photo.tags_error = f"照片读不出来：{type(e).__name__}: {e}"[:300]
        db.commit()


def analyze_pending(limit: int | None = None) -> int:
    """把要做的照片一张张做完，返回做了几张。"""
    count = 0
    http = ai_client.new_http() if DASHSCOPE_API_KEY else None
    try:
        while limit is None or count < limit:
            with SessionLocal() as db:
                photo = _next(db)
                if photo is None:
                    return count
                analyze_one(db, http, photo)
            count += 1
        return count
    finally:
        if http is not None:
            http.close()


_lock = threading.Lock()
_wake = threading.Event()
_worker: threading.Thread | None = None


def _run() -> None:
    global _worker
    try:
        while True:
            _wake.clear()
            analyze_pending()
            with _lock:
                if not _wake.is_set():
                    return
    finally:
        with _lock:
            _worker = None


def kick() -> None:
    """有新照片或刚开启人物识别：叫后台线程起来做。已经在做就只做个记号，做完这轮再查一次。"""
    global _worker
    with _lock:
        _wake.set()
        if _worker is None:
            _worker = threading.Thread(target=_run, name="album-analyze", daemon=True)
            _worker.start()


def resume_unfinished() -> None:
    """服务启动时调：上次没做完的接着做（人脸、标签；修复、视频、打包）。"""
    kick()
    kick_media()


# ---- 人物（A3-32、A3-34） ----


def person_of(db: Session, album: Album, person_id: int) -> AlbumPerson:
    person = db.get(AlbumPerson, person_id)
    if person is None or person.album_id != album.id:
        raise HTTPException(404, "没有这个人物")
    return person


def rename(db: Session, person: AlbumPerson, name: str) -> None:
    name = name.strip()
    if len(name) > rules.PERSON_NAME_MAX:
        raise HTTPException(400, f"名字不超过 {rules.PERSON_NAME_MAX} 个字")
    person.name = name
    db.commit()


def mark_me(db: Session, me: Resident, album: Album, person: AlbumPerson, is_me: bool) -> None:
    """标「这是我」：一个人只能标一个人物，标新的就把旧的去掉；名字空着的顺便填上自己的名字。"""
    if is_me:
        db.execute(
            update(AlbumPerson)
            .where(AlbumPerson.album_id == album.id, AlbumPerson.resident_id == me.id)
            .values(resident_id=None)
        )
        if person.resident_id not in (None, me.id):
            raise HTTPException(400, "这个人物已经被别的家人标成自己了")
        person.resident_id = me.id
        person.name = person.name or me.name
    elif person.resident_id == me.id:
        person.resident_id = None
    db.commit()


def merge(db: Session, album: Album, keep: AlbumPerson, gone: AlbumPerson) -> None:
    """把 gone 合进 keep：脸都归到 keep，名字和「这是我」keep 没有的从 gone 拿过来，gone 删掉。"""
    if keep.id == gone.id:
        raise HTTPException(400, "是同一个人物，不用合并")
    db.execute(update(AlbumFace).where(AlbumFace.person_id == gone.id).values(person_id=keep.id))
    db.execute(update(AlbumFace).where(AlbumFace.not_person_id == gone.id).values(not_person_id=keep.id))
    keep.name = keep.name or gone.name
    keep.resident_id = keep.resident_id or gone.resident_id
    db.delete(gone)
    db.commit()


def not_this_person(db: Session, album: Album, person: AlbumPerson, photo_id: int) -> None:
    """「这张不是 TA」：这张照片里归给 TA 的脸移出来，另找最像的别的人物（找不到就单独成一个），以后不再归回 TA。"""
    moved = list(db.scalars(select(AlbumFace).where(AlbumFace.person_id == person.id, AlbumFace.photo_id == photo_id)))
    if not moved:
        raise HTTPException(404, "这张照片不在这个人物里")
    for face in moved:
        face.person_id, face.not_person_id = None, person.id
    db.flush()
    groups = _groups(db, album)
    for face in moved:
        target, _ = nearest(_vector(face), groups, skip=person.id)
        if target is None:
            other = AlbumPerson(album_id=album.id)
            db.add(other)
            db.flush()
            target = other.id
        face.person_id = target
    remaining = db.scalar(select(func.count(AlbumFace.id)).where(AlbumFace.person_id == person.id))
    if not remaining:
        db.delete(person)
    db.commit()


def cover_faces(db: Session, person_ids: list[int]) -> dict[int, AlbumFace]:
    """每个人物做头像的脸：最大、最清楚的那张。"""
    best: dict[int, AlbumFace] = {}
    live = select(AlbumPhoto.id).where(LIVE)
    for face in db.scalars(select(AlbumFace).where(AlbumFace.person_id.in_(person_ids), AlbumFace.photo_id.in_(live))):
        old = best.get(face.person_id)  # type: ignore[arg-type]
        if old is None or face.w * face.h * face.score > old.w * old.h * old.score:
            best[face.person_id] = face  # type: ignore[index]
    return best


def people_of(db: Session, album: Album) -> list[tuple[AlbumPerson, int]]:
    """人物和照片数，照片多的在前。回收站里的照片不算。"""
    counts = db.execute(
        select(AlbumFace.person_id, func.count(func.distinct(AlbumFace.photo_id)))
        .join(AlbumPhoto, AlbumPhoto.id == AlbumFace.photo_id)
        .where(AlbumFace.album_id == album.id, AlbumFace.person_id.is_not(None), LIVE)
        .group_by(AlbumFace.person_id)
    ).all()
    by_id = {p.id: p for p in db.scalars(select(AlbumPerson).where(AlbumPerson.album_id == album.id))}
    rows = [(by_id[pid], n) for pid, n in counts if pid in by_id]
    return sorted(rows, key=lambda r: (-r[1], r[0].name == "", r[0].id))


def tags_of(db: Session, album: Album) -> list[tuple[str, int, AlbumPhoto]]:
    """场景：标签、张数、封面，按规则里的顺序。封面取这个标签里最新的、还没给前面的标签当过封面的一张，
    免得一张照片同时打了几个标签时几张封面都一样；全都用过了才重复。"""
    rows = db.execute(
        select(AlbumPhotoTag.tag, AlbumPhoto.id)
        .join(AlbumPhoto, AlbumPhoto.id == AlbumPhotoTag.photo_id)
        .where(AlbumPhoto.album_id == album.id, LIVE)
        .order_by(AlbumPhoto.sort_at.desc(), AlbumPhoto.id.desc())
    ).all()
    by_tag: dict[str, list[int]] = {}
    for tag, photo_id in rows:
        by_tag.setdefault(tag, []).append(photo_id)
    used: set[int] = set()
    out = []
    for tag in rules.SCENE_TAGS:
        ids = by_tag.get(tag)
        if not ids:
            continue
        cover = next((i for i in ids if i not in used), ids[0])
        used.add(cover)
        out.append((tag, len(ids), db.get(AlbumPhoto, cover)))
    return out


# ---- 回收站（A5-34） ----


def photo_of(db: Session, album: Album, photo_id: int, *, trashed: bool = False) -> AlbumPhoto:
    """相册里的一张照片：trashed=False 只认不在回收站的，True 只认回收站里的。别的户的一律说没有。"""
    photo = db.get(AlbumPhoto, photo_id)
    if photo is None or photo.album_id != album.id or (photo.deleted_at is not None) != trashed:
        raise HTTPException(404, "回收站里没有这张照片" if trashed else "没有这张照片")
    return photo


def can_delete(me: Resident, photo: AlbumPhoto) -> bool:
    """成员只能删自己传的，户主能删全部（D-101）。"""
    return photo.uploader_id == me.id or is_manager(me)


def can_restore(me: Resident, photo: AlbumPhoto) -> bool:
    """回收站里户主能恢复全部，成员只能恢复自己删的（D-101）。"""
    return photo.deleted_by == me.id or is_manager(me)


def _photos(db: Session, album: Album, ids: list[int], trashed: bool) -> list[AlbumPhoto]:
    if not ids:
        raise HTTPException(400, "先选照片")
    return [photo_of(db, album, i, trashed=trashed) for i in dict.fromkeys(ids)]


def trash(db: Session, me: Resident, album: Album, ids: list[int]) -> int:
    """删照片：先进回收站。有一张不能删就一张都不删，告诉居民为什么。"""
    photos = _photos(db, album, ids, trashed=False)
    if any(not can_delete(me, p) for p in photos):
        raise HTTPException(403, f"只能删自己传的照片，别人传的要{rules.FACE_MANAGERS[album.household]}来删")
    now = utcnow()
    for p in photos:
        p.deleted_at, p.deleted_by = now, me.id
    db.commit()
    return len(photos)


def restore(db: Session, me: Resident, album: Album, ids: list[int]) -> int:
    photos = _photos(db, album, ids, trashed=True)
    if any(not can_restore(me, p) for p in photos):
        raise HTTPException(403, f"只能恢复自己删的照片，别人删的要{rules.FACE_MANAGERS[album.household]}来恢复")
    for p in photos:
        p.deleted_at = p.deleted_by = None
    db.commit()
    return len(photos)


def purge_photo(db: Session, photo: AlbumPhoto) -> None:
    """彻底删掉一张照片：原图、缩略图、人脸特征、场景标签；没有照片了的人物一起删。不提交。"""
    f = db.get(StoredFile, photo.file_id)
    client.delete(BUCKET, photo.thumb_key)
    if f is not None:
        client.delete(BUCKET, f.key)
    person_ids = set(db.scalars(select(AlbumFace.person_id).where(AlbumFace.photo_id == photo.id)))
    db.execute(delete(AlbumFace).where(AlbumFace.photo_id == photo.id))
    db.execute(delete(AlbumPhotoTag).where(AlbumPhotoTag.photo_id == photo.id))
    db.execute(update(AlbumPerson).where(AlbumPerson.cover_photo_id == photo.id).values(cover_photo_id=None))
    db.flush()
    for pid in person_ids - {None}:
        if not db.scalar(select(func.count(AlbumFace.id)).where(AlbumFace.person_id == pid)):
            db.execute(update(AlbumFace).where(AlbumFace.not_person_id == pid).values(not_person_id=None))
            db.execute(delete(AlbumPerson).where(AlbumPerson.id == pid))
    album_story.purge_photo(db, photo.id)
    db.delete(photo)
    if f is not None:
        db.delete(f)
    db.flush()


def erase(db: Session, me: Resident, album: Album, ids: list[int]) -> int:
    """回收站里彻底删除（能恢复的人才能彻底删）。"""
    photos = _photos(db, album, ids, trashed=True)
    if any(not can_restore(me, p) for p in photos):
        raise HTTPException(403, f"只能彻底删除自己删的照片，别人删的要{rules.FACE_MANAGERS[album.household]}来删")
    for p in photos:
        purge_photo(db, p)
    db.commit()
    return len(photos)


def trash_expires(photo: AlbumPhoto) -> datetime:
    return photo.deleted_at + timedelta(days=rules.TRASH_KEEP_DAYS)  # type: ignore[operator]


@jobs.daily("album.purge", "03:20")
def purge_expired(db: Session, now: datetime) -> int:
    """每天彻底删掉回收站里放满 30 天的照片，删掉过期的打包文件。返回删了几张照片。"""
    cutoff = now - timedelta(days=rules.TRASH_KEEP_DAYS)
    count = 0
    for photo in db.scalars(select(AlbumPhoto).where(AlbumPhoto.deleted_at <= cutoff).order_by(AlbumPhoto.id)):
        purge_photo(db, photo)
        db.commit()
        count += 1
    for exp in db.scalars(select(AlbumExport).where(AlbumExport.status == "done", AlbumExport.expires_at <= now)):
        client.delete(BUCKET, exp.file_key)
        exp.status = "expired"
        db.commit()
    return count


# ---- 修复与上色（A4-31～A4-33） ----

RESTORE_PROMPT = (
    "修复这张老照片：去掉划痕、折痕、污渍、霉点和噪点，补好破损的地方，让画面清楚；"
    "人物的长相、表情、发型、衣服，画面的构图和原来的色调都保持不变，不要添加任何新东西。"
)
RESTORE_STRENGTH = 0.5  # 改动幅度：老照片修复要保住人的长相，不用大改
COLORIZE_PROMPT = (
    "给这张黑白老照片上色：皮肤、头发、衣服、天空、草木、房子都用自然真实的颜色，像当年用彩色胶卷拍的；"
    "人物长相和构图保持不变。"
)
UPSCALE_PROMPT = "图像超分。"
FIX_DONE_TITLE = {"restore": "老照片修好了", "colorize": "黑白照片上好色了"}
DOWNLOAD_ATTEMPTS = 3  # 结果图已经做好、已经花了钱，下载偶尔连不上多试两次


@dataclass(frozen=True)
class FixQuota:
    used: int
    resets_on: date

    @property
    def left(self) -> int:
        return max(rules.FIX_MONTHLY_FREE - self.used, 0)


def next_month(day: date) -> date:
    return date(day.year + day.month // 12, day.month % 12 + 1, 1)


def fix_quota(db: Session, album: Album, today: date | None = None) -> FixQuota:
    """这一户本月（北京时间）用了几次免费：用免费次数的、没失败没取消的都算（排队中、处理中先算上）。"""
    today = today or cn_today()
    used = db.scalar(
        select(func.count(AlbumFix.id)).where(
            AlbumFix.album_id == album.id,
            AlbumFix.free.is_(True),
            AlbumFix.status.not_in(("failed", "closed")),
            AlbumFix.created_at >= cn_day_start(today.replace(day=1)),
        )
    )
    return FixQuota(int(used or 0), next_month(today))


def start_fix(
    db: Session, me: Resident, album: Album, photo: AlbumPhoto, kind: str, points_request=None
) -> tuple[AlbumFix, PayOrder | None]:
    """要修复或上色一张照片：还有免费次数就直接排队；用完了先下一张支付单，付了再排队（D-120）。"""
    if kind not in rules.FIX_KINDS:
        raise HTTPException(400, f"只能做{'、'.join(rules.FIX_KINDS.values())}")
    busy = db.scalar(
        select(AlbumFix.id).where(
            AlbumFix.photo_id == photo.id, AlbumFix.kind == kind, AlbumFix.status.in_(("queued", "running"))
        )
    )
    if busy:
        raise HTTPException(409, f"这张照片正在{rules.FIX_KINDS[kind]}，做好了会发消息告诉您")
    check_room(db, album, photo.size)
    free = fix_quota(db, album).left > 0
    hold = reserve_in_db(db, points_request, me.id, kind) if not free and points_request else None
    fix = AlbumFix(
        album_id=album.id,
        photo_id=photo.id,
        kind=kind,
        resident_id=me.id,
        status="queued" if free or hold else "unpaid",
        free=free,
    )
    db.add(fix)
    db.flush()
    pay = None
    if hold:
        hold.job = f"album:{fix.id}"
    elif not free:
        pay = payments.create(
            db,
            biz="album_fix",
            biz_id=fix.id,
            subject=f"AI 相册 · {rules.FIX_KINDS[kind]} 1 次",
            amount_fen=rules.FIX_PRICE_FEN,
            resident_id=me.id,
        )
        fix.pay_no = pay.no
    db.commit()
    if free or hold:
        kick_media()
    return fix, pay


def _kick_after_commit(db: Session) -> None:
    """支付回调和记账在同一个事务里：提交以后再叫后台线程，免得线程先跑、看不到这一单。"""
    event.listen(db, "after_commit", lambda _s: kick_media(), once=True)


@payments.on_paid("album_fix")
def _fix_paid(db: Session, pay: PayOrder) -> None:
    fix = db.get(AlbumFix, pay.biz_id)
    if fix.status in ("unpaid", "closed"):
        fix.status = "queued"
        _kick_after_commit(db)


@payments.on_closed("album_fix")
def _fix_closed(db: Session, pay: PayOrder) -> None:
    fix = db.get(AlbumFix, pay.biz_id)
    if fix.status == "unpaid":
        fix.status, fix.done_at = "closed", utcnow()


def fix_input(data: bytes, out: Path) -> Path:
    """送去改图的照片：转正、RGB，宽高缩放到百炼要求的 512～4096 之间，存成 JPEG。"""
    with Image.open(io.BytesIO(data)) as image:
        img = ImageOps.exif_transpose(image).convert("RGB")
    if max(img.size) > rules.FIX_INPUT_MAX:
        img.thumbnail((rules.FIX_INPUT_MAX, rules.FIX_INPUT_MAX), Image.Resampling.LANCZOS)
    if min(img.size) < rules.FIX_INPUT_MIN:
        scale = rules.FIX_INPUT_MIN / min(img.size)
        size = (min(round(img.width * scale), rules.FIX_INPUT_MAX), min(round(img.height * scale), rules.FIX_INPUT_MAX))
        img = img.resize(size, Image.Resampling.LANCZOS)
    img.save(out, "JPEG", quality=92)
    return out


def _download(http: httpx.Client, url: str) -> bytes:
    for attempt in range(DOWNLOAD_ATTEMPTS):
        try:
            return ai_client.download(http, url)
        except httpx.TransportError:
            if attempt == DOWNLOAD_ATTEMPTS - 1:
                raise
    raise AssertionError("unreachable")


def fixed_image(http: httpx.Client, db: Session, kind: str, path: Path) -> Image.Image:
    """调百炼改图：修复是「按描述修改」去划痕污渍，修完短边还小的再高清放大 2 倍；上色是上色功能。"""
    if kind == "colorize":
        result = ai_image.edit_image(http, db, path, COLORIZE_PROMPT, function="colorization", caller="album-fix")
        return _open_result(_download(http, result.urls[0]))
    result = ai_image.edit_image(
        http, db, path, RESTORE_PROMPT, function="description_edit", strength=RESTORE_STRENGTH, caller="album-fix"
    )
    repaired = _open_result(_download(http, result.urls[0]))
    if min(repaired.size) >= rules.RESTORE_UPSCALE_BELOW:
        return repaired
    repaired.save(path, "JPEG", quality=95)
    result = ai_image.edit_image(
        http, db, path, UPSCALE_PROMPT, function="super_resolution", upscale_factor=2, caller="album-fix"
    )
    return _open_result(_download(http, result.urls[0]))


def _open_result(data: bytes) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, Image.DecompressionBombError) as e:
        raise ai_client.AiError("百炼返回的结果不是图片") from e
    return img.convert("RGB")


class NoRoom(Exception):
    """家庭空间放不下结果：这次修复算没做成（不扣次数、退钱）。"""


def store_fixed(db: Session, fix: AlbumFix, source: AlbumPhoto, img: Image.Image) -> AlbumPhoto:
    """结果另存为一张新照片：画上「AI 生成」、写进隐式标识，拍摄时间和原照片一样（排在原照片旁边），场景标签照抄。"""
    data = label.webp(label.stamp(img), f"hys-album-fix-{fix.id}", quality=90)
    with Image.open(io.BytesIO(data)) as stamped:
        width, height = stamped.size
        thumb = thumbnail(stamped)
    album = db.get(Album, fix.album_id)
    if len(data) + len(thumb) > space_of(db, album).left:
        raise NoRoom("家庭空间满了，放不下修好的照片")
    resident = db.get(Resident, fix.resident_id)
    f = StoredFile(
        service=BUCKET.domain,
        key=client.new_key("image/webp"),
        filename=f"{rules.FIX_KINDS[fix.kind]}-{source.id}.webp",
        content_type="image/webp",
        size=len(data),
        uploader=f"resident:{fix.resident_id}",
        status=UPLOAD_DONE,
        done_at=utcnow(),
    )
    thumb_key = f.key.rsplit(".", 1)[0] + "_thumb.jpg"
    client.put_bytes(BUCKET, f.key, data, "image/webp")
    client.put_bytes(BUCKET, thumb_key, thumb, "image/jpeg")
    db.add(f)
    db.flush()
    photo = AlbumPhoto(
        album_id=fix.album_id,
        file_id=f.id,
        thumb_key=thumb_key,
        thumb_size=len(thumb),
        size=len(data),
        width=width,
        height=height,
        taken_at=source.taken_at,
        sort_at=source.sort_at,
        uploader_id=fix.resident_id,
        uploader_name=resident.name if resident else source.uploader_name,
        source_photo_id=source.id,
        fix_kind=fix.kind,
        tags_at=source.tags_at,
    )
    db.add(photo)
    db.flush()
    tags = db.scalars(select(AlbumPhotoTag.tag).where(AlbumPhotoTag.photo_id == source.id)).all()
    db.add_all(AlbumPhotoTag(photo_id=photo.id, tag=t) for t in tags)
    return photo


def _fix_failed(db: Session, fix: AlbumFix, why: str) -> None:
    """没做成：免费的不算次数（状态是 failed 就不计），付了钱的原路退回，发消息说一声。"""
    fix.status, fix.error, fix.done_at = "failed", why[:300], utcnow()
    finish_job(db, f"album:{fix.id}", fix.status == "done")
    db.commit()
    refunded = ""
    if fix.pay_no:
        order = payments.by_no(db, fix.pay_no)
        if order is not None and order.status in ("paid", "refunded"):
            payments.refund_to(db, order, order.amount_fen, "相册修复没做成，自动退款", "system:album")
            refunded = "，付的钱已原路退回"
    resident = db.get(Resident, fix.resident_id)
    if resident is not None:
        notify.send(
            db,
            biz="album",
            title=f"{rules.FIX_KINDS[fix.kind]}没做成",
            body=f"这次没做成，不算次数{refunded}。可以过一会儿再试。",
            link=f"/s/album/fix/{fix.id}",
            resident=resident,
        )
    db.commit()


def run_fix(db: Session, fix: AlbumFix) -> None:
    """做一次修复或上色。百炼、下载、存储出错，原照片没了、空间满了，都记为没做成（不扣次数、退钱）；别的错误照常抛出。"""
    fix.status = "running"
    db.commit()
    source = db.get(AlbumPhoto, fix.photo_id)
    if source is None or source.deleted_at is not None:
        _fix_failed(db, fix, "原照片已经删了")
        return
    if not DASHSCOPE_API_KEY:
        _fix_failed(db, fix, "没配百炼密钥（DASHSCOPE_API_KEY），做不了修复和上色")
        return
    try:
        original = client.read(BUCKET, db.get(StoredFile, source.file_id).key)
        with tempfile.TemporaryDirectory() as tmp, ai_client.new_http() as http:
            img = fixed_image(http, db, fix.kind, fix_input(original, Path(tmp) / "photo.jpg"))
        photo = store_fixed(db, fix, source, img)
    except (
        ai_client.AiError,
        httpx.HTTPError,
        BotoCoreError,
        ClientError,
        UnidentifiedImageError,
        NoRoom,
        label.FontMissing,
    ) as e:
        db.rollback()
        _fix_failed(db, fix, f"{type(e).__name__}: {e}")
        return
    fix.status, fix.result_photo_id, fix.done_at = "done", photo.id, utcnow()
    finish_job(db, f"album:{fix.id}", fix.status == "done")
    resident = db.get(Resident, fix.resident_id)
    if resident is not None:
        notify.send(
            db,
            biz="album",
            title=FIX_DONE_TITLE[fix.kind],
            body="结果另存了一张新照片，原照片没动。点开看看前后对比。",
            link=f"/s/album/fix/{fix.id}",
            resident=resident,
        )
    db.commit()
    kick()  # 开着人物识别的，新照片也认一下人脸


def refresh_fix(db: Session, fix: AlbumFix) -> AlbumFix:
    """居民看进度时：待支付的过了期限就关掉；排着队的叫一下后台线程（服务重启后接着做）。"""
    if fix.status == "unpaid" and fix.pay_no:
        order = payments.by_no(db, fix.pay_no)
        if order is not None:
            payments.expire(db, order)
    if fix.status in ("queued", "running"):
        kick_media()
    return fix


# ---- 智能搜索（A4-34） ----

SEARCH_PROMPT = """今天是 {today}（北京时间）。居民在自家的家庭相册里搜：「{query}」
把这句话拆成搜索条件，只输出一个 JSON 对象，不要别的话：
{{"years": [年份], "months": [月份], "festival": "春节、中秋、国庆、元旦之一，没说就是 null", "date_from": "YYYY-MM-DD 或 null", "date_to": "YYYY-MM-DD 或 null", "people": ["人"], "scenes": ["场景"]}}
- 今年、去年、前年按今天换成具体年份；过年、除夕、年夜饭都算春节；春天是 3～5 月，夏天 6～8 月，秋天 9～11 月，冬天 12、1、2 月。
- 说了具体从哪天到哪天才填 date_from、date_to；「小时候」「以前」这种说不准的时间不填。
- people 是照片里要有的人。家里起过名字的人物有：{names}。说的称呼能对上这些名字就用这个名字，对不上照原话填称呼（如「在外婆家」填「外婆」）；说「我」「我自己」填「我」。
- scenes 只能从这些里挑，居民明说了才填；节日已经写进 festival 的不要再填「节日」：{tags}
- 没提到的给空列表或 null。"""

SEASONS = {"春天": (3, 4, 5), "夏天": (6, 7, 8), "秋天": (9, 10, 11), "冬天": (12, 1, 2)}
CN_MONTHS = {
    "十二": 12,
    "十一": 11,
    "十": 10,
    "九": 9,
    "八": 8,
    "七": 7,
    "六": 6,
    "五": 5,
    "四": 4,
    "三": 3,
    "二": 2,
    "一": 1,
}
FESTIVAL_WORDS = {
    "春节": ("春节", "过年", "大年", "除夕", "年夜饭", "拜年"),
    "中秋": ("中秋", "月饼"),
    "国庆": ("国庆", "十一长假"),
    "元旦": ("元旦", "跨年"),
}
SCENE_WORDS = {
    "旅行": ("旅行", "旅游", "出去玩", "度假", "景点", "出游"),
    "聚餐": ("聚餐", "吃饭", "饭局", "年夜饭", "团圆饭", "下馆子"),
    "生日": ("生日", "蛋糕"),
    "宠物": ("宠物", "狗", "猫"),
    "风景": ("风景", "景色", "海边", "爬山"),
    "合影": ("合影", "合照", "全家福"),
    "孩子": ("孩子", "宝宝", "小孩"),
    "节日": (),
    "运动": ("运动", "跑步", "打球", "骑车", "游泳", "爬山"),
    "美食": ("美食", "好吃的"),
    "花草": ("花草", "赏花", "开花", "花开"),
    "自拍": ("自拍",),
}
KIN_WORDS = (
    "外婆", "外公", "姥姥", "姥爷", "奶奶", "爷爷", "爸爸", "妈妈", "老伴", "老公", "老婆",
    "儿子", "女儿", "孙子", "孙女", "外孙", "外孙女", "哥哥", "姐姐", "弟弟", "妹妹",
)  # fmt: skip
ME_WORDS = re.compile(r"我(?!家|们)")


@dataclass
class Conditions:
    """搜索条件：日子（北京日期，含两头，几段任一）、人（都要在）、场景（有一个就行）。"""

    ranges: list[tuple[date, date]]
    time_text: str
    people: list[str]
    scenes: list[str]

    @property
    def empty(self) -> bool:
        return not (self.ranges or self.people or self.scenes)


def festival_range(name: str, year: int) -> tuple[date, date] | None:
    """某年某个节日算哪几天；农历节日表里没这一年的返回 None。"""
    day, before, after = rules.FESTIVALS[name]
    if day == "农历":
        dates = rules.LUNAR_DATES.get(year)
        if dates is None:
            return None
        day = dates[0 if name == "春节" else 1]
    month, dom = (int(x) for x in day.split("-"))
    center = date(year, month, dom)
    return center - timedelta(days=before), center + timedelta(days=after)


def month_text(months: list[int]) -> str:
    """[6, 7, 8] → 6～8月；[12, 1, 2] → 12月、1月、2月。"""
    if len(months) > 1 and months == list(range(months[0], months[-1] + 1)):
        return f"{months[0]}～{months[-1]}月"
    return "、".join(f"{m}月" for m in months)


def month_range(year: int, month: int) -> tuple[date, date]:
    return date(year, month, 1), next_month(date(year, month, 1)) - timedelta(days=1)


def _ints(values: object, low: int, high: int) -> list[int]:
    if not isinstance(values, list):
        return []
    out = []
    for v in values:
        if isinstance(v, int | str) and str(v).strip().isdigit() and low <= int(v) <= high:
            out.append(int(v))
    return list(dict.fromkeys(out))


def _day(value: object) -> date | None:
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value.strip()[:10])
    except ValueError:
        return None


def conditions_of(data: dict, today: date) -> Conditions:
    """模型（或关键词）拆出来的条件 → 能查库的条件。认不得的值丢掉：年份不在 1900～今年、月份不在 1～12、不在规则里的节日和场景。"""
    years = _ints(data.get("years"), 1900, today.year)
    months = _ints(data.get("months"), 1, 12)
    festival = data.get("festival") if data.get("festival") in rules.FESTIVALS else None
    start, end = _day(data.get("date_from")), _day(data.get("date_to"))
    ranges: list[tuple[date, date]] = []
    text = ""
    if start or end:
        start, end = start or date(1900, 1, 1), end or today
        ranges = [(min(start, end), max(start, end))]
        first, last = ranges[0]
        text = f"{first.year}年{first.month}月{first.day}日～{last.year}年{last.month}月{last.day}日"
    elif festival:
        lunar = rules.FESTIVALS[festival][0] == "农历"
        if years:
            pick = years
        elif lunar:
            pick = [y for y in rules.LUNAR_DATES if y <= today.year]
        else:
            pick = list(range(today.year - 30, today.year + 1))
        for y in pick:
            r = festival_range(festival, y)
            ranges.append(r or (date(y, 1, 1), date(y, 12, 31)))
        if years:
            text = "、".join(f"{y}年" for y in years) + festival
            if len(ranges) == 1:
                first, last = ranges[0]
                text += f"（{first.month}月{first.day}日～{last.month}月{last.day}日）"
        else:
            text = f"每年{festival}"
    elif years:
        for y in years:
            ranges += [month_range(y, m) for m in months] if months else [(date(y, 1, 1), date(y, 12, 31))]
        text = "、".join(f"{y}年" for y in years) + month_text(months)
    elif months:
        for m in months:  # 没说哪年：按最近的那一次
            ranges.append(month_range(today.year if m <= today.month else today.year - 1, m))
        text = "、".join(f"{a.year}年{a.month}月" for a, _ in ranges)
    people = [str(p).strip() for p in data.get("people") or [] if isinstance(p, str) and str(p).strip()]
    scenes = [t for t in rules.SCENE_TAGS if t in (data.get("scenes") or [])]
    return Conditions(ranges, text, list(dict.fromkeys(people)), scenes)


def keyword_parse(query: str, today: date, names: list[str]) -> dict:
    """不用大模型、按关键词拆（没配模型或模型连不上时用）：年份、今年去年前年、月份季节、节日、场景词、人物名字、亲属称呼。"""
    years: list[int] = [int(y) for y in re.findall(r"((?:19|20)\d{2})\s*年?", query)]
    rest = query
    for word, delta in (("大前年", 3), ("前年", 2), ("去年", 1), ("今年", 0)):
        if word in rest:
            years.append(today.year - delta)
            rest = rest.replace(word, "")
    months = [int(m) for m in re.findall(r"(?<!\d)(\d{1,2})\s*月", query) if 1 <= int(m) <= 12]
    months += [n for w, n in CN_MONTHS.items() if re.search(rf"(?<![十]){w}月", query)]
    for word, ms in SEASONS.items():
        if word in query:
            months += ms
    festival = next((f for f, words in FESTIVAL_WORDS.items() if any(w in query for w in words)), None)
    scenes = [t for t, words in SCENE_WORDS.items() if any(w in query for w in words)]
    people: list[str] = []
    rest = query
    for name in sorted(names, key=len, reverse=True):
        if name and name in rest:
            people.append(name)
            rest = rest.replace(name, "")
    people += [w for w in KIN_WORDS if w in rest and not any(w in p for p in people)]
    if ME_WORDS.search(query):
        people.append("我")
    return {
        "years": sorted(set(years)),
        "months": list(dict.fromkeys(months)),
        "festival": festival,
        "people": people,
        "scenes": scenes,
    }


def parse_reply(text: str) -> dict:
    """模型回的话里取出 JSON 对象；取不出来当什么条件都没有。"""
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        return {}
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


def person_names(db: Session, album: Album) -> list[str]:
    return [
        n
        for n in db.scalars(select(AlbumPerson.name).where(AlbumPerson.album_id == album.id).order_by(AlbumPerson.id))
        if n
    ]


async def understand(query: str, today: date, names: list[str]) -> tuple[dict, str]:
    """一句话 → 条件。配了大模型用大模型（DeepSeek），没配或连不上按关键词拆。返回 (条件, "llm" / "keywords")。"""
    if DEEPSEEK_API_KEY:
        prompt = SEARCH_PROMPT.format(
            today=f"{today:%Y-%m-%d}",
            query=query,
            names="、".join(names) or "（还没有）",
            tags="、".join(rules.SCENE_TAGS),
        )
        try:
            async with httpx.AsyncClient(timeout=30) as http:
                reply = await complete(http, [{"role": "user", "content": prompt}], [])
        except httpx.HTTPError:
            return keyword_parse(query, today, names), "keywords"
        return parse_reply(reply.get("content") or ""), "llm"
    return keyword_parse(query, today, names), "keywords"


@dataclass
class SearchResult:
    photos: list[AlbumPhoto]
    total: int
    cond: Conditions
    people: list[dict]  # 认出来的人物 {id, name}
    notes: list[str]


def resolve_people(
    db: Session, me: Resident, album: Album, words: list[str]
) -> tuple[list[tuple[str, list[int]]], list[str]]:
    """说的人 → 人物：名字一样、或者说的话里带着名字（「外婆家」→「外婆」）；「我」是标了「这是我」的人物。"""
    persons = list(db.scalars(select(AlbumPerson).where(AlbumPerson.album_id == album.id)))
    found, missing = [], []
    for w in words:
        if w in ("我", "我自己", "自己"):
            ids = [p.id for p in persons if p.resident_id == me.id]
        else:
            ids = [p.id for p in persons if p.name and (p.name == w or p.name in w)]
            ids = ids or [p.id for p in persons if p.name and w in p.name]
        if ids:
            found.append((w, ids))
        else:
            missing.append(w)
    return found, missing


def search(
    db: Session, me: Resident, album: Album, cond: Conditions, *, within: list[int] | None = None
) -> SearchResult:
    """按条件找照片（不含回收站）：几类条件同时满足；场景有一个就行；说了几个人都要在照片里。"""
    notes: list[str] = []
    query = select(AlbumPhoto).where(AlbumPhoto.album_id == album.id, LIVE)
    if within is not None:
        query = query.where(AlbumPhoto.id.in_(within))
    if cond.ranges:
        query = query.where(
            or_(
                *(
                    and_(
                        AlbumPhoto.sort_at >= cn_day_start(a), AlbumPhoto.sort_at < cn_day_start(b + timedelta(days=1))
                    )
                    for a, b in cond.ranges
                )
            )
        )
    people_out: list[dict] = []
    applied = bool(cond.ranges or cond.scenes)
    if cond.people:
        if not face_on(album):
            notes.append(f"人物识别还没开，没按人找（要{rules.FACE_MANAGERS[album.household]}在相册「人物」里开启）")
        else:
            found, missing = resolve_people(db, me, album, cond.people)
            for word, ids in found:
                query = query.where(AlbumPhoto.id.in_(select(AlbumFace.photo_id).where(AlbumFace.person_id.in_(ids))))
                names = db.scalars(select(AlbumPerson.name).where(AlbumPerson.id.in_(ids))).all()
                people_out.append({"id": ids[0], "name": names[0] or word})
                applied = True
            for word in missing:
                if word in ("我", "我自己", "自己"):
                    notes.append("还没有标「这是我」的人物，没按「我」找：在人物里找到自己标一下就行")
                else:
                    notes.append(f"相册里还没有叫「{word}」的人物，没按TA找：在人物里给TA起个名字，下次就能搜到")
    if cond.scenes:
        query = query.where(AlbumPhoto.id.in_(select(AlbumPhotoTag.photo_id).where(AlbumPhotoTag.tag.in_(cond.scenes))))
    if not applied:
        return SearchResult([], 0, cond, people_out, notes)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    photos = list(
        db.scalars(query.order_by(AlbumPhoto.sort_at.desc(), AlbumPhoto.id.desc()).limit(rules.SEARCH_RESULTS_MAX))
    )
    return SearchResult(photos, total, cond, people_out, notes)


async def search_text(
    db: Session, me: Resident, album: Album, text: str, today: date | None = None, *, within: list[int] | None = None
) -> tuple[SearchResult, str]:
    text = text.strip()
    if not text:
        raise HTTPException(400, "说一句要找什么照片，比如「去年春节的照片」")
    if len(text) > rules.SEARCH_QUERY_MAX:
        raise HTTPException(400, f"一句话不超过 {rules.SEARCH_QUERY_MAX} 个字")
    today = today or cn_today()
    data, by = await understand(text, today, person_names(db, album))
    result = search(db, me, album, conditions_of(data, today), within=within)
    if result.cond.empty:
        result.notes.append(
            "没听出要找什么时候、谁、什么场景的照片，换个说法试试，比如「去年春节的照片」「小宝的生日」"
        )
    return result, by


def search_summary(result: SearchResult) -> str:
    """一句话说按什么找的（给居民看、给管家念）。"""
    parts = [result.cond.time_text] if result.cond.time_text else []
    parts += [p["name"] for p in result.people]
    parts += result.cond.scenes
    return " · ".join(parts)


# ---- 回忆视频（A5-31～A5-33） ----

TITLE_SECONDS = 4.0  # 开头标题显示多久
FADE_SECONDS = 0.8  # 两张之间交叠渐变
ZOOM = 1.1  # 推近拉远的幅度
VIDEO_FPS = 24
AUDIO_RATE = 44100


def video_years(db: Session, album: Album) -> list[tuple[int, int]]:
    """有照片的年份（北京时间）和张数，新的在前。"""
    counts: dict[int, int] = {}
    for at in db.scalars(select(AlbumPhoto.sort_at).where(AlbumPhoto.album_id == album.id, LIVE)):
        y = cn_date(at).year
        counts[y] = counts.get(y, 0) + 1
    return sorted(counts.items(), reverse=True)


def _year_photos(db: Session, album: Album, year: int):
    return select(AlbumPhoto).where(
        AlbumPhoto.album_id == album.id,
        LIVE,
        AlbumPhoto.sort_at >= cn_day_start(date(year, 1, 1)),
        AlbumPhoto.sort_at < cn_day_start(date(year + 1, 1, 1)),
    )


def pick_photos(db: Session, album: Album, year: int, limit: int = rules.VIDEO_PHOTOS_MAX) -> list[AlbumPhoto]:
    """从这一年挑照片：修复过的用修复后的那张；每个月轮着挑，同一个月里有人脸、有场景标签的优先；最后按时间排。"""
    photos = list(db.scalars(_year_photos(db, album, year).order_by(AlbumPhoto.sort_at, AlbumPhoto.id)))
    replaced = {p.source_photo_id for p in photos if p.source_photo_id}
    photos = [p for p in photos if p.id not in replaced]
    ids = [p.id for p in photos]
    faces_n = dict(
        db.execute(
            select(AlbumFace.photo_id, func.count(AlbumFace.id))
            .where(AlbumFace.photo_id.in_(ids))
            .group_by(AlbumFace.photo_id)
        ).all()
    )
    tagged = set(db.scalars(select(AlbumPhotoTag.photo_id).where(AlbumPhotoTag.photo_id.in_(ids))))
    months: dict[int, list[AlbumPhoto]] = {}
    for p in photos:
        months.setdefault(cn_date(p.sort_at).month, []).append(p)
    for group in months.values():
        group.sort(key=lambda p: (-(min(faces_n.get(p.id, 0), 3) + (p.id in tagged)), p.sort_at, p.id))
    chosen: list[AlbumPhoto] = []
    while len(chosen) < limit and any(months.values()):
        for m in sorted(months):
            if months[m] and len(chosen) < limit:
                chosen.append(months[m].pop(0))
    return sorted(chosen, key=lambda p: (p.sort_at, p.id))


def start_video(
    db: Session, me: Resident, album: Album, year: int, title: str, music: str, photo_ids: list[int]
) -> AlbumVideo:
    """做一段回忆视频：查标题、配乐、照片张数（都要是这一户、这一年、不在回收站的），排进队。一户同时只排一段。"""
    title = title.strip()
    if not 0 < len(title) <= rules.VIDEO_TITLE_MAX:
        raise HTTPException(400, f"标题要 1～{rules.VIDEO_TITLE_MAX} 个字")
    if music not in rules.MUSIC:
        raise HTTPException(400, f"配乐只能选{'、'.join(rules.MUSIC.values())}")
    ids = list(dict.fromkeys(photo_ids))
    if not rules.VIDEO_PHOTOS_MIN <= len(ids) <= rules.VIDEO_PHOTOS_MAX:
        raise HTTPException(400, f"一段视频用 {rules.VIDEO_PHOTOS_MIN}～{rules.VIDEO_PHOTOS_MAX} 张照片")
    ok = set(db.scalars(_year_photos(db, album, year).where(AlbumPhoto.id.in_(ids)).with_only_columns(AlbumPhoto.id)))
    if ok != set(ids):
        raise HTTPException(400, f"有照片不是 {year} 年的，或者已经删了，请重新选")
    busy = db.scalar(
        select(AlbumVideo.id).where(AlbumVideo.album_id == album.id, AlbumVideo.status.in_(("queued", "running")))
    )
    if busy:
        raise HTTPException(409, "家里已经有一段视频在做了，做好了再做下一段")
    video = AlbumVideo(
        album_id=album.id,
        resident_id=me.id,
        resident_name=me.name,
        title=title,
        year=year,
        music=music,
        photo_ids=ids,
        status="queued",
    )
    db.add(video)
    db.commit()
    kick_media()
    return video


def video_of(db: Session, album: Album, video_id: int) -> AlbumVideo:
    video = db.get(AlbumVideo, video_id)
    if video is None or video.album_id != album.id:
        raise HTTPException(404, "没有这段视频")
    return video


def videos_ahead(db: Session, video: AlbumVideo) -> int:
    """前面还有几段在排（全社区一个队，一段段做）。"""
    if video.status != "queued":
        return 0
    return (
        db.scalar(
            select(func.count(AlbumVideo.id)).where(
                AlbumVideo.status.in_(("queued", "running")), AlbumVideo.id < video.id
            )
        )
        or 0
    )


def delete_video(db: Session, me: Resident, video: AlbumVideo) -> None:
    """删视频：做的人或户主能删；文件一起删，分享链接跟着失效。"""
    if video.resident_id != me.id and not is_manager(me):
        raise HTTPException(403, f"只能删自己做的视频，别人做的要{rules.FACE_MANAGERS[group_of(me)]}来删")
    if video.status in ("queued", "running"):
        raise HTTPException(409, "视频还在做，做好了再删")
    for key in (video.file_key, video.cover_key):
        if key:
            client.delete(BUCKET, key)
    db.delete(video)
    db.commit()


def share_video(db: Session, video: AlbumVideo) -> AlbumVideo:
    """生成分享链接，7 天有效。过期了再分享换一个新的；没过期的接着用原来的。"""
    if video.status != "done":
        raise HTTPException(409, "视频还没做好，做好了才能分享")
    now = utcnow()
    if not video.share_token or not video.share_expires_at or video.share_expires_at <= now:
        video.share_token = secrets.token_urlsafe(16)
        video.share_expires_at = now + timedelta(days=rules.SHARE_DAYS)
        db.commit()
    return video


def unshare_video(db: Session, video: AlbumVideo) -> None:
    video.share_token = video.share_expires_at = None
    db.commit()


def shared_video(db: Session, token: str) -> tuple[AlbumVideo | None, bool]:
    """按分享码找视频：(视频, 是否过期)。取消了的、没有的返回 (None, False)。"""
    video = db.scalars(select(AlbumVideo).where(AlbumVideo.share_token == token)).first() if token else None
    if video is None or video.status != "done":
        return None, False
    return video, video.share_expires_at is None or video.share_expires_at <= utcnow()


# 配乐：五首都是程序合成的（D-120）：和弦铺底 + 分解和弦 + 低音，有的加一条五声音阶的旋律。
# 和弦写成 (根音相对主音的半音数, 是不是小三和弦)，一小节一个和弦，循环到够长。
TRACKS = {
    "warm": {"bpm": 76, "key": 60, "chords": [(0, False), (7, False), (9, True), (5, False)], "melody": True},
    "light": {"bpm": 104, "key": 62, "chords": [(0, False), (5, False), (7, False), (5, False)], "melody": True},
    "nostalgic": {"bpm": 66, "key": 57, "chords": [(0, True), (5, True), (10, False), (3, False)], "melody": False},
    "festive": {"bpm": 116, "key": 65, "chords": [(0, False), (5, False), (7, False), (0, False)], "melody": True},
    "calm": {"bpm": 60, "key": 55, "chords": [(0, False), (9, True), (5, False), (7, False)], "melody": False},
}
PENTATONIC = (0, 2, 4, 7, 9)


def _hz(midi: float) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


def _tone(freq: float, n: int, rate: int, harmonics: tuple[float, ...]) -> np.ndarray:
    t = np.arange(n) / rate
    wave = sum(a * np.sin(2 * np.pi * freq * (i + 1) * t) for i, a in enumerate(harmonics))
    return np.asarray(wave, dtype=np.float32)


def synth_music(key: str, seconds: float, rate: int = AUDIO_RATE) -> np.ndarray:
    """合成一首配乐：返回 (采样数, 2) 的 float32，-1～1。开头 1 秒淡入，结尾 2 秒淡出。"""
    track = TRACKS[key]
    total = int(seconds * rate)
    left = np.zeros(total, dtype=np.float32)
    right = np.zeros(total, dtype=np.float32)
    beat = 60 / track["bpm"]
    bar = beat * 4
    rng = np.random.default_rng(sum(map(ord, key)))

    def add(
        start: float, length: float, freq: float, gain: float, harmonics: tuple[float, ...], decay: float, pan: float
    ):
        a = int(start * rate)
        if a >= total:
            return
        n = min(int(length * rate), total - a)
        t = np.arange(n) / rate
        env = (
            np.minimum(t / 0.01, 1) * np.exp(-t * decay)
            if decay
            else np.minimum(t / 0.4, 1) * np.minimum((length - t) / 0.4, 1)
        )
        sound = _tone(freq, n, rate, harmonics) * env.astype(np.float32) * gain
        left[a : a + n] += sound * (1 - pan)
        right[a : a + n] += sound * (1 + pan)

    i = 0
    while i * bar < seconds:
        root, minor = track["chords"][i % len(track["chords"])]
        base = track["key"] + root
        triad = (0, 3 if minor else 4, 7)
        start = i * bar
        for k, step in enumerate(triad):  # 铺底：整小节的柔和长音
            add(start, bar + 0.3, _hz(base + step - 12), 0.05, (1.0, 0.25), 0, (k - 1) * 0.3)
        for b in (0, 2):  # 低音：一、三拍
            add(start + b * beat, beat * 1.8, _hz(base - 24), 0.16, (1.0, 0.4, 0.1), 2.2, 0)
        arp = [base + s for s in (*triad, 12, *(x + 12 for x in triad[1:]))]
        for k in range(8):  # 分解和弦：八分音符
            add(start + k * beat / 2, beat * 1.5, _hz(arp[k % len(arp)]), 0.07, (1.0, 0.3, 0.12), 4.5, 0.35 * (-1) ** k)
        if track["melody"] and i % 2 == 1:  # 旋律：隔一小节来一句，五声音阶里走
            note = rng.choice(PENTATONIC)
            for k in range(4):
                note = PENTATONIC[(PENTATONIC.index(note) + int(rng.integers(-1, 2))) % len(PENTATONIC)]
                add(start + k * beat, beat * 0.95, _hz(track["key"] + 12 + note), 0.08, (1.0, 0.5, 0.2, 0.1), 2.5, 0)
        i += 1
    mix = np.stack([left, right], axis=1)
    mix /= max(float(np.abs(mix).max()), 1e-6) / 0.8
    t = np.arange(total) / rate
    fade = np.minimum(np.minimum(t / 1.0, 1), np.minimum((seconds - t) / 2.0, 1)).clip(0, 1)
    return (mix * fade[:, None]).astype(np.float32)


def write_wav(samples: np.ndarray, path: Path, rate: int = AUDIO_RATE) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((samples * 32767).astype("<i2").tobytes())


@dataclass
class Slide:
    image: Image.Image  # 照片
    caption: str  # 下面的字幕


def _fill(photo: Image.Image, size: tuple[int, int]) -> Image.Image:
    """一张画布：照片铺满做模糊暗底，上面放完整的照片。"""
    w, h = size
    bg = ImageOps.fit(photo, (w // 4, h // 4), Image.Resampling.BILINEAR).filter(ImageFilter.GaussianBlur(6))
    bg = ImageEnhance.Brightness(bg.resize(size, Image.Resampling.BILINEAR)).enhance(0.55)
    fg = ImageOps.contain(photo, size, Image.Resampling.LANCZOS)
    bg.paste(fg, ((w - fg.width) // 2, (h - fg.height) // 2))
    return bg


def _text_layer(size: tuple[int, int], lines: list[tuple[str, int, int]], band: bool) -> Image.Image:
    """透明图层上写字：lines 是 (文字, 字号, 中心 y)；band=True 底部加一条渐变暗带衬字。"""
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    w, h = size
    if band:
        top = int(h * 0.72)
        for y in range(top, h):
            a = int(150 * (y - top) / (h - top))
            draw.line((0, y, w, y), fill=(0, 0, 0, a))
    else:
        draw.rectangle((0, 0, w, h), fill=(10, 14, 22, 120))
    for text, px, cy in lines:
        f = label.font(px, label.SANS_BOLD)
        draw.text(
            (w // 2, cy),
            text,
            font=f,
            fill=(255, 255, 255, 255),
            anchor="mm",
            stroke_width=max(1, px // 28),
            stroke_fill=(0, 0, 0, 90),
        )
    return layer


def render_video(
    slides: list[Slide],
    title: str,
    subtitle: str,
    music: str,
    out: Path,
    *,
    size: tuple[int, int] = (rules.VIDEO_WIDTH, rules.VIDEO_HEIGHT),
    fps: int = VIDEO_FPS,
    seconds: float = rules.VIDEO_SECONDS,
) -> bytes:
    """合成回忆视频（H.264 + AAC 的 MP4）：每张照片平均分时长，慢慢推近或拉远，和下一张交叠渐变，底下写字幕；
    开头几秒叠标题，首尾淡入淡出；配乐合成后一起编码。返回封面（标题那一帧）的 JPEG。"""
    w, h = size
    big = (round(w * ZOOM), round(h * ZOOM))
    canvases = [_fill(s.image, big) for s in slides]
    captions = [_text_layer(size, [(s.caption, max(14, h // 18), int(h * 0.9))], band=True) for s in slides]
    title_layer = _text_layer(
        size, [(title, max(18, h // 9), int(h * 0.44)), (subtitle, max(12, h // 24), int(h * 0.58))], band=False
    )
    per = seconds / len(slides)
    fade = min(FADE_SECONDS, per / 3)
    frames = round(seconds * fps)
    cover = b""

    def frame_of(i: int, local: float) -> Image.Image:
        # 从前一张开始渐变（local 是负的）就开始动，到这一张结束：双数张推近，单数张拉远
        p = min(max((local + fade) / (per + fade), 0.0), 1.0)
        z = 1 + (ZOOM - 1) * (p if i % 2 == 0 else 1 - p)
        cw, ch = big[0] / z, big[1] / z
        x, y = (big[0] - cw) / 2, (big[1] - ch) / 2
        img = canvases[i].resize(size, Image.Resampling.BILINEAR, box=(x, y, x + cw, y + ch))
        img.paste(captions[i], (0, 0), captions[i])
        return img

    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "music.wav"
        write_wav(synth_music(music, seconds), wav)
        log = (Path(tmp) / "ffmpeg.log").open("w+b")
        proc = subprocess.Popen(
            [
                label.ffmpeg(), "-hide_banner", "-loglevel", "error", "-y",
                "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "pipe:0",
                "-i", str(wav), "-map", "0:v", "-map", "1:a",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "128k", "-t", f"{seconds}", "-movflags", "+faststart", str(out),
            ],
            stdin=subprocess.PIPE,
            stderr=log,
        )  # fmt: skip
        assert proc.stdin is not None
        try:
            for n in range(frames):
                t = n / fps
                i = min(int(t / per), len(slides) - 1)
                local = t - i * per
                img = frame_of(i, local)
                if i + 1 < len(slides) and local > per - fade:
                    img = Image.blend(img, frame_of(i + 1, local - per), (local - (per - fade)) / fade)
                if t < TITLE_SECONDS:
                    k = min(t / 0.6, 1, (TITLE_SECONDS - t) / 0.6)
                    img.paste(title_layer, (0, 0), title_layer.getchannel("A").point(lambda v, k=k: int(v * k)))
                edge = min(t / 0.6, (seconds - t) / 1.2, 1)
                if edge < 1:
                    img = Image.blend(Image.new("RGB", size), img, max(edge, 0))
                if not cover and t >= min(1.5, seconds / 2):
                    buf = io.BytesIO()
                    img.save(buf, "JPEG", quality=85)
                    cover = buf.getvalue()
                proc.stdin.write(img.tobytes())
        except BrokenPipeError:
            pass
        finally:
            proc.stdin.close()
            proc.wait()
            log.seek(0)
            err = log.read().decode(errors="replace")
            log.close()
    if proc.returncode:
        raise label.VideoError(f"ffmpeg 出错：{err[-500:]}")
    return cover


def video_duration(path: Path) -> float:
    """视频时长（秒），读 ffmpeg 打出来的 Duration。"""
    done = subprocess.run([label.ffmpeg(), "-hide_banner", "-i", str(path)], capture_output=True, check=False)
    match = re.search(r"Duration: (\d+):(\d+):([\d.]+)", done.stderr.decode(errors="replace"))
    if not match:
        raise label.VideoError("读不出视频时长")
    hh, mm, ss = match.groups()
    return int(hh) * 3600 + int(mm) * 60 + float(ss)


def caption_of(db: Session, photo: AlbumPhoto) -> str:
    """字幕：拍摄的年月，有场景标签的带上第一个。"""
    tags = set(db.scalars(select(AlbumPhotoTag.tag).where(AlbumPhotoTag.photo_id == photo.id)))
    first = next((t for t in rules.SCENE_TAGS if t in tags), "")
    day = cn_date(photo.sort_at)
    when = f"{day.year}年{day.month}月"
    return f"{when} · {first}" if first else when


def run_video(db: Session, video: AlbumVideo, *, size=None, fps: int = VIDEO_FPS) -> None:
    """做一段视频：读照片 → 合成 → 存进相册的桶 → 发站内信。照片在排队时被删了的跳过，剩下不够就算没做成。"""
    video.status = "running"
    db.commit()
    photos = [p for p in (db.get(AlbumPhoto, i) for i in video.photo_ids) if p is not None and p.deleted_at is None]
    resident = db.get(Resident, video.resident_id)
    try:
        if len(photos) < rules.VIDEO_PHOTOS_MIN:
            raise label.VideoError(f"能用的照片不到 {rules.VIDEO_PHOTOS_MIN} 张（排队时有照片被删了）")
        side = round(max(size or (rules.VIDEO_WIDTH, rules.VIDEO_HEIGHT)) * ZOOM) + 64  # 画布比画面大 ZOOM 倍
        slides = [Slide(_read_upright(p, db, side), caption_of(db, p)) for p in photos]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "video.mp4"
            cover = render_video(
                slides,
                video.title,
                f"{video.year} 年 · {len(slides)} 个瞬间",
                video.music,
                out,
                size=size or (rules.VIDEO_WIDTH, rules.VIDEO_HEIGHT),
                fps=fps,
            )
            key = client.new_key("video/mp4")
            client.put_file(BUCKET, key, out, "video/mp4")
            video.file_key, video.size, video.seconds = key, out.stat().st_size, round(video_duration(out), 2)
        video.cover_key = key.rsplit(".", 1)[0] + "_cover.jpg"
        client.put_bytes(BUCKET, video.cover_key, cover, "image/jpeg")
    except (label.VideoError, label.FontMissing, BotoCoreError, ClientError, UnidentifiedImageError, OSError) as e:
        db.rollback()
        video.status, video.error, video.done_at = "failed", f"{type(e).__name__}: {e}"[:300], utcnow()
        if resident is not None:
            notify.send(db, biz="album", title="回忆视频没做成", body=f"「{video.title}」没做成，可以重新做一次。",
                        link=f"/s/album/videos/{video.id}", resident=resident)  # fmt: skip
        db.commit()
        return
    video.status, video.done_at = "done", utcnow()
    if resident is not None:
        notify.send(
            db,
            biz="album",
            title="回忆视频做好了",
            body=f"「{video.title}」做好了，{len(photos)} 张照片、1 分钟，点开就能看，也能分享给家人。",
            link=f"/s/album/videos/{video.id}",
            resident=resident,
        )
    db.commit()


# ---- 打包导出（A5-35） ----


def latest_export(db: Session, album: Album) -> AlbumExport | None:
    return db.scalars(
        select(AlbumExport).where(AlbumExport.album_id == album.id).order_by(AlbumExport.id.desc()).limit(1)
    ).first()


def start_export(db: Session, me: Resident, album: Album) -> AlbumExport:
    """打包全部照片：一户同时只打一个包。"""
    last = latest_export(db, album)
    if last is not None and last.status in ("queued", "running"):
        raise HTTPException(409, "正在打包，打好了会发消息告诉您")
    if not db.scalar(select(func.count(AlbumPhoto.id)).where(AlbumPhoto.album_id == album.id, LIVE)):
        raise HTTPException(400, "相册里还没有照片")
    exp = AlbumExport(album_id=album.id, resident_id=me.id, status="queued")
    db.add(exp)
    db.commit()
    kick_media()
    return exp


def export_name(photo: AlbumPhoto, f: StoredFile, used: set[str]) -> str:
    """包里的文件名：拍摄时间（没有的用上传时间，北京时间），修复过的带上做了什么。"""
    at = photo.sort_at.replace(tzinfo=UTC).astimezone(CN).strftime("%Y-%m-%d_%H%M%S")
    ext = f.filename.rsplit(".", 1)[-1].lower() if "." in f.filename else "jpg"
    stem = at + (f"_{rules.FIX_KINDS[photo.fix_kind]}" if photo.fix_kind else "")
    name, n = f"{stem}.{ext}", 1
    while name in used:
        n += 1
        name = f"{stem}_{n}.{ext}"
    used.add(name)
    return name


def run_export(db: Session, exp: AlbumExport) -> None:
    exp.status = "running"
    db.commit()
    resident = db.get(Resident, exp.resident_id)
    photos = list(
        db.scalars(
            select(AlbumPhoto)
            .where(AlbumPhoto.album_id == exp.album_id, LIVE)
            .order_by(AlbumPhoto.sort_at, AlbumPhoto.id)
        )
    )
    try:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "album.zip"
            used: set[str] = set()
            with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
                for p in photos:
                    f = db.get(StoredFile, p.file_id)
                    z.writestr(export_name(p, f, used), client.read(BUCKET, f.key))
            exp.file_key = f"exports/{exp.album_id}/{secrets.token_hex(8)}.zip"
            client.put_file(BUCKET, exp.file_key, path, "application/zip")
            exp.size = path.stat().st_size
    except (BotoCoreError, ClientError, OSError) as e:
        db.rollback()
        exp.status, exp.error, exp.done_at = "failed", f"{type(e).__name__}: {e}"[:300], utcnow()
        if resident is not None:
            notify.send(db, biz="album", title="照片没打包成", body="这次没打包成，可以回相册再点一次。",
                        link="/s/album/export", resident=resident)  # fmt: skip
        db.commit()
        return
    now = utcnow()
    exp.status, exp.photos, exp.done_at = "done", len(photos), now
    exp.expires_at = now + timedelta(days=rules.EXPORT_KEEP_DAYS)
    if resident is not None:
        notify.send(
            db,
            biz="album",
            title="照片打包好了",
            body=f"{len(photos)} 张照片打成了一个压缩包，{rules.EXPORT_KEEP_DAYS} 天内可以下载。",
            link="/s/album/export",
            resident=resident,
        )
    db.commit()


# ---- 后台排队：修复、打包、视频一件件做（A5-32） ----


def _next_media(db: Session) -> AlbumFix | AlbumExport | AlbumVideo | None:
    """下一件：修复（快，居民在页面上等）优先，然后打包，最后视频；各自先来先做。"""
    for model in (AlbumFix, AlbumExport, AlbumVideo):
        item = db.scalars(select(model).where(model.status == "queued").order_by(model.id).limit(1)).first()
        if item is not None:
            return item
    return None


def run_media_one(db: Session, item: AlbumFix | AlbumExport | AlbumVideo) -> None:
    if isinstance(item, AlbumFix):
        run_fix(db, item)
    elif isinstance(item, AlbumExport):
        run_export(db, item)
    else:
        run_video(db, item)


def media_pending() -> int:
    """把排队的一件件做完，返回做了几件。开始前把「处理中」的记为没做成：只有这一个线程在做，
    这时还在处理中的，是上次做到一半服务重启留下的（修复的退次数、退钱）。"""
    with SessionLocal() as db:
        for fix in db.scalars(select(AlbumFix).where(AlbumFix.status == "running")):
            _fix_failed(db, fix, "处理中途服务重启，没做完")
        for model in (AlbumExport, AlbumVideo):
            for item in db.scalars(select(model).where(model.status == "running")):
                item.status, item.error, item.done_at = "failed", "处理中途服务重启，没做完", utcnow()
        db.commit()
    count = 0
    while True:
        with SessionLocal() as db:
            item = _next_media(db)
            if item is None:
                return count
            run_media_one(db, item)
            count += 1


_media_lock = threading.Lock()
_media_wake = threading.Event()
_media_worker: threading.Thread | None = None


def _run_media() -> None:
    global _media_worker
    try:
        while True:
            _media_wake.clear()
            media_pending()
            with _media_lock:
                if not _media_wake.is_set():
                    return
    finally:
        with _media_lock:
            _media_worker = None


def kick_media() -> None:
    """有新的修复、视频、打包：叫后台线程起来做。已经在做就只做个记号，做完这轮再查一次。"""
    global _media_worker
    with _media_lock:
        _media_wake.set()
        if _media_worker is None:
            _media_worker = threading.Thread(target=_run_media, name="album-media", daemon=True)
            _media_worker.start()


# ---- 聚类评测（A3-31 验收：200 张照片聚类正确） ----


def eval_faces(root: Path, people: int, per: int) -> str:
    """root 下一个人一个文件夹（如 LFW）：取照片最多的 people 个人、每人 per 张，按线上同样的办法逐张聚类，
    看每个人的照片是不是都归进同一个人物、每个人物里是不是只有一个人。每张照片只看正中那张脸（标注只管那张）。"""
    dirs = sorted((d for d in root.iterdir() if d.is_dir()), key=lambda d: (-len(list(d.glob("*.jpg"))), d.name))
    groups: dict[int, np.ndarray] = {}
    truth: list[tuple[str, int | None]] = []
    for d in dirs[:people]:
        for path in sorted(d.glob("*.jpg"))[:per]:
            with Image.open(path) as image:
                upright = ImageOps.exif_transpose(image).convert("RGB")
            found = faces.faces_in(upright, min_score=rules.FACE_MIN_SCORE, min_px=rules.FACE_MIN_PX)
            main = None
            for face in found:
                person_id, _ = nearest(face.embedding, groups)
                if person_id is None:
                    person_id = len(groups) + 1
                vecs = groups.get(person_id)
                groups[person_id] = face.embedding[None] if vecs is None else np.vstack([vecs, face.embedding])
                x, y, w, h = face.box
                if x < 0.5 < x + w and y < 0.5 < y + h:
                    main = person_id
            truth.append((d.name, main))
    names = list(dict.fromkeys(n for n, _ in truth))
    lines = [
        "# 相册人物聚类评测报告",
        "",
        f"- 照片：`{root.name}` 里照片最多的 {people} 个人，每人 {per} 张，共 {len(truth)} 张（每张只看正中那张脸）",
        f"- 模型：insightface buffalo_s（det_500m + w600k_mbf），CPU；规则：人脸置信度 ≥ {rules.FACE_MIN_SCORE}，"
        f"最小 {rules.FACE_MIN_PX} 像素，最像的 {rules.FACE_TOP} 张平均相似度 ≥ {rules.FACE_SAME} 算同一个人",
        "",
        "| 真实的人 | 照片 | 没找到脸 | 归进的人物（张数） | 主人物占比 | 主人物里混进别人 |",
        "|---|---|---|---|---|---|",
    ]
    right = 0
    for name in names:
        mine = [p for n, p in truth if n == name]
        got = [p for p in mine if p is not None]
        counts: dict[int, int] = {}
        for p in got:
            counts[p] = counts.get(p, 0) + 1
        top, top_n = max(counts.items(), key=lambda kv: kv[1]) if counts else (None, 0)
        mixed = sum(1 for n, p in truth if p == top and n != name) if top else 0
        right += top_n if mixed == 0 else 0
        spread = "、".join(f"#{k}（{v}）" for k, v in sorted(counts.items(), key=lambda kv: -kv[1]))
        lines.append(f"| {name} | {len(mine)} | {len(mine) - len(got)} | {spread} | {top_n}/{len(mine)} | {mixed} |")
    lines += ["", f"- 归对：{right} / {len(truth)} 张（归进这个人的主人物、且主人物里没有别人）"]
    return "\n".join(lines) + "\n"


# ---- 样例与评测（命令行） ----

PROTOTYPE_PHOTOS = REPO_DIR / "docs" / "prototype" / "album" / "img"  # 原型里的演示照片（Unsplash，见 CREDITS.md）
FIX_SAMPLES = AGENTS_DIR / "album" / "fix-samples"
SEARCH_EVAL = AGENTS_DIR / "evals" / "album" / "search.toml"
# 做老照片样例用的 10 张原型照片
FIX_SAMPLE_SOURCES = ("cny3", "cny6", "cny8", "dinner", "sea", "bike", "autumn", "dog2", "bday", "old-color")


def age_photo(img: Image.Image, seed: int, damage: bool) -> Image.Image:
    """把一张照片做旧成老照片样例：转黑白、褪色、发黄、颗粒；damage=True 再加划痕、折痕、霉点（修复样例），
    False 只是干净的黑白照（上色样例）。固定随机种子，重跑出来一样。"""
    rng = np.random.default_rng(seed)
    gray = ImageOps.grayscale(img)
    arr = np.asarray(gray, dtype=np.float32)
    arr = 40 + arr * 0.72  # 褪色：黑的不够黑、白的不够白
    arr += rng.normal(0, 7 if damage else 3, arr.shape)  # 颗粒
    h, w = arr.shape
    if damage:
        for _ in range(int(rng.integers(8, 15))):  # 划痕：细长的亮线
            x0, y0 = rng.integers(0, w), rng.integers(0, h)
            length, angle = rng.integers(h // 4, h), rng.normal(np.pi / 2, 0.15)
            for t in range(int(length)):
                x, y = int(x0 + t * np.cos(angle)), int(y0 + t * np.sin(angle))
                if 0 <= x < w and 0 <= y < h:
                    arr[y, x] = min(255, arr[y, x] + 90)
        fold = int(rng.integers(w // 3, 2 * w // 3))  # 折痕：一条竖着的白印
        arr[:, fold : fold + 3] = np.minimum(255, arr[:, fold : fold + 3] + 70)
        for _ in range(int(rng.integers(5, 10))):  # 霉点、污渍
            cx, cy, r = rng.integers(0, w), rng.integers(0, h), rng.integers(3, 14)
            yy, xx = np.ogrid[:h, :w]
            arr[(xx - cx) ** 2 + (yy - cy) ** 2 <= r * r] *= 0.55
    out = Image.fromarray(arr.clip(0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.9 if damage else 0.4))
    if not damage:
        return out.convert("RGB")
    sepia = Image.merge("RGB", [out.point(lambda v: min(255, int(v * 1.07))), out, out.point(lambda v: int(v * 0.82))])
    return sepia


def make_fix_samples(out: Path = FIX_SAMPLES) -> None:
    """生成修复、上色各 10 张样例，放进 agents/album/fix-samples/（进仓库，fix-samples 命令用）。"""
    for kind, damage in (("restore", True), ("colorize", False)):
        (out / kind).mkdir(parents=True, exist_ok=True)
        for i, name in enumerate(FIX_SAMPLE_SOURCES):
            with Image.open(PROTOTYPE_PHOTOS / f"{name}.jpg") as img:
                aged = age_photo(img.convert("RGB"), i, damage)
            aged.save(out / kind / f"{name}.jpg", "JPEG", quality=88)
            print(f"{kind}/{name}.jpg")


def compare_image(before: Image.Image, after: Image.Image, title: str) -> Image.Image:
    """前后对比图：左原图、右结果，同样高，上面写字。"""
    h = 720
    a = ImageOps.contain(before, (h * 2, h))
    b = ImageOps.contain(after, (h * 2, h))
    a = a.resize((round(a.width * h / a.height), h))
    b = b.resize((round(b.width * h / b.height), h))
    top, gap = 64, 16
    out = Image.new("RGB", (a.width + b.width + gap * 3, h + top + gap), (245, 246, 250))
    out.paste(a, (gap, top))
    out.paste(b, (gap * 2 + a.width, top))
    draw = ImageDraw.Draw(out)
    f = label.font(28, label.SANS_BOLD)
    draw.text((gap, 18), f"原图 · {title}", font=f, fill=(40, 44, 52))
    draw.text((gap * 2 + a.width, 18), "结果（AI 生成）", font=f, fill=(40, 44, 52))
    return out


def fix_samples(out: Path, samples: Path = FIX_SAMPLES) -> None:
    """10 张修复样例、10 张上色样例真跑百炼，出前后对比图和一页 index.html（要 DASHSCOPE_API_KEY）。
    已经出过的跳过（中途断了重跑不重复花钱）。"""
    from ..schema import ensure_up_to_date

    ensure_up_to_date()
    out.mkdir(parents=True, exist_ok=True)
    cost = 0.0
    rows = []
    with SessionLocal() as db, ai_client.new_http() as http, tempfile.TemporaryDirectory() as tmp:
        for kind in rules.FIX_KINDS:
            for src in sorted((samples / kind).glob("*.jpg")):
                target = out / f"{kind}-{src.stem}.jpg"
                rows.append((kind, target.name))
                if target.exists():
                    print(f"{target.name} 已有，跳过")
                    continue
                before = Image.open(src).convert("RGB")
                spent = db.scalar(select(func.coalesce(func.sum(AiCall.cost_yuan), 0)))
                after = fixed_image(http, db, kind, fix_input(src.read_bytes(), Path(tmp) / "in.jpg"))
                db.commit()
                cost += float(db.scalar(select(func.coalesce(func.sum(AiCall.cost_yuan), 0))) - spent)
                compare_image(before, label.stamp(after), rules.FIX_KINDS[kind]).save(target, "JPEG", quality=88)
                print(f"{rules.FIX_KINDS[kind]} {src.name} → {target}")
    cards = "".join(
        f'<figure><img src="{n}"><figcaption>{rules.FIX_KINDS[k]} · {n}</figcaption></figure>' for k, n in rows
    )
    (out / "index.html").write_text(
        "<!doctype html><meta charset=utf-8><title>相册修复、上色样例</title>"
        "<style>body{font:15px sans-serif;margin:24px;background:#f3f5f9}img{max-width:100%;border-radius:8px}"
        "figure{margin:0 0 28px}</style>" + cards,
        encoding="utf-8",
    )
    print(f"本次花费约 {cost:.2f} 元，对比图在 {out}（index.html 一页看完）")


def load_search_eval(path: Path = SEARCH_EVAL) -> dict:
    """搜索评测集（A4-34）：今天是哪天、家里起过名字的人物、每张演示照片（日子、人、场景），10 条句子和应拆出的条件、应找到的照片。"""
    return tomllib.loads(path.read_text(encoding="utf-8"))


def same_conditions(got: Conditions, want: Conditions) -> bool:
    return (
        sorted(got.ranges) == sorted(want.ranges)
        and set(got.people) == set(want.people)
        and set(got.scenes) == set(want.scenes)
    )


def eval_search(path: Path = SEARCH_EVAL) -> str:
    """让真模型（DeepSeek）拆评测集里的 10 句话，和标准条件比，出报告。要 DEEPSEEK_API_KEY。"""
    import asyncio

    if not DEEPSEEK_API_KEY:
        raise SystemExit("要设 DEEPSEEK_API_KEY 才能跑真模型评测")
    data = load_search_eval(path)
    today = date.fromisoformat(data["today"])
    names = data["names"]
    lines = [
        "# 相册智能搜索评测报告（A4-34）",
        "",
        f"- 评测集：`agents/evals/album/search.toml`，{len(data['case'])} 句；今天按 {today} 算；家里人物 {'、'.join(names)}",
        "- 判分：模型拆出的条件换算成日子、人、场景以后，和标准答案完全一样算对",
        "",
        "| 句子 | 标准 | 模型拆出的 | 对不对 |",
        "|---|---|---|---|",
    ]
    right = 0
    for case in data["case"]:
        raw, _ = asyncio.run(understand(case["q"], today, names))
        got, want = conditions_of(raw, today), conditions_of(case["expect"], today)
        ok = same_conditions(got, want)
        right += ok
        show = lambda c: " · ".join([c.time_text, *c.people, *c.scenes]) or "（无）"  # noqa: E731
        lines.append(f"| {case['q']} | {show(want)} | {show(got)} | {'对' if ok else '错'} |")
    lines += ["", f"- 对了 {right} / {len(data['case'])} 句"]
    return "\n".join(lines) + "\n"


def sample_video(out: Path, music: str = "warm") -> float:
    """用原型里的演示照片（不连库、不连存储）合成一段 1 分钟回忆视频，看效果用。返回时长（秒）。"""
    names = ["cny1", "cny2", "cny3", "cny5", "cny6", "dinner", "bday", "sea", "sunset", "bike",
             "splash", "autumn", "dog1", "grass", "wall", "cny9"]  # fmt: skip
    slides = []
    for i, name in enumerate(names):
        with Image.open(PROTOTYPE_PHOTOS / f"{name}.jpg") as img:
            slides.append(Slide(img.convert("RGB"), f"2025年{i * 12 // len(names) + 1}月"))
    render_video(slides, "2025 我们家的一年", f"2025 年 · {len(slides)} 个瞬间", music, out)
    return video_duration(out)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(prog="python -m app.services.album", description="AI 相册：样例、评测")
    sub = parser.add_subparsers(dest="command", required=True)
    ev = sub.add_parser("eval-faces", help="一个人一个文件夹的照片，评测聚类")
    ev.add_argument("root", type=Path)
    ev.add_argument("--people", type=int, default=10)
    ev.add_argument("--per", type=int, default=20)
    ev.add_argument("--out", type=Path)
    fs = sub.add_parser("fix-samples", help="10 张修复、10 张上色样例真跑百炼，出前后对比图")
    fs.add_argument("--out", type=Path, default=BASE_DIR / "data" / "ai" / "album-fix-samples")
    sub.add_parser("make-fix-samples", help="从原型照片重新生成 agents/album/fix-samples/ 里的老照片样例")
    es = sub.add_parser("eval-search", help="10 条搜索句子让真模型拆条件、判分")
    es.add_argument("--out", type=Path)
    sv = sub.add_parser("sample-video", help="用原型演示照片合成一段 1 分钟回忆视频")
    sv.add_argument("out", type=Path)
    sv.add_argument("--music", choices=list(rules.MUSIC), default="warm")
    args = parser.parse_args()
    if args.command == "fix-samples":
        fix_samples(args.out)
    elif args.command == "make-fix-samples":
        make_fix_samples()
    elif args.command == "sample-video":
        print(f"{args.out}：{sample_video(args.out, args.music):.1f} 秒")
    else:
        text = eval_faces(args.root, args.people, args.per) if args.command == "eval-faces" else eval_search()
        if args.out:
            args.out.write_text(text, encoding="utf-8", newline="\n")
        print(text)
