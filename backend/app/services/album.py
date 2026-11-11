"""AI 相册（A，D-101）：找到居民的相册、家庭空间、登记照片（读 EXIF 拍摄时间、生成缩略图）；
人物识别（A3-31、A3-32、A3-35，户主开启后本机 insightface 识别人脸、聚成人物）和场景标签（A3-33，千问看图）。

识别和打标签在后台线程里一张张做：照片登记后、户主开启人物识别后叫醒它（`kick`），服务重启时接着做（`resume_unfinished`）。
"""

import io
import tempfile
import threading
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import numpy as np
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from ..ai import client as ai_client
from ..ai import faces, vision
from ..config import DASHSCOPE_API_KEY
from ..db import SessionLocal
from ..models.album import Album, AlbumFace, AlbumPerson, AlbumPhoto, AlbumPhotoTag
from ..models.houses import Resident
from ..models.storage import StoredFile
from ..rules import album as rules
from ..rules.album import PHOTO_TYPES, QUOTA_BYTES, QUOTA_WARN_PERCENT, THUMB_SHORT_SIDE
from ..services.household import group_of
from ..services.storage import reject
from ..storage import client
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow

BUCKET = BUCKETS["album"]
EARLIEST = datetime(1900, 1, 1, tzinfo=UTC).replace(tzinfo=None)  # 比这还早的拍摄时间是相机没设时间
# EXIF 里的拍摄时间：DateTimeOriginal、DateTimeDigitized（在 Exif 子目录 0x8769 里），时区 OffsetTimeOriginal
EXIF_IFD, TAKEN_TAGS, OFFSET_TAG = 0x8769, (36867, 36868), 36881
ORIENTATION_TAG = 0x0112


def uploader_of(resident: Resident) -> str:
    return f"resident:{resident.id}"


def album_of(db: Session, resident: Resident) -> Album:
    """居民所在住户组的相册，组里第一次有人打开时建。"""
    household = group_of(resident)
    album = db.scalar(select(Album).where(Album.house_id == resident.house_id, Album.household == household))
    if album is None:
        album = Album(house_id=resident.house_id, household=household)
        db.add(album)
        db.commit()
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
    return db.scalars(select(AlbumPhoto).where(or_(*todo)).order_by(AlbumPhoto.id).limit(1)).first()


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
    """服务启动时调：上次没做完的接着做。"""
    kick()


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
    for face in db.scalars(select(AlbumFace).where(AlbumFace.person_id.in_(person_ids))):
        old = best.get(face.person_id)  # type: ignore[arg-type]
        if old is None or face.w * face.h * face.score > old.w * old.h * old.score:
            best[face.person_id] = face  # type: ignore[index]
    return best


def people_of(db: Session, album: Album) -> list[tuple[AlbumPerson, int]]:
    """人物和照片数，照片多的在前。"""
    counts = db.execute(
        select(AlbumFace.person_id, func.count(func.distinct(AlbumFace.photo_id)))
        .where(AlbumFace.album_id == album.id, AlbumFace.person_id.is_not(None))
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
        .where(AlbumPhoto.album_id == album.id)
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


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(prog="python -m app.services.album", description="AI 相册：人物聚类评测")
    sub = parser.add_subparsers(dest="command", required=True)
    ev = sub.add_parser("eval-faces", help="一个人一个文件夹的照片，评测聚类")
    ev.add_argument("root", type=Path)
    ev.add_argument("--people", type=int, default=10)
    ev.add_argument("--per", type=int, default=20)
    ev.add_argument("--out", type=Path)
    args = parser.parse_args()
    text = eval_faces(args.root, args.people, args.per)
    if args.out:
        args.out.write_text(text, encoding="utf-8", newline="\n")
    print(text)
