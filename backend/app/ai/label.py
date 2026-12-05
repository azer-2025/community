"""AI 生成内容标识（A2-63，docs/rules/ai_label.md）：图片、视频上画看得见的「AI 生成」，文件元数据里写隐式标识。

- 看得见的标识：右下角一块半透明深色圆角底、白字「AI 生成」，字高不低于画面短边的 5%（GB 45438）。视频整段都有。
- 文件里的标识：GB 45438 附录的 AIGC 字段（JSON：是 AI 生成、服务提供者、内容编号），图片写进 XMP，视频写进 MP4 元数据。
- 用法：生成的图先 `stamp()` 再按需缩小（缩略图跟着原图等比缩，标识比例不变），存的时候 `webp()` 带上元数据；
  视频用 `label_video()`。AI 绘画、营销配图都从这里加，业务代码不自己另画一遍。

字体用思源黑体（镜像里装 fonts-noto-cjk，FONT_DIR）；视频用 imageio-ffmpeg 自带的 ffmpeg。
"""

import io
import json
import math
import subprocess
import tempfile
from functools import cache
from pathlib import Path
from xml.sax.saxutils import escape

from PIL import Image, ImageDraw, ImageFont

from ..config import AIGC_PRODUCER, FONT_DIR
from ..rules.ai_label import LABEL_CORNER, LABEL_TEXT, MIN_HEIGHT_RATIO

SANS, SANS_BOLD = "NotoSansCJK-Regular.ttc", "NotoSansCJK-Bold.ttc"
SERIF, SERIF_BOLD = "NotoSerifCJK-Regular.ttc", "NotoSerifCJK-Bold.ttc"
WINDOWS_FONTS = {
    SANS: ("NotoSansSC-VF.ttf", "msyh.ttc"),
    SANS_BOLD: ("NotoSansSC-VF.ttf", "msyhbd.ttc"),
    SERIF: ("NotoSerifSC-VF.ttf", "simsun.ttc"),
    SERIF_BOLD: ("NotoSerifSC-VF.ttf", "simsunb.ttf"),
}
SC = 2  # ttc 里简体中文是第 3 个字形（0 日文、1 韩文、2 简体、3 繁体）
INK = (255, 255, 255, 255)
PLATE = (20, 24, 32, 140)  # 深色半透明底：浅色、深色画面上都看得清
TC260_NS = "http://www.tc260.org.cn/ns/AIGC/1.0/"
WEBP_QUALITY = 82


class VideoError(RuntimeError):
    """ffmpeg 处理失败（多半是传进来的不是视频）。"""


class FontMissing(RuntimeError):
    """没装中文字体：标识画不出来，作品不能不带标识存（这是部署问题，报出来）。"""


@cache
def font(px: int, name: str = SANS_BOLD) -> ImageFont.FreeTypeFont:
    candidates = (name, *WINDOWS_FONTS.get(name, ()))
    path = next((FONT_DIR / candidate for candidate in candidates if (FONT_DIR / candidate).exists()), None)
    if path is None:
        raise FontMissing(
            f"缺字体 {FONT_DIR / name}：镜像里装 fonts-noto-cjk，"
            "或在 .env 里把 FONT_DIR 指到思源字体目录（Windows 可用 C:\\Windows\\Fonts）"
        )
    try:
        # Noto CJK 的 TTC 把简体中文放在第 3 个字面；单字面 TTF/OTF 用第 1 个。
        return ImageFont.truetype(str(path), px, index=SC if path.suffix.lower() == ".ttc" else 0)
    except OSError:
        return ImageFont.truetype(str(path), px, index=0)


def _text_font(min_height: int) -> ImageFont.FreeTypeFont:
    """字号从短边 5% 起往上加，直到「AI 生成」实际画出来的字高够了。"""
    px = max(min_height, 8)
    while True:
        f = font(px)
        left, top, right, bottom = f.getbbox(LABEL_TEXT)
        if bottom - top >= min_height:
            return f
        px += 1


