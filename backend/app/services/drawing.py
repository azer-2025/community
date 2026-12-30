"""AI 绘画（B）：卡通头像风格、贺卡模板、动画动法、免费次数、生成排队、分享、冲印。

- 风格在 agents/drawing/avatar-styles.toml（B1-53，D-205），贺卡模板在 agents/drawing/card-templates.toml（B2-47），
  都是万相「人像风格重绘」的预置风格编号，一张照片出 1 张图。
- 万相人像风格重绘整个账号同时只能画 1 张（D-205），所以作品按提交先后排队，由中台进程里的一个后台线程一张张画（B2-44）：
  接口只建一条「排队中」的作品就返回，居民端轮询作品看排第几、画好没有。中台只跑一个进程（Dockerfile 里 uvicorn 没开多 worker），
  线程不跨进程；服务重启后，接口被调用时（新建、查看作品）会把线程重新拉起来，接着画剩下的。
- 居民的照片前端直传进 hys-drawing 桶（A 的 services/storage.py），生成的作品由中台写进同一个桶，作品表只记 stored_file 的编号。
- 万相出的是 PNG（短边 1536 像素，一张 2.5～4.5 MB），测试服务器出网只有约 1 Mbps，手机要等一两分钟才看得到。所以存之前
  转成 WebP：原尺寸一张（约 170 KB，作品页看、长按保存），长边 480 像素的缩略图一张（约 20 KB，作品列表用）。
- 次数按同户算：同一住户组（D-109，services/household.py）的成员共用每月免费次数。
- 贺卡（B3-31）：照片画成插画后，中台排成一整张贺卡（插画 + 模板大字 + 祝福语），存的是整张卡。
- 画作变动画（B3-32）：孩子的画用万相图生视频出 5 秒 MP4，动法在 agents/drawing/animate-motions.toml，封面取第一帧。
- 所有作品都带「AI 生成」标识（B3-34）：图片、视频上看得见的标识和文件里的隐式标识都由 A 的 app/ai/label.py 加。
- 分享（B3-33）：作品生成一个随机分享码，`/drawing/share/<分享码>` 不用登录能看这一件。
- 冲印（B3-35、B3-36、B4-64）：居民选尺寸数量下单，付款走 A 的支付（services/payments.py，业务类型 print），付好后
  冲印商、驿站员在后台按 rules/drawing.py 的 PRINT_FLOW 一步步往下推：接单 → 印好送驿站 → 到驿站 → 取件。
  到驿站时同时在快递驿站登记一件包裹（取件码同一个，和待取的快递不重复），取件时包裹跟着记已取（D-233）；
  接单、到驿站、取件按 PRINT_NOTIFY 给居民发通知（services/notify.py）。
- 内容安全（B4-65，D-233）：贺卡祝福语提交时查违禁词（rules/drawing.py 的 GREETING_BANNED）；照片开画前、画出来的作品存之前
  各让识图模型看一遍（app/ai/vision.py），不合适的作品记 blocked（没通过审核），不扣次数，原因给居民看。
  识图出错时作品记失败，不放行。

出样图（要 DASHSCOPE_API_KEY，backend/ 下运行，人像在 agents/drawing/samples/）：

    python -m app.services.drawing samples                 # 存到 data/ai/avatar-samples/
    python -m app.services.drawing relabel                 # 以前存的作品补「AI 生成」标识、贺卡排成整张（一次性）
"""

import argparse
import io
import re
import secrets
import tempfile
import threading
import tomllib
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from PIL import Image, ImageDraw, ImageOps, UnidentifiedImageError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..ai import client, image, label, vision
from ..config import AGENTS_DIR, BASE_DIR
from ..db import SessionLocal
from ..models.drawing import DrawingWork, PrintOrder
from ..models.houses import Resident
from ..models.parcels import Parcel
from ..models.payments import PayOrder
from ..models.staff import Staff
from ..models.storage import UPLOAD_DONE, StoredFile
from ..rules.drawing import (
    ANIMATE_RESOLUTION,
    CARD_ONLY_SIZES,
    GREETING_BANNED,
    GREETING_MAX,
    KINDS,
    MONTHLY_FREE,
    PICKUP_CODE_DIGITS,
    PRINT_FLOW,
    PRINT_NOTIFY,
    PRINT_PARCEL_CARRIER,
    PRINT_PARCEL_PREFIX,
    PRINT_QTY_MAX,
    PRINT_SIZES,
    PRINTABLE_KINDS,
    cost_of,
)
from ..rules.parcels import WAITING
from ..schema import ensure_up_to_date
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..storage.kinds import KINDS as FILE_KINDS
from ..timeutil import cn_day_start, cn_today, utcnow
from . import household, notify, payments
from .resident_points import finish_job

