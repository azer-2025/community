"""AI 绘画（B）：卡通头像风格、贺卡模板、免费次数、生成排队。

- 风格在 agents/drawing/avatar-styles.toml（B1-53，D-205），贺卡模板在 agents/drawing/card-templates.toml（B2-47），
  都是万相「人像风格重绘」的预置风格编号，一张照片出 1 张图。
- 万相人像风格重绘整个账号同时只能画 1 张（D-205），所以作品按提交先后排队，由中台进程里的一个后台线程一张张画（B2-44）：
  接口只建一条「排队中」的作品就返回，居民端轮询作品看排第几、画好没有。中台只跑一个进程（Dockerfile 里 uvicorn 没开多 worker），
  线程不跨进程；服务重启后，接口被调用时（新建、查看作品）会把线程重新拉起来，接着画剩下的。
- 居民的照片前端直传进 hys-drawing 桶（A 的 services/storage.py），生成的作品由中台写进同一个桶，作品表只记 stored_file 的编号。
- 万相出的是 PNG（短边 1536 像素，一张 2.5～4.5 MB），测试服务器出网只有约 1 Mbps，手机要等一两分钟才看得到。所以存之前
  转成 WebP：原尺寸一张（约 170 KB，作品页看、长按保存），长边 480 像素的缩略图一张（约 20 KB，作品列表用）。
- 次数按同户算：同一住户组（D-109，services/household.py）的成员共用每月免费次数。

出样图（要 DASHSCOPE_API_KEY，backend/ 下运行，人像在 agents/drawing/samples/）：

    python -m app.services.drawing samples                 # 存到 data/ai/avatar-samples/
    python -m app.services.drawing shrink                  # 把以前存的 PNG 作品转成 WebP、补缩略图（一次性）
"""

import argparse
import io
import re
import tempfile
import threading
import tomllib
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from PIL import Image, UnidentifiedImageError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..ai import client, image
from ..config import AGENTS_DIR, BASE_DIR
from ..db import SessionLocal
from ..models.drawing import DrawingWork
from ..models.houses import Resident
from ..models.storage import UPLOAD_DONE, StoredFile
from ..rules.drawing import GREETING_MAX, KINDS, MONTHLY_FREE, cost_of
from ..schema import ensure_up_to_date
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..storage.kinds import KINDS as FILE_KINDS
from ..timeutil import cn_day_start, cn_today, utcnow
from . import household

STYLES_FILE = AGENTS_DIR / "drawing" / "avatar-styles.toml"
TEMPLATES_FILE = AGENTS_DIR / "drawing" / "card-templates.toml"
SAMPLE_PHOTOS = AGENTS_DIR / "drawing" / "samples"
BUCKET = BUCKETS["drawing"]
SECONDS_PER_WORK = 30  # 估排队时间用：实测一张 23～60 秒（2026-11-05）
DOWNLOAD_ATTEMPTS = 3  # 下结果图偶尔连不上；图已经画好、已经花了钱，多试两次
WEBP_QUALITY = 82  # 实测 1536×2720 的作品 4.4 MB PNG → 170 KB，放大看和原图分不出
THUMB_SIDE = 480  # 缩略图长边：列表里一格约 120 点宽，3 倍屏也够
# 10 张样图（B1-53）：每种风格配不同年龄的人像
SAMPLES = [
    ("cartoon3d", "f-dad"),
    ("cartoon3d", "f-girl"),
    ("cartoon3d", "f-grandma"),
    ("cartoon3d", "f-u1"),
    ("watercolor", "f-girl"),
    ("watercolor", "f-grandpa"),
    ("watercolor", "f-u2"),
    ("guochao", "f-grandma"),
    ("guochao", "f-dad"),
    ("guochao", "f-gm"),
]


@dataclass(frozen=True)
class Style:
    key: str
    name: str
    style_index: int