def badge(short_side: int) -> Image.Image:
    """一块透明底的标识贴片（RGBA），给短边 short_side 像素的画面用。"""
    min_height = math.ceil(short_side * MIN_HEIGHT_RATIO)
    f = _text_font(min_height)
    left, top, right, bottom = f.getbbox(LABEL_TEXT)
    pad_x, pad_y = round(min_height * 0.55), round(min_height * 0.38)
    w, h = right - left + pad_x * 2, bottom - top + pad_y * 2
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(out)
    draw.rounded_rectangle((0, 0, w - 1, h - 1), radius=h // 2, fill=PLATE)
    draw.text((pad_x - left, pad_y - top), LABEL_TEXT, font=f, fill=INK)
    return out


def _corner(size: tuple[int, int], mark: Image.Image) -> tuple[int, int]:
    width, height = size
    margin = math.ceil(min(size) * 0.03)
    x = width - mark.width - margin if LABEL_CORNER.endswith("right") else margin
    y = height - mark.height - margin if LABEL_CORNER.startswith("bottom") else margin
    return x, y


def stamp(image: Image.Image) -> Image.Image:
    """在图上画看得见的标识，返回新的 RGB 图（原图不动）。"""
    base = image.convert("RGBA")
    mark = badge(min(base.size))
    base.alpha_composite(mark, _corner(base.size, mark))
    return base.convert("RGB")


def aigc(content_id: str) -> str:
    """GB 45438 的隐式标识：Label=1 表示是 AI 生成；内容编号用作品编号，便于从文件追到哪一件作品。"""
    return json.dumps(
        {
            "Label": "1",
            "ContentProducer": AIGC_PRODUCER,
            "ProduceID": content_id,
            "ReservedCode1": "",
            "ContentPropagator": AIGC_PRODUCER,
            "PropagateID": content_id,
            "ReservedCode2": "",
        },
        ensure_ascii=False,
    )


def xmp(content_id: str) -> bytes:
    return (
        '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        f'<rdf:Description rdf:about="" xmlns:TC260="{TC260_NS}">'
        f"<TC260:AIGC>{escape(aigc(content_id))}</TC260:AIGC>"
        "</rdf:Description></rdf:RDF></x:xmpmeta>"
    ).encode()


def webp(image: Image.Image, content_id: str, quality: int = WEBP_QUALITY) -> bytes:
    """存成 WebP，带隐式标识。看得见的标识要先用 stamp() 画上。"""
    out = io.BytesIO()
    image.save(out, "WEBP", quality=quality, xmp=xmp(content_id))
    return out.getvalue()


def read_aigc(data: bytes) -> dict | None:
    """读图片里的隐式标识（测试、核对用），没有返回 None。"""
    raw = Image.open(io.BytesIO(data)).info.get("xmp")
    if not raw:
        return None
    text = raw.decode() if isinstance(raw, bytes) else raw
    start, end = text.find("<TC260:AIGC>"), text.find("</TC260:AIGC>")
    if start < 0:
        return None
    from xml.sax.saxutils import unescape

    return json.loads(unescape(text[start + len("<TC260:AIGC>") : end]))


# ---- 视频 ----


def ffmpeg() -> str:
    import imageio_ffmpeg  # 自带静态 ffmpeg，镜像里不用另装

    return imageio_ffmpeg.get_ffmpeg_exe()


def _run(args: list[str]) -> bytes:
    done = subprocess.run([ffmpeg(), "-hide_banner", "-loglevel", "error", *args], capture_output=True, check=False)
    if done.returncode:
        raise VideoError(f"ffmpeg 出错：{done.stderr.decode(errors='replace')[-500:]}")
    return done.stdout


def video_size(path: Path) -> tuple[int, int]:
    frame = Image.open(io.BytesIO(first_frame(path)))
    return frame.size


def first_frame(path: Path) -> bytes:
    """视频第一帧（PNG），做封面。"""
    return _run(["-i", str(path), "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1"])


def label_video(src: Path, dst: Path, content_id: str) -> None:
    """整段视频右下角叠标识（GB 45438：显示不少于 2 秒，这里从头到尾），元数据写 AIGC 字段。输出 H.264 MP4。"""
    width, height = video_size(src)
    mark = badge(min(width, height))
    x, y = _corner((width, height), mark)
    with tempfile.TemporaryDirectory() as tmp:
        png = Path(tmp) / "label.png"
        mark.save(png)
        _run(
            [
                "-y",
                "-i",
                str(src),
                "-i",
                str(png),
                "-filter_complex",
                f"[0:v][1:v]overlay={x}:{y}",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "22",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "copy",
                "-movflags",
                "+faststart+use_metadata_tags",
                "-metadata",
                f"AIGC={aigc(content_id)}",
                "-metadata",
                f"comment={LABEL_TEXT}",
                str(dst),
            ]
        )


def read_video_aigc(path: Path) -> dict | None:
    """读视频元数据里的 AIGC 字段（测试、核对用）。"""
    meta = _run(["-i", str(path), "-f", "ffmetadata", "pipe:1"]).decode()
    for line in meta.splitlines():
        if line.startswith("AIGC="):
            return json.loads(line[len("AIGC=") :].replace("\\=", "=").replace("\\;", ";").replace("\\#", "#"))
    return None