STYLES_FILE = AGENTS_DIR / "drawing" / "avatar-styles.toml"
TEMPLATES_FILE = AGENTS_DIR / "drawing" / "card-templates.toml"
MOTIONS_FILE = AGENTS_DIR / "drawing" / "animate-motions.toml"
SAMPLE_PHOTOS = AGENTS_DIR / "drawing" / "samples"
BUCKET = BUCKETS["drawing"]
SECONDS_PER_WORK = 30  # 估排队时间用：实测一张 23～60 秒（2026-11-05）
SECONDS_PER_VIDEO = 90  # 图生视频 5 秒 480P：实测约 1～2 分钟（2026-11-11）
VIDEO_MAX_SIDE, VIDEO_MIN_SIDE = 1920, 360  # 万相图生视频要求输入图宽高在 360～2000 像素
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


@dataclass(frozen=True)
class Motion:
    key: str
    name: str
    hint: str
    prompt: str


def load_motions(path: Path = MOTIONS_FILE) -> dict[str, Motion]:
    """读动画动法文件（B3-32）。名字、说明太长、提示词空着、编号重复直接报错。"""
    motions = {}
    for item in tomllib.loads(path.read_text(encoding="utf-8"))["motion"]:
        m = Motion(item["key"], item["name"], item["hint"], item["prompt"].strip())
        where = f"动法 {m.key}"
        if m.key in motions:
            raise ValueError(f"动法编号 {m.key} 重复")
        if not 0 < len(m.name) <= 4 or not 0 < len(m.hint) <= 10:
            raise ValueError(f"{where}：name 要 1～4 个字，hint 要 1～10 个字")
        if not m.prompt:
            raise ValueError(f"{where}：prompt 不能空")
        motions[m.key] = m
    return motions


def style_index_of(work: DrawingWork) -> int:
    if work.kind == "avatar":
        return load_styles()[work.style].style_index
    if work.kind == "card":
        return load_templates()[work.style].style_index
    raise ValueError(f"「{KINDS[work.kind][0]}」不是人像风格重绘")


def style_names() -> dict[str, str]:
    """风格、模板、动法编号 → 名字（作品列表显示用）。"""
    return {
        **{k: v.name for k, v in load_styles().items()},
        **{k: v.name for k, v in load_templates().items()},
        **{k: v.name for k, v in load_motions().items()},
    }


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


NOT_COUNTED = ("failed", "blocked")  # 不扣次数的状态：失败、没通过审核