@dataclass(frozen=True)
class Template:
    key: str
    name: str
    title: str
    style_index: int
    paper: str
    ink: str
    greetings: tuple[str, ...]


def _check_style_index(what: str, index: int) -> None:
    if index not in image.PORTRAIT_STYLES:
        raise ValueError(f"{what} 的 style_index 只能是 {sorted(image.PORTRAIT_STYLES)}")


def load_styles(path: Path = STYLES_FILE) -> dict[str, Style]:
    """读风格文件。缺字段、风格编号不是万相的预置风格直接报错。"""
    styles = {}
    for item in tomllib.loads(path.read_text(encoding="utf-8"))["style"]:
        style = Style(item["key"], item["name"], item["style_index"])
        _check_style_index(f"风格 {style.key}", style.style_index)
        if style.key in styles:
            raise ValueError(f"风格编号 {style.key} 重复")
        styles[style.key] = style
    return styles


COLOR = re.compile(r"^#[0-9a-f]{6}$")


def load_templates(path: Path = TEMPLATES_FILE) -> dict[str, Template]:
    """读贺卡模板文件。字段写错（风格编号、名字长度、颜色、祝福语句数和字数）直接报错。"""
    templates = {}
    for item in tomllib.loads(path.read_text(encoding="utf-8"))["template"]:
        t = Template(
            item["key"],
            item["name"],
            item["title"],
            item["style_index"],
            item["paper"],
            item["ink"],
            tuple(item["greetings"]),
        )
        where = f"贺卡模板 {t.key}"
        _check_style_index(where, t.style_index)
        if t.key in templates:
            raise ValueError(f"贺卡模板编号 {t.key} 重复")
        if not 0 < len(t.name) <= 4 or not 0 < len(t.title) <= 6:
            raise ValueError(f"{where}：name 要 1～4 个字，title 要 1～6 个字")
        if not (COLOR.match(t.paper) and COLOR.match(t.ink)):
            raise ValueError(f"{where}：paper、ink 要写成 #rrggbb（小写）")
        if len(t.greetings) != 3 or any(not 0 < len(g) <= GREETING_MAX for g in t.greetings):
            raise ValueError(f"{where}：greetings 要 3 句，每句 1～{GREETING_MAX} 字")
        templates[t.key] = t
    return templates


def style_index_of(work: DrawingWork) -> int:
    if work.kind == "avatar":
        return load_styles()[work.style].style_index
    if work.kind == "card":
        return load_templates()[work.style].style_index
    raise ValueError(f"还不能生成「{KINDS[work.kind][0]}」")


# ---- 免费次数（B2-45） ----


@dataclass(frozen=True)
class Quota:
    used: int
    limit: int
    resets_on: date  # 下月 1 日（北京时间）

    @property
    def left(self) -> int:
        return max(self.limit - self.used, 0)


