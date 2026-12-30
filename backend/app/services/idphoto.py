"""证件照（A，D-132）：自拍 → 证件照（按规格裁剪、换底色、冲印版）/ 职业形象照。规则见 docs/rules/idphoto.md。

- 自拍：居民用居民端统一的拍照组件传（POST /api/resident/uploads），建作品时中台读原图、转正，存进 hys-idphoto。
- 换底色：用万相图像编辑换背景，按规格缩放后补平接近目标色的区域。两侧上缘底色不符时重试一次，仍不符则记为失败。
- 裁剪：本机装了人脸模型（app/ai/faces.py）就按脸的位置裁，脸占画面高度约 45%、头顶留白；没装或检测不到就按画面中间偏上裁。
- 职业形象照：同样用图像编辑，换服装和浅灰背景。人像风格重绘（style_repaint）的预置风格都是卡通、国风，没有职业照，所以不用它。
- 生成用 FastAPI 的后台任务：接口建一条「排队中」就返回，居民端轮询作品；服务重启时没画完的，下次看列表时记为失败（不扣次数）。
- 生成的图都画「AI 生成」标识、写隐式标识（app/ai/label.py，docs/rules/ai_label.md），存 JPEG（300 dpi，冲印机都认）。
"""

import io
import tempfile
from datetime import timedelta
from pathlib import Path

import httpx
import numpy as np
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException
from PIL import Image, ImageDraw, ImageOps, UnidentifiedImageError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..ai import client, faces, image, label
from ..config import DASHSCOPE_API_KEY
from ..db import SessionLocal
from ..models.houses import Resident
from ..models.idphoto import IdPhotoWork
from ..models.storage import UPLOAD_DONE, StoredFile
from ..rules import idphoto as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_day_start, cn_today, utcnow
from .resident_points import finish_job, reserve_in_db
from .storage import finish_upload

SERVICE = "idphoto"
UPLOAD_SERVICE = "tickets"  # 居民端统一的拍照组件传进报修照片桶
BUCKET = BUCKETS[SERVICE]
LINK_SECONDS = 6 * 3600
SOURCE_SIDE = 2048  # 自拍存的长边
MODEL_MIN_SIDE = 768  # 给图像编辑的图短边至少这么大（万相要求 512 以上）
FACE_SHARE = {"id": 0.45, "pro": 0.3}  # 脸框高占画面高度
FACE_TOP = {"id": 0.28, "pro": 0.22}  # 脸框上沿离画面顶端（占画面高度）
FILL_THRESH = 48  # 背景补平：和底色差这么多以内的连成一片的算背景
MARK = (255, 0, 254)  # 补背景时临时填的记号色
STALE = timedelta(minutes=10)  # 排队、生成中超过这么久的是服务重启留下的
JPEG_QUALITY = 92

ID_PROMPT = (
    "把照片背景换成纯{color}（色值 {hex}）的纯色背景，背景干净均匀，没有阴影、渐变和杂物；"
    "人物的脸、五官、发型、表情、衣服和姿势完全保持不变，正面证件照风格。"
)
PRO_PROMPT = (
    "把人物的衣服换成得体合身的{outfit}，背景换成干净的浅灰色摄影棚背景，柔和均匀的正面打光，职业形象照风格；"
    "人物的脸、五官、发型、表情保持不变，不要美颜变形。"
)


def uploader_of(me: Resident) -> str:
    return f"resident:{me.id}"


def link(f: StoredFile | None) -> str | None:
    return storage.temp_link(BUCKET, f.key, LINK_SECONDS) if f else None


def store(db: Session, data: bytes, content_type: str, filename: str, uploader: str) -> StoredFile:
    f = StoredFile(
        service=SERVICE,
        key=storage.new_key(content_type),
        filename=filename,
        content_type=content_type,
        size=len(data),
        uploader=uploader,
        status=UPLOAD_DONE,
        done_at=utcnow(),
    )
    storage.put_bytes(BUCKET, f.key, data, content_type)
    db.add(f)
    db.flush()
    return f


def jpeg(img: Image.Image, cid: str | None = None) -> bytes:
    out = io.BytesIO()
    extra = {"xmp": label.xmp(cid)} if cid else {}
    img.convert("RGB").save(out, "JPEG", quality=JPEG_QUALITY, dpi=(300, 300), **extra)
    return out.getvalue()


def used_today(db: Session, me: Resident) -> int:
    since = cn_day_start(cn_today())
    return db.scalar(
        select(func.count())
        .select_from(IdPhotoWork)
        .where(IdPhotoWork.resident_id == me.id, IdPhotoWork.created_at >= since, IdPhotoWork.status != "failed")
    )