def quota(db: Session, resident: Resident, today: date | None = None) -> Quota:
    """同户（D-109 的住户组）本月已用次数：本月（北京时间）建的、没失败的作品的扣次数合计；排队中、生成中的先算上。"""
    today = today or cn_today()
    since: datetime = cn_day_start(today.replace(day=1))
    members = [r.id for r in household.members(db, resident)]
    used = db.scalar(
        select(func.coalesce(func.sum(DrawingWork.cost), 0)).where(
            DrawingWork.resident_id.in_(members),
            DrawingWork.status.not_in(NOT_COUNTED),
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


def content_id(work: DrawingWork) -> str:
    """写进文件隐式标识的内容编号（GB 45438），从文件能追到是哪一件作品。"""
    return f"hys-drawing-{work.id}"


def open_image(data: bytes) -> Image.Image:
    """万相返回的图。打不开的（返回的不是图片）报 AiError，作品记为失败。"""
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, Image.DecompressionBombError) as e:
        raise client.AiError("万相返回的结果不是图片") from e
    return img.convert("RGB")


def encode(img: Image.Image, cid: str) -> Encoded:
    """画上「AI 生成」标识，转成 WebP（带隐式标识）：原尺寸一张、缩略图一张。缩略图从带标识的图缩，标识比例不变。"""
    full = label.stamp(img)
    thumb = full.copy()
    thumb.thumbnail((THUMB_SIDE, THUMB_SIDE))
    return Encoded(label.webp(full, cid, WEBP_QUALITY), label.webp(thumb, cid, WEBP_QUALITY))


def finished_image(work: DrawingWork, art: Image.Image) -> Image.Image:
    """作品最终的样子：贺卡把插画排成整张卡，头像就是画好的图。"""
    if work.kind == "card":
        return compose_card(art, load_templates()[work.style], work.text)
    return art


def store_result(db: Session, work: DrawingWork, data: bytes) -> None:
    """存一件图片作品：排版（贺卡）、加标识，原图、缩略图各一个 stored_file。"""
    encoded = encode(finished_image(work, open_image(data)), content_id(work))
    full = store(db, encoded.full, "image/webp", f"work-{work.id}.webp")
    thumb = store(db, encoded.thumb, "image/webp", f"work-{work.id}-thumb.webp")
    work.result_file_ids = [full.id]
    work.thumb_file_ids = [thumb.id]
    work.labeled = True


def store_video(db: Session, work: DrawingWork, data: bytes) -> None:
    """存一件动画：整段加标识后的 MP4，封面（第一帧，已带标识）缩成 WebP 当缩略图。"""
    with tempfile.TemporaryDirectory() as tmp:
        raw, out = Path(tmp) / "raw.mp4", Path(tmp) / "out.mp4"
        raw.write_bytes(data)
        try:
            label.label_video(raw, out, content_id(work))
        except label.VideoError as e:
            raise client.AiError("万相返回的结果不是视频") from e
        cover = Image.open(io.BytesIO(label.first_frame(out))).convert("RGB")
        video = store(db, out.read_bytes(), "video/mp4", f"work-{work.id}.mp4")
    cover.thumbnail((THUMB_SIDE, THUMB_SIDE))
    thumb = store(db, label.webp(cover, content_id(work), WEBP_QUALITY), "image/webp", f"work-{work.id}-cover.webp")
    work.result_file_ids = [video.id]
    work.thumb_file_ids = [thumb.id]
    work.labeled = True


# ---- 贺卡排版（B3-31） ----

CARD_W, CARD_H = 1200, 1680  # 5:7，和对折贺卡、5 寸照片一个比例
CARD_MARGIN = 84
CARD_ART_H = 1080
CARD_RADIUS = 36
TITLE_PX, GREETING_PX = 116, 50
GREETING_LINE = 1.55  # 行高
GREETING_PER_LINE = 17  # 一行最多几个字（40 字最多 3 行）


def _hex(color: str) -> tuple[int, int, int]:
    return tuple(int(color[i : i + 2], 16) for i in (1, 3, 5))  # type: ignore[return-value]


def _mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b, strict=True))  # type: ignore[return-value]


BREAK_AFTER = "，。！？、；：,.!?;:"