def next_month(day: date) -> date:
    return date(day.year + day.month // 12, day.month % 12 + 1, 1)


def quota(db: Session, resident: Resident, today: date | None = None) -> Quota:
    """同户（D-109 的住户组）本月已用次数：本月（北京时间）建的、没失败的作品的扣次数合计；排队中、生成中的先算上。"""
    today = today or cn_today()
    since: datetime = cn_day_start(today.replace(day=1))
    members = [r.id for r in household.members(db, resident)]
    used = db.scalar(
        select(func.coalesce(func.sum(DrawingWork.cost), 0)).where(
            DrawingWork.resident_id.in_(members),
            DrawingWork.status != "failed",
            DrawingWork.created_at >= since,
        )
    )
    return Quota(int(used), MONTHLY_FREE, next_month(today))


# ---- 照片与作品文件 ----


def put_bytes(key: str, data: bytes, content_type: str) -> None:
    storage.put_bytes(BUCKET, key, data, content_type)


def read_bytes(key: str) -> bytes:
    return storage.read(BUCKET, key)


def link(key: str) -> str:
    return storage.temp_link(BUCKET, key)


def uploader_of(resident: Resident) -> str:
    return f"resident:{resident.id}"


def store(db: Session, data: bytes, content_type: str, filename: str) -> StoredFile:
    """中台把生成的作品写进桶，记一条 stored_file。"""
    f = StoredFile(
        service=BUCKET.domain,
        key=storage.new_key(content_type),
        filename=filename,
        content_type=content_type,
        size=len(data),
        uploader="system:drawing",
        status=UPLOAD_DONE,
        done_at=utcnow(),
    )
    put_bytes(f.key, data, content_type)
    db.add(f)
    db.flush()
    return f


@dataclass(frozen=True)
class Encoded:
    full: bytes
    thumb: bytes


def encode(data: bytes) -> Encoded:
    """生成的图转成 WebP：原尺寸一张、缩略图一张。打不开的（万相返回的不是图片）报 AiError，作品记为失败。"""
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, Image.DecompressionBombError) as e:
        raise client.AiError("万相返回的结果不是图片") from e
    img = img.convert("RGB")
    full = io.BytesIO()
    img.save(full, "WEBP", quality=WEBP_QUALITY)
    img.thumbnail((THUMB_SIDE, THUMB_SIDE))
    thumb = io.BytesIO()
    img.save(thumb, "WEBP", quality=WEBP_QUALITY)
    return Encoded(full.getvalue(), thumb.getvalue())


def store_result(db: Session, work: DrawingWork, data: bytes) -> None:
    """存一件作品的结果：原图、缩略图各一个 stored_file。"""
    encoded = encode(data)
    full = store(db, encoded.full, "image/webp", f"work-{work.id}.webp")
    thumb = store(db, encoded.thumb, "image/webp", f"work-{work.id}-thumb.webp")
    work.result_file_ids = [full.id]
    work.thumb_file_ids = [thumb.id]


def submit(db: Session, resident: Resident, kind: str, style: str, photo: StoredFile, text: str = "") -> DrawingWork:
    """建一件排队中的作品。调用方先查过次数、风格，照片是确认传完的（services/storage.finish_upload）。"""
    work = DrawingWork(
        house_id=resident.house_id,
        resident_id=resident.id,
        kind=kind,
        style=style,
        source_file_id=photo.id,
        text=text,
        cost=cost_of(kind),
        status="queued",
    )
    db.add(work)
    db.commit()
    return work


def ahead_of(db: Session, work: DrawingWork) -> int:
    """前面还有几件：比它先提交、还在排队或生成中的作品数（一次只画一件，先来先画）。"""
    if work.status not in ("queued", "running"):
        return 0
    return db.scalar(
        select(func.count()).where(DrawingWork.status.in_(("queued", "running")), DrawingWork.id < work.id)
    )


# ---- 排队生成（B2-44） ----


def fetch(http: httpx.Client, url: str) -> bytes:
    for attempt in range(DOWNLOAD_ATTEMPTS):
        try:
            return client.download(http, url)
        except httpx.TransportError:
            if attempt == DOWNLOAD_ATTEMPTS - 1:
                raise
    raise AssertionError("unreachable")


def draw(db: Session, work: DrawingWork) -> None:
    """画一件：读照片 → 万相人像风格重绘 → 存结果。万相、下载、存储出错记为失败（不扣次数），其他错误照常抛出。"""
    work.status = "running"
    db.commit()
    try:
        source = db.get(StoredFile, work.source_file_id)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / f"photo.{FILE_KINDS[source.content_type].ext}"
            path.write_bytes(read_bytes(source.key))
            with client.new_http() as http:
                result = image.style_repaint(http, db, path, style_index_of(work), caller="drawing")
                data = fetch(http, result.urls[0])
        store_result(db, work, data)
        work.status = "done"
    except (client.AiError, httpx.HTTPError, BotoCoreError, ClientError) as e:
        db.rollback()
        work.status, work.error = "failed", f"{type(e).__name__}: {e}"[:1000]
    except BaseException as e:
        # 意料之外的错误（代码问题）：作品记为失败、不卡在生成中，错误照常抛出，线程日志里能看到
        db.rollback()
        work.status, work.error = "failed", f"{type(e).__name__}: {e}"[:1000]
        raise
    finally:
        work.done_at = utcnow()
        db.commit()