def check_choice(kind: str, spec: str, background: str, outfit: str) -> None:
    if kind == "id":
        if spec not in rules.SPECS:
            raise HTTPException(400, "选一个规格")
        if background not in rules.SPECS[spec][5]:
            allowed = "、".join(rules.BACKGROUNDS[b][0] for b in rules.SPECS[spec][5])
            raise HTTPException(400, f"{rules.SPECS[spec][0]}只能用{allowed}底")
    elif kind == "pro":
        if outfit not in rules.OUTFITS:
            raise HTTPException(400, "选一身衣服")
    else:
        raise HTTPException(400, "选证件照还是形象照")


def start(
    request, db: Session, me: Resident, file_id: int, kind: str, spec: str, background: str, outfit: str
) -> IdPhotoWork:
    """建一件作品（排队中）：查规格、每天次数，转存自拍。"""
    check_choice(kind, spec, background, outfit)
    if not DASHSCOPE_API_KEY:
        raise HTTPException(503, "证件照服务还没开通，请稍后再试")
    if used_today(db, me) >= rules.DAILY_MAX:
        raise HTTPException(429, f"今天已经生成了 {rules.DAILY_MAX} 张，明天再来吧")
    f = finish_upload(db, file_id, uploader_of(me), UPLOAD_SERVICE)
    try:
        img = Image.open(io.BytesIO(storage.read(BUCKETS[UPLOAD_SERVICE], f.key)))
        img = ImageOps.exif_transpose(img).convert("RGB")
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError) as e:
        raise HTTPException(400, "这张照片打不开，请换一张") from e
    if min(img.size) < rules.PHOTO_MIN_SIDE:
        raise HTTPException(400, "照片太小了，请离近一点重拍一张")
    img.thumbnail((SOURCE_SIDE, SOURCE_SIDE), Image.Resampling.LANCZOS)
    hold = reserve_in_db(db, request, me.id, "idphoto")
    source = store(db, jpeg(img), "image/jpeg", "selfie.jpg", uploader_of(me))
    work = IdPhotoWork(
        resident_id=me.id,
        kind=kind,
        spec=spec if kind == "id" else "",
        background=background if kind == "id" else "",
        outfit=outfit if kind == "pro" else "",
        source_id=source.id,
    )
    db.add(work)
    db.flush()
    hold.job = f"idphoto:{work.id}"
    db.commit()
    return work


def expire_stale(db: Session, me: Resident) -> None:
    """排队、生成中太久的（服务重启时没画完）记为失败，不扣次数。"""
    cutoff = utcnow() - STALE
    rows = db.scalars(
        select(IdPhotoWork).where(
            IdPhotoWork.resident_id == me.id,
            IdPhotoWork.status.in_(("queued", "running")),
            IdPhotoWork.created_at < cutoff,
        )
    )
    changed = False
    for w in rows:
        w.status, w.error, w.done_at = "failed", "生成中途服务重启，没做完，请重新生成", utcnow()
        finish_job(db, f"idphoto:{w.id}", False)
        changed = True
    if changed:
        db.commit()


# ---- 裁剪、生成、排版 ----


def face_box(img: Image.Image) -> tuple[float, float, float, float] | None:
    """最大的一张脸（x1, y1, x2, y2）；人脸模型没装或没检测到返回 None。"""
    if not faces.installed():
        return None
    found = faces.detect(img, 0.5)
    if not found:
        return None
    box = max(found, key=lambda f: (f[0][2] - f[0][0]) * (f[0][3] - f[0][1]))[0]
    return tuple(float(v) for v in box)  # type: ignore[return-value]


def crop_box(size: tuple[int, int], ratio: float, face: tuple[float, float, float, float] | None, kind: str):
    """按脸的位置裁成宽高比 ratio 的框；框大过照片就等比缩小，超出边就往里挪。没有脸按中间偏上。"""
    w, h = size
    if face is None:
        ch = min(h, w / ratio)
        cw = ch * ratio
        left = (w - cw) / 2
        top = min(max((h - ch) * 0.3, 0), h - ch)
        return round(left), round(top), round(left + cw), round(top + ch)
    x1, y1, x2, y2 = face
    ch = (y2 - y1) / FACE_SHARE[kind]
    cw = ch * ratio
    scale = min(1.0, w / cw, h / ch)
    cw, ch = cw * scale, ch * scale
    left = (x1 + x2) / 2 - cw / 2
    top = y1 - ch * FACE_TOP[kind]
    left = min(max(left, 0), w - cw)
    top = min(max(top, 0), h - ch)
    return round(left), round(top), round(left + cw), round(top + ch)


def model_input(img: Image.Image, out: Path) -> Path:
    if min(img.size) < MODEL_MIN_SIDE:
        k = MODEL_MIN_SIDE / min(img.size)
        img = img.resize((round(img.width * k), round(img.height * k)), Image.Resampling.LANCZOS)
    img.save(out, "JPEG", quality=JPEG_QUALITY)
    return out