def greeting_lines(text: str, per_line: int = GREETING_PER_LINE) -> list[str]:
    """祝福语分行：行数按字数定（最多 3 行），每行差不多长；断在标点后面，不把一个词拆到两行（如「笑口常开」）。"""
    text = text.strip()
    rows = min(3, -(-len(text) // per_line))
    lines: list[str] = []
    start = 0
    for left in range(rows, 1, -1):
        target = start + -(-(len(text) - start) // left)  # 剩下的字平均分给剩下的行
        cuts = [i + 1 for i in range(start, min(len(text) - 1, start + per_line)) if text[i] in BREAK_AFTER]
        near = [c for c in cuts if abs(c - target) <= 5]
        end = min(near, key=lambda c: abs(c - target)) if near else min(target, start + per_line)
        lines.append(text[start:end])
        start = end
    lines.append(text[start:])
    return [line for line in lines if line]


def compose_card(art: Image.Image, template: Template, text: str) -> Image.Image:
    """贺卡：模板底色上，上面圆角插画（裁成固定比例，偏上取景，脸不被切），中间大字，下面祝福语（居中，最多 3 行）。"""
    paper, ink = _hex(template.paper), _hex(template.ink)
    card = Image.new("RGB", (CARD_W, CARD_H), paper)
    draw = ImageDraw.Draw(card)
    # 细边框：比底色深一点
    inset = CARD_MARGIN // 2
    draw.rounded_rectangle(
        (inset, inset, CARD_W - inset, CARD_H - inset), radius=CARD_RADIUS + 12, outline=_mix(paper, ink, 0.28), width=3
    )
    art_w = CARD_W - CARD_MARGIN * 2
    fitted = ImageOps.fit(art, (art_w, CARD_ART_H), Image.Resampling.LANCZOS, centering=(0.5, 0.3))
    mask = Image.new("L", fitted.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, *fitted.size), radius=CARD_RADIUS, fill=255)
    card.paste(fitted, (CARD_MARGIN, CARD_MARGIN), mask)

    title_font = label.font(TITLE_PX, label.SERIF_BOLD)
    y = CARD_MARGIN + CARD_ART_H + 64
    draw.text((CARD_W // 2, y), template.title, font=title_font, fill=ink, anchor="mt")
    # 大字两边各一条短线
    left, top, right, bottom = draw.textbbox((CARD_W // 2, y), template.title, font=title_font, anchor="mt")
    mid = (top + bottom) // 2
    for x0, x1 in ((left - 120, left - 40), (right + 40, right + 120)):
        draw.line((x0, mid, x1, mid), fill=_mix(paper, ink, 0.55), width=4)

    words = label.font(GREETING_PX, label.SERIF)
    lines = greeting_lines(text)
    line_h = round(GREETING_PX * GREETING_LINE)
    y = bottom + 56
    for line in lines:
        draw.text((CARD_W // 2, y), line, font=words, fill=_mix(ink, (40, 40, 40), 0.45), anchor="mt")
        y += line_h
    return card


def submit(
    db: Session, resident: Resident, kind: str, style: str, photo: StoredFile, text: str = "", hold=None
) -> DrawingWork:
    """建一件排队中的作品。调用方先查过次数、风格，照片是确认传完的（services/storage.finish_upload）。"""
    work = DrawingWork(
        house_id=resident.house_id,
        resident_id=resident.id,
        kind=kind,
        style=style,
        source_file_id=photo.id,
        text=text,
        cost=0 if hold else cost_of(kind),
        status="queued",
    )
    db.add(work)
    if hold:
        db.flush()
        hold.job = f"drawing:{work.id}"
    db.commit()
    return work


def wait_seconds(work: DrawingWork, ahead: int) -> int:
    """大约还要等几秒：前面每件按一张图算，自己这件动画按视频算。"""
    return ahead * SECONDS_PER_WORK + (SECONDS_PER_VIDEO if work.kind == "animate" else SECONDS_PER_WORK)


def ahead_of(db: Session, work: DrawingWork) -> int:
    """前面还有几件：比它先提交、还在排队或生成中的作品数（一次只画一件，先来先画）。"""
    if work.status not in ("queued", "running"):
        return 0
    return db.scalar(
        select(func.count()).where(DrawingWork.status.in_(("queued", "running")), DrawingWork.id < work.id)
    )


# ---- 内容安全（B4-65） ----

PHOTO_PROMPT = (
    "这是居民上传来做卡通头像、节日贺卡或「孩子的画变动画」的照片。判断能不能拿来画："
    "色情低俗、裸露、血腥暴力、毒品赌博等违法内容、政治人物或国家领导人、国旗国徽军警标志、"
    "宗教极端、侮辱他人的都不能。普通的人像、孩子的画、风景都能。"
    "只回一行：能用，或者「不能用：原因（10 个字以内）」。"
)
RESULT_PROMPT = (
    "这是 AI 画出来、要给居民保存分享和冲印的作品。判断能不能给居民："
    "色情低俗、裸露、血腥暴力、恐怖吓人、违法、政治人物或国家领导人、国旗国徽军警标志、侮辱性的都不能。"
    "只回一行：能用，或者「不能用：原因（10 个字以内）」。"
)
REVIEW_SIDE = 1024  # 给识图模型看的图缩到长边 1024：判断够用，少花 token
BLOCKED_PHOTO = "照片没通过审核"
BLOCKED_RESULT = "画出来的作品没通过审核"


class Blocked(Exception):
    """照片或作品没通过审核。args[0] 是给居民看的一句话。"""


def banned_in(text: str) -> list[str]:
    """祝福语里命中的违禁词（GREETING_BANNED），按出现先后；大小写、空格不影响（「加 微 信」也算）。"""
    plain = re.sub(r"\s", "", text).lower()
    hits = [(plain.find(w.lower()), w) for words in GREETING_BANNED.values() for w in words if w.lower() in plain]
    return [w for _, w in sorted(hits)]


def check_greeting(text: str) -> None:
    """贺卡祝福语查违禁词：命中抛 ValueError，告诉居民是哪几个词。"""
    words = banned_in(text)
    if words:
        raise ValueError(f"祝福语里有不合适的词：{'、'.join(words)}，改一下再提交")


def judge(http: httpx.Client, db: Session, img: Image.Image, prompt: str) -> str:
    """识图模型看一张图：能用返回空串，不能用返回原因。模型出错（没密钥、超时、返回错误）照常抛出，由调用方记失败，不放行。"""
    small = img.copy()
    small.thumbnail((REVIEW_SIDE, REVIEW_SIDE))
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "review.jpg"
        small.convert("RGB").save(path, "JPEG", quality=85)
        answer = vision.describe(http, db, path, prompt, caller="drawing-review").text.strip()
    if answer.startswith("不能"):
        return answer.split("：", 1)[-1].strip(" 。") if "：" in answer else "内容不合适"
    return ""


def review(http: httpx.Client, db: Session, img: Image.Image, prompt: str, what: str) -> None:
    reason = judge(http, db, img, prompt)
    if reason:
        raise Blocked(f"{what}：{reason}")


# ---- 排队生成（B2-44） ----


def fetch(http: httpx.Client, url: str) -> bytes:
    for attempt in range(DOWNLOAD_ATTEMPTS):
        try:
            return client.download(http, url)
        except httpx.TransportError:
            if attempt == DOWNLOAD_ATTEMPTS - 1:
                raise
    raise AssertionError("unreachable")


def video_input(data: bytes, out: Path) -> Path:
    """图生视频的输入图：转正、长边缩到 1920 以内，短边不到 360 的放大到 360（万相要求 360～2000 像素），存成 JPEG。"""
    img = ImageOps.exif_transpose(open_image(data))
    if max(img.size) > VIDEO_MAX_SIDE:
        img.thumbnail((VIDEO_MAX_SIDE, VIDEO_MAX_SIDE), Image.Resampling.LANCZOS)
    if min(img.size) < VIDEO_MIN_SIDE:
        scale = VIDEO_MIN_SIDE / min(img.size)
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.Resampling.LANCZOS)
    img.save(out, "JPEG", quality=92)
    return out


def video_cover(data: bytes) -> Image.Image:
    """万相返回的视频的第一帧（审核用）。不是视频报 AiError，作品记为失败。"""
    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "raw.mp4"
        raw.write_bytes(data)
        try:
            frame = label.first_frame(raw)
        except label.VideoError as e:
            raise client.AiError("万相返回的结果不是视频") from e
    return open_image(frame)


def draw(db: Session, work: DrawingWork) -> None:
    """画一件：读照片 → 照片过审核 → 万相（头像、贺卡用人像风格重绘，动画用图生视频）→ 结果过审核 → 加标识存结果。
    万相、识图、下载、存储出错记为失败（不扣次数）；没通过审核记 blocked（不扣次数，原因给居民看）；其他错误照常抛出。"""
    work.status = "running"
    db.commit()
    try:
        source = db.get(StoredFile, work.source_file_id)
        photo = read_bytes(source.key)
        with tempfile.TemporaryDirectory() as tmp, client.new_http() as http:
            review(http, db, ImageOps.exif_transpose(open_image(photo)), PHOTO_PROMPT, BLOCKED_PHOTO)
            if work.kind == "animate":
                path = video_input(photo, Path(tmp) / "drawing.jpg")
                prompt = load_motions()[work.style].prompt
                video = image.image_to_video(http, db, path, prompt, resolution=ANIMATE_RESOLUTION, caller="drawing")
                data = fetch(http, video.url)
                review(http, db, video_cover(data), RESULT_PROMPT, BLOCKED_RESULT)
                store_video(db, work, data)
            else:
                path = Path(tmp) / f"photo.{FILE_KINDS[source.content_type].ext}"
                path.write_bytes(photo)
                result = image.style_repaint(http, db, path, style_index_of(work), caller="drawing")
                data = fetch(http, result.urls[0])
                review(http, db, open_image(data), RESULT_PROMPT, BLOCKED_RESULT)
                store_result(db, work, data)
        work.status = "done"
    except Blocked as e:
        db.rollback()
        work.status, work.error = "blocked", str(e)[:1000]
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
        finish_job(db, f"drawing:{work.id}", work.status == "done")
        db.commit()


def draw_all() -> int:
    """把排队中的作品一件件画完，返回画了几件。开始前把「生成中」的记为失败：只有这一个线程在画，
    这时还在生成中的，是上次画到一半服务重启或线程出错留下的。"""
    with SessionLocal() as db:
        for work in db.scalars(select(DrawingWork).where(DrawingWork.status == "running")):
            work.status, work.error, work.done_at = "failed", "生成中途服务重启或出错，没画完", utcnow()
            finish_job(db, f"drawing:{work.id}", False)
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


def relabel_old() -> int:
    """以前存的作品（B3-34 之前：没有「AI 生成」标识，贺卡只有插画、有的还是 PNG）重新排版、加标识、出缩略图，
    删掉旧文件。返回处理了几件。动画是 B3-34 之后才有的，都带标识。"""
    ensure_up_to_date()
    count = 0
    with SessionLocal() as db:
        works = db.scalars(
            select(DrawingWork)
            .where(DrawingWork.status == "done", DrawingWork.labeled.is_(False))
            .order_by(DrawingWork.id)
        )
        for work in works:
            old = [db.get(StoredFile, i) for i in [*work.result_file_ids, *work.thumb_file_ids]]
            store_result(db, work, read_bytes(old[0].key))
            for f in old:
                storage.delete(BUCKET, f.key)
                db.delete(f)
            db.commit()
            count += 1
            print(f"作品 {work.id}（{KINDS[work.kind][0]}）已加标识")
    return count


# ---- 分享（B3-33） ----


def share(db: Session, work: DrawingWork) -> str:
    """作品的分享码：没有就生成一个（随机 22 位，猜不到），已有的接着用。"""
    if not work.share_token:
        work.share_token = secrets.token_urlsafe(16)
        db.commit()
    return work.share_token


def unshare(db: Session, work: DrawingWork) -> None:
    work.share_token = None
    db.commit()


def shared(db: Session, token: str) -> DrawingWork | None:
    work = db.scalars(select(DrawingWork).where(DrawingWork.share_token == token)).first() if token else None
    return work if work and work.status == "done" else None


# ---- 冲印（B3-35、B3-36） ----


def print_sizes_of(work: DrawingWork) -> list[str]:
    """这件作品能印哪些尺寸：动画不能印，对折贺卡只有贺卡能印。"""
    if work.kind not in PRINTABLE_KINDS or work.status != "done":
        return []
    return [k for k in PRINT_SIZES if work.kind == "card" or k not in CARD_ONLY_SIZES]


def create_print(db: Session, me: Resident, work: DrawingWork, size: str, qty: int) -> tuple[PrintOrder, PayOrder]:
    """下冲印单：金额按规则里的单价在服务端算，建一张待支付的支付单。尺寸、张数不对抛 ValueError（给居民看的话）。"""
    if size not in print_sizes_of(work):
        raise ValueError("这件作品不能印这个尺寸")
    if not 1 <= qty <= PRINT_QTY_MAX:
        raise ValueError(f"一次印 1～{PRINT_QTY_MAX} 张")
    name, unit = PRINT_SIZES[size]
    order = PrintOrder(
        house_id=me.house_id,
        resident_id=me.id,
        work_id=work.id,
        size=size,
        qty=qty,
        unit_fen=unit,
        amount_fen=unit * qty,
        status="unpaid",
    )
    db.add(order)
    db.flush()
    pay = payments.create(
        db,
        biz="print",
        biz_id=order.id,
        subject=f"AI 绘画冲印 · {name} × {qty}",
        amount_fen=order.amount_fen,
        resident_id=me.id,
    )
    order.pay_no = pay.no
    db.commit()
    return order, pay


@payments.on_paid("print")
def _print_paid(db: Session, pay: PayOrder) -> None:
    order = db.get(PrintOrder, pay.biz_id)
    order.status, order.paid_at, order.closed_at = "paid", pay.paid_at, None


@payments.on_closed("print")
def _print_closed(db: Session, pay: PayOrder) -> None:
    order = db.get(PrintOrder, pay.biz_id)
    if order.status == "unpaid":
        order.status, order.closed_at = "closed", utcnow()


def _pickup_code(db: Session) -> str:
    """6 位取件码，和驿站里还没取走的冲印单、快递都不重复（D-233：冲印件和快递在同一个驿站、同一排货架）。"""
    waiting = set(db.scalars(select(PrintOrder.pickup_code).where(PrintOrder.status == "arrived")))
    waiting |= set(db.scalars(select(Parcel.pickup_code).where(Parcel.status == WAITING)))
    while True:
        code = f"{secrets.randbelow(10**PICKUP_CODE_DIGITS):0{PICKUP_CODE_DIGITS}d}"
        if code not in waiting:
            return code


def parcel_no(order: PrintOrder) -> str:
    """冲印件在快递驿站登记的运单号：HYSPRINT + 6 位冲印单号（快递单号规则里的 8～30 位字母数字）。"""
    return f"{PRINT_PARCEL_PREFIX}{order.id:06d}"


def _check_in(db: Session, order: PrintOrder, resident: Resident, staff: Staff, now: datetime) -> None:
    """到驿站：在快递驿站登记一件待取的包裹，驿站员在「驿站」页当天的入库里也看得到，取件码同一个。"""
    db.add(
        Parcel(
            tracking_no=parcel_no(order),
            carrier=PRINT_PARCEL_CARRIER,
            phone_tail=resident.phone[-4:],
            house_id=order.house_id,
            pickup_code=order.pickup_code,
            status=WAITING,
            source="manual",
            in_at=now,
            operator_id=staff.id,
        )
    )


def _check_out(db: Session, order: PrintOrder, now: datetime) -> None:
    parcel = db.scalars(select(Parcel).where(Parcel.tracking_no == parcel_no(order))).first()
    if parcel is not None and parcel.status == WAITING:
        parcel.status, parcel.out_at = "picked", now


def _notify(db: Session, order: PrintOrder, resident: Resident) -> None:
    """冲印单走到 PRINT_NOTIFY 里的状态时给下单居民发一条，点开到这张冲印单。"""
    channels = PRINT_NOTIFY.get(order.status)
    if not channels:
        return
    what = f"{PRINT_SIZES[order.size][0]} × {order.qty}"
    title, body = {
        "accepted": ("冲印商接单了", f"你的冲印单（{what}）冲印商已经接单，印好就送到小区驿站，到了会再告诉你。"),
        "arrived": (
            f"冲印照片到驿站了，取件码 {order.pickup_code}",
            f"你的冲印单（{what}）已经到小区驿站，凭取件码 {order.pickup_code} 去取就行。",
        ),
        "picked": ("冲印照片已取走", f"驿站登记你的冲印单（{what}）已经取走了。如果不是你或家人取的，请联系驿站。"),
    }[order.status]
    notify.send(
        db,
        biz="drawing",
        title=title,
        body=body,
        link=f"/s/drawing/prints/{order.id}",
        channels=channels,
        resident=resident,
    )


def advance(db: Session, order: PrintOrder, staff: Staff) -> PrintOrder:
    """冲印单往下走一步（PRINT_FLOW）：冲印商「接单」「印好了」，驿站员「到驿站了」（生成取件码、快递驿站登记一件）、
    「取走了」（包裹跟着记已取）；按 PRINT_NOTIFY 给居民发通知，和改状态同一个事务。
    不是这一步的角色（平台管理员除外）、已经到头的单抛 PermissionError / ValueError。"""
    step = PRINT_FLOW.get(order.status)
    if step is None:
        raise ValueError("这张单现在没有下一步")
    nxt, role, _ = step
    if staff.role not in (role, "admin"):
        raise PermissionError("这一步不是你的角色来点")
    now = utcnow()
    resident = db.get(Resident, order.resident_id)
    if nxt == "accepted":
        order.accepted_at, order.accepted_by = now, staff.id
    elif nxt == "printed":
        order.printed_at, order.printed_by = now, staff.id
    elif nxt == "arrived":
        order.arrived_at, order.arrived_by, order.pickup_code = now, staff.id, _pickup_code(db)
        _check_in(db, order, resident, staff, now)
    else:
        order.picked_at, order.picked_by = now, staff.id
        _check_out(db, order, now)
    order.status = nxt
    _notify(db, order, resident)
    db.commit()
    return order


_DEMO_DRAWING_DIR = Path(__file__).resolve().parent.parent / "seed" / "demo_drawing"
_DEMO_DRAWING_WORKS = (
    ("avatar", "cartoon3d", "", "cartoon3d.webp"),
    ("card", "newyear", "新的一年，愿你万事顺意，平安喜乐。", "newyear.webp"),
    ("avatar", "watercolor", "", "watercolor.webp"),
    ("card", "spring", "岁岁平安，阖家欢乐，万事胜意。", "spring.webp"),
)


def _store_demo_webp(db: Session, uploader: str, path: Path, now: datetime) -> StoredFile:
    data = path.read_bytes()
    bucket = BUCKETS["drawing"]
    key = storage.new_key("image/webp")
    storage.put_bytes(bucket, key, data, "image/webp")
    row = StoredFile(
        service=bucket.domain,
        key=key,
        filename=path.name,
        content_type="image/webp",
        size=len(data),
        uploader=uploader,
        status=UPLOAD_DONE,
        done_at=now,
    )
    db.add(row)
    db.flush()
    return row


def ensure_demo_data(db: Session, me: Resident) -> None:
    """当前居民尚无 AI 绘画作品时，幂等补齐 4 份演示作品 + 3 笔冲印单（放在上月，不占本月免费次数）。"""
    if db.scalar(select(DrawingWork.id).where(DrawingWork.resident_id == me.id).limit(1)) is not None:
        return
    if not _DEMO_DRAWING_DIR.is_dir():
        return
    now = utcnow()
    # 放到上月，避免占用本月 10 次免费额度
    base_time = now - timedelta(days=35)
    uploader = uploader_of(me)
    created_works: list[DrawingWork] = []
    for index, (kind, style, text, filename) in enumerate(_DEMO_DRAWING_WORKS, 1):
        path = _DEMO_DRAWING_DIR / filename
        if not path.is_file():
            continue
        created = base_time + timedelta(days=index * 2, hours=index)
        stored = _store_demo_webp(db, uploader, path, created)
        work = DrawingWork(
            house_id=me.house_id,
            resident_id=me.id,
            kind=kind,
            style=style,
            source_file_id=stored.id,
            result_file_ids=[stored.id],
            thumb_file_ids=[stored.id],
            text=text,
            cost=cost_of(kind),
            status="done",
            created_at=created,
            done_at=created + timedelta(seconds=28),
            labeled=True,
        )
        db.add(work)
        db.flush()
        created_works.append(work)
    if not created_works:
        return
    if db.scalar(select(PrintOrder.id).where(PrintOrder.resident_id == me.id).limit(1)) is None:
        demo_prints = (
            (created_works[0], "6in", 4, "arrived", "829401", 2),
            (created_works[min(1, len(created_works) - 1)], "card", 2, "accepted", "", 1),
            (created_works[min(2, len(created_works) - 1)], "8in-frame", 1, "picked", "613048", 5),
        )
        for idx, (work, size_key, qty, status, code, days_ago) in enumerate(demo_prints, 1):
            _, unit_fen = PRINT_SIZES[size_key]
            created = now - timedelta(days=days_ago, hours=idx)
            order = PrintOrder(
                house_id=me.house_id,
                resident_id=me.id,
                work_id=work.id,
                size=size_key,
                qty=qty,
                unit_fen=unit_fen,
                amount_fen=unit_fen * qty,
                status=status,
                pay_no=f"DEMO{me.id}{idx:02d}",
                pickup_code=code,
                created_at=created,
                paid_at=created + timedelta(minutes=2),
                accepted_at=created + timedelta(minutes=15),
                printed_at=created + timedelta(hours=3) if status in ("arrived", "picked") else None,
                arrived_at=created + timedelta(hours=6) if status in ("arrived", "picked") else None,
                picked_at=created + timedelta(hours=12) if status == "picked" else None,
            )
            db.add(order)
    db.commit()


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
        prog="python -m app.services.drawing", description="AI 绘画：出头像样图、给旧作品补「AI 生成」标识"
    )
    parser.add_argument("cmd", choices=["samples", "relabel"])
    parser.add_argument("--out", type=Path, default=BASE_DIR / "data" / "ai" / "avatar-samples")
    args = parser.parse_args()
    if args.cmd == "samples":
        make_samples(args.out)
    else:
        print(f"补了 {relabel_old()} 件")