def draw_all() -> int:
    """把排队中的作品一件件画完，返回画了几件。开始前把「生成中」的记为失败：只有这一个线程在画，
    这时还在生成中的，是上次画到一半服务重启或线程出错留下的。"""
    with SessionLocal() as db:
        for work in db.scalars(select(DrawingWork).where(DrawingWork.status == "running")):
            work.status, work.error, work.done_at = "failed", "生成中途服务重启或出错，没画完", utcnow()
        db.commit()
    count = 0
    while True:
        with SessionLocal() as db:
            work = db.scalars(
                select(DrawingWork).where(DrawingWork.status == "queued").order_by(DrawingWork.id).limit(1)
            ).first()
            if work is None:
                return count
            draw(db, work)
            count += 1


_lock = threading.Lock()
_wake = threading.Event()
_worker: threading.Thread | None = None


def _run() -> None:
    global _worker
    try:
        while True:
            _wake.clear()
            draw_all()
            with _lock:
                if not _wake.is_set():  # 画完这一轮期间没人再叫，线程退出；叫过就再查一轮
                    return
    finally:
        with _lock:
            _worker = None


def kick() -> None:
    """有新作品或有人在等：叫后台线程起来画。线程已在画就只做个记号，它画完这轮会再查一次。"""
    global _worker
    with _lock:
        _wake.set()
        if _worker is None:
            _worker = threading.Thread(target=_run, name="drawing-queue", daemon=True)
            _worker.start()


def shrink_old() -> int:
    """以前存的作品（PNG 原图、没有缩略图）转成 WebP、补缩略图，删掉旧文件。返回转了几件。"""
    ensure_up_to_date()
    count = 0
    with SessionLocal() as db:
        works = db.scalars(select(DrawingWork).where(DrawingWork.status == "done").order_by(DrawingWork.id))
        for work in works:
            if work.thumb_file_ids or not work.result_file_ids:
                continue
            old = db.get(StoredFile, work.result_file_ids[0])
            store_result(db, work, read_bytes(old.key))
            storage.delete(BUCKET, old.key)
            db.delete(old)
            db.commit()
            count += 1
            print(f"作品 {work.id}：{old.size // 1024} KB → WebP")
    return count


# ---- 样图（B1-53） ----


def make_samples(out: Path) -> None:
    ensure_up_to_date()
    styles = load_styles()
    out.mkdir(parents=True, exist_ok=True)
    total = 0.0
    with SessionLocal() as db, client.new_http() as http:
        for key, photo in SAMPLES:
            style = styles[key]
            target = out / f"{key}-{photo}.png"
            if target.exists():  # 中途断了重跑时，已出的不再花钱；换了风格要重出就先删掉旧图
                print(f"{style.name} {photo} 已有，跳过")
                continue
            result = image.style_repaint(
                http, db, SAMPLE_PHOTOS / f"{photo}.jpg", style.style_index, caller="drawing-samples"
            )
            target.write_bytes(client.download(http, result.urls[0]))
            total += result.cost_yuan
            print(f"{style.name} {photo} → {target}")
    print(f"本次花费约 {total:.2f} 元，样图在 {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        prog="python -m app.services.drawing", description="AI 绘画：出头像样图、把旧作品转成 WebP"
    )
    parser.add_argument("cmd", choices=["samples", "shrink"])
    parser.add_argument("--out", type=Path, default=BASE_DIR / "data" / "ai" / "avatar-samples")
    args = parser.parse_args()
    if args.cmd == "samples":
        make_samples(args.out)
    else:
        print(f"转了 {shrink_old()} 件")