def edit(http: httpx.Client, db: Session, path: Path, prompt: str, strength: float) -> tuple[bytes, float]:
    """图像编辑一次，返回结果图和花费。测试里换成假的。"""
    result = image.edit_image(http, db, path, prompt, strength=strength, caller="idphoto")
    return client.download(http, result.urls[0]), result.cost_yuan


def open_result(data: bytes) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, Image.DecompressionBombError) as e:
        raise client.AiError("图像模型返回的不是图片") from e
    return img.convert("RGB")


def hex_rgb(color: str) -> tuple[int, int, int]:
    return tuple(int(color[i : i + 2], 16) for i in (1, 3, 5))  # type: ignore[return-value]


def even_background(img: Image.Image, color: str) -> Image.Image:
    """从上边两个角和上边中间，把接近底色、连成一片的背景补成准确色值（下边是衣服，不从下边补）。

    floodfill 遇到起点颜色和填充色本来就差不多时会直接不填，所以先填一个画面里不会有的颜色做记号，再整体换成底色。"""
    out = img.copy()
    rgb = hex_rgb(color)
    w = out.width
    for xy in ((0, 0), (w - 1, 0), (w // 2, 0)):
        px = out.getpixel(xy)
        if px != MARK and sum(abs(a - b) for a, b in zip(px, rgb, strict=True)) <= FILL_THRESH * 3:  # type: ignore[arg-type]
            ImageDraw.floodfill(out, xy, MARK, thresh=FILL_THRESH)
    arr = np.array(out)
    arr[(arr == MARK).all(axis=2)] = rgb
    return Image.fromarray(arr)


def background_matches(img: Image.Image, color: str) -> bool:
    """检查头肩以上的两侧边缘，给主体居中的证件照留下中间区域。"""
    pixels = np.asarray(img)
    rows = max(1, img.height // 5)
    cols = max(1, img.width // 20)
    matches = (pixels[:rows] == hex_rgb(color)).all(axis=2)
    return bool(matches[:, :cols].mean() >= 0.9 and matches[:, -cols:].mean() >= 0.9)


def sheet(photo: Image.Image) -> tuple[Image.Image, int]:
    """6 寸冲印版：能排几张排几张，居中，张与张之间留白，画浅灰剪裁线。返回版面和张数。"""
    sw, sh = rules.SHEET_PX
    gap = rules.SHEET_GAP_PX
    pw, ph = photo.size
    cols = max((sw - gap) // (pw + gap), 1)
    rows = max((sh - gap) // (ph + gap), 1)
    page = Image.new("RGB", (sw, sh), "white")
    draw = ImageDraw.Draw(page)
    left = (sw - (cols * pw + (cols - 1) * gap)) // 2
    top = (sh - (rows * ph + (rows - 1) * gap)) // 2
    for r in range(rows):
        for c in range(cols):
            x, y = left + c * (pw + gap), top + r * (ph + gap)
            draw.rectangle((x - 1, y - 1, x + pw, y + ph), outline=(214, 214, 214))
            page.paste(photo, (x, y))
    return page, cols * rows


def content_id(work: IdPhotoWork) -> str:
    return f"hys-idphoto-{work.id}"


def make(http: httpx.Client, db: Session, work: IdPhotoWork) -> None:
    """生成一件：读自拍 → 裁 → 图像编辑 → 按规格缩、补平底色 → 画标识存单张（证件照再排冲印版）。"""
    src = db.get(StoredFile, work.source_id)
    selfie = Image.open(io.BytesIO(storage.read(BUCKET, src.key))).convert("RGB")
    if work.kind == "id":
        _, pw, ph, _, _, _ = rules.SPECS[work.spec]
        color_name, color = rules.BACKGROUNDS[work.background]
        prompt, strengths, size = ID_PROMPT.format(color=color_name, hex=color), (0.7, 0.85), (pw, ph)
    else:
        color = None
        size = rules.PRO_SIZE_PX
        prompt, strengths = PRO_PROMPT.format(outfit=rules.OUTFITS[work.outfit]), (0.75,)
    cropped = selfie.crop(crop_box(selfie.size, size[0] / size[1], face_box(selfie), work.kind))
    cost_yuan = 0.0
    with tempfile.TemporaryDirectory() as tmp:
        path = model_input(cropped, Path(tmp) / "in.jpg")
        for strength in strengths:
            data, cost = edit(http, db, path, prompt, strength)
            cost_yuan += cost
            result = ImageOps.fit(open_result(data), size, Image.Resampling.LANCZOS, centering=(0.5, 0.4))
            if color is None:
                break
            result = even_background(result, color)
            if background_matches(result, color):
                break
        else:
            raise client.AiError("图像模型未换成所选底色")
    work.cost_yuan = cost_yuan
    result = label.stamp(result)
    cid = content_id(work)
    uploader = f"system:{SERVICE}"
    work.result_id = store(db, jpeg(result, cid), "image/jpeg", f"idphoto-{work.id}.jpg", uploader).id
    if work.kind == "id":
        page, count = sheet(result)
        work.sheet_id = store(db, jpeg(page, cid), "image/jpeg", f"idphoto-{work.id}-6inch.jpg", uploader).id
        work.sheet_count = count


def generate(work_id: int) -> None:
    """后台任务：生成一件作品。模型、下载、存储出错记为失败（不扣次数），原因给居民看。"""
    with SessionLocal() as db:
        work = db.get(IdPhotoWork, work_id)
        if work is None or work.status != "queued":
            return
        work.status = "running"
        db.commit()
        try:
            with client.new_http() as http:
                make(http, db, work)
            work.status, work.error = "done", ""
        except (RuntimeError, httpx.HTTPError, OSError, BotoCoreError, ClientError) as e:
            db.rollback()
            work = db.get(IdPhotoWork, work_id)
            work.status, work.error = "failed", f"{type(e).__name__}: {e}"[:500]
        except BaseException as e:
            # 意料之外的错误（代码问题）：记为失败、不卡在生成中，错误照常抛出，日志里能看到
            db.rollback()
            work = db.get(IdPhotoWork, work_id)
            work.status, work.error = "failed", f"{type(e).__name__}: {e}"[:500]
            raise
        finally:
            work.done_at = utcnow()
            finish_job(db, f"idphoto:{work.id}", work.status == "done")
            db.commit()


def own(db: Session, me: Resident, work_id: int) -> IdPhotoWork:
    work = db.get(IdPhotoWork, work_id)
    if work is None or work.resident_id != me.id:
        raise HTTPException(404, "没有这张照片")
    return work


def delete(db: Session, work: IdPhotoWork) -> None:
    """删作品连同自拍和结果文件。"""
    if work.status in ("queued", "running"):
        raise HTTPException(409, "生成中，请稍后再删除")
    files = [db.get(StoredFile, fid) for fid in (work.source_id, work.result_id, work.sheet_id) if fid]
    db.delete(work)
    db.flush()
    for f in files:
        if f:
            storage.delete(BUCKET, f.key)
            db.delete(f)
    db.commit()


_DEMO_DIR = Path(__file__).resolve().parent.parent / "seed" / "demo_idphoto"
_DEMO_WORKS = (
    ("id", "one_inch", "blue", "", "f-girl.jpg"),
    ("id", "two_inch", "white", "", "f-grandma.jpg"),
    ("id", "visa_jp", "white", "", "f-grandpa.jpg"),
    ("pro", "", "", "suit", "f-dad.jpg"),
)


def ensure_demo_works(db: Session, me: Resident) -> None:
    """当前居民尚无证件照作品时，幂等补齐 4 份带 6 寸冲印版的演示案例（不占当日生成额度）。"""
    if db.scalar(select(IdPhotoWork.id).where(IdPhotoWork.resident_id == me.id).limit(1)) is not None:
        return
    if not _DEMO_DIR.is_dir():
        return
    now = utcnow()
    uploader = uploader_of(me)
    created_any = False
    for index, (kind, spec, background, outfit, filename) in enumerate(_DEMO_WORKS, 1):
        path = _DEMO_DIR / filename
        if not path.is_file():
            continue
        try:
            with Image.open(path) as raw:
                src_img = ImageOps.exif_transpose(raw).convert("RGB")
        except (UnidentifiedImageError, OSError):
            continue
        if kind == "id":
            _, pw, ph, _, _, _ = rules.SPECS[spec]
            size = (pw, ph)
        else:
            size = rules.PRO_SIZE_PX
        result_img = ImageOps.fit(src_img, size, Image.Resampling.LANCZOS, centering=(0.5, 0.35))
        created = now - timedelta(days=index * 2 + 1, hours=index)
        src_file = store(db, jpeg(src_img), "image/jpeg", filename, uploader)
        res_file = store(db, jpeg(result_img), "image/jpeg", f"demo-{index}.jpg", uploader)
        sheet_id = None
        sheet_count = 0
        if kind == "id":
            page, count = sheet(result_img)
            sheet_file = store(db, jpeg(page), "image/jpeg", f"demo-{index}-6inch.jpg", uploader)
            sheet_id = sheet_file.id
            sheet_count = count
        db.add(
            IdPhotoWork(
                resident_id=me.id,
                kind=kind,
                spec=spec,
                background=background,
                outfit=outfit,
                status="done",
                source_id=src_file.id,
                result_id=res_file.id,
                sheet_id=sheet_id,
                sheet_count=sheet_count,
                created_at=created,
                done_at=created + timedelta(seconds=35),
            )
        )
        created_any = True
    if created_any:
        db.commit()
