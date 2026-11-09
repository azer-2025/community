"""允许上传的文件类型：声明的类型 → 扩展名、中文名、文件头校验。

浏览器报的类型可以随便填，存储端的直传表单只能保证「上传时声明的类型和签名时一致」，
所以传完后中台再读文件开头几个字节，确认真是这种文件（client.verify_upload）。
"""

from collections.abc import Callable
from dataclasses import dataclass

HEAD_BYTES = 16  # 判断类型读文件开头这么多字节


@dataclass(frozen=True)
class Kind:
    ext: str
    label: str
    matches: Callable[[bytes], bool]
    has_magic: bool = True  # 有固定文件头；纯文本没有，只能排除，不能靠文件头认出来


def _ftyp(*brands: bytes) -> Callable[[bytes], bool]:
    """ISO 媒体格式（MP4、M4A）：第 4～8 字节是 ftyp，后面 4 字节是品牌。"""
    return lambda head: head[4:8] == b"ftyp" and head[8:12] in brands


def _mp3(head: bytes) -> bool:
    return head[:3] == b"ID3" or (len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0)


def _zip(head: bytes) -> bool:
    """docx、xlsx 都是 zip 包，文件头一样；是 Word 还是 Excel 由解析时打开包认（app/docparse.py）。"""
    return head[:4] == b"PK\x03\x04"


def _text(head: bytes) -> bool:
    """纯文本没有文件头：带 UTF-16 的 BOM，或者开头没有 0 字节（程序、压缩包、图片开头基本都有 0 字节）。"""
    return head[:2] in (b"\xff\xfe", b"\xfe\xff") or b"\x00" not in head


DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


KINDS: dict[str, Kind] = {
    "image/jpeg": Kind("jpg", "JPEG 图片", lambda head: head[:3] == b"\xff\xd8\xff"),
    "image/png": Kind("png", "PNG 图片", lambda head: head[:8] == b"\x89PNG\r\n\x1a\n"),
    "image/webp": Kind("webp", "WebP 图片", lambda head: head[:4] == b"RIFF" and head[8:12] == b"WEBP"),
    "video/mp4": Kind("mp4", "MP4 视频", _ftyp(b"isom", b"iso2", b"iso5", b"iso6", b"mp41", b"mp42", b"avc1")),
    "audio/wav": Kind("wav", "WAV 录音", lambda head: head[:4] == b"RIFF" and head[8:12] == b"WAVE"),
    "audio/mpeg": Kind("mp3", "MP3 录音", _mp3),
    "audio/mp4": Kind("m4a", "M4A 录音", _ftyp(b"M4A ")),
    "application/pdf": Kind("pdf", "PDF 文档", lambda head: head[:5] == b"%PDF-"),
    DOCX: Kind("docx", "Word 文档（docx）", _zip),
    XLSX: Kind("xlsx", "Excel 表格（xlsx）", _zip),
    "text/plain": Kind("txt", "文本文件（txt）", _text, has_magic=False),
}

# 不收 HEIC：电脑上的浏览器显示不了（Issue #73 S4）。iPhone 在网页里选照片一般会自动转成 JPEG；
# 以后服务器能把 HEIC 转成 JPEG 缩略图了再加回来。
IMAGES = ("image/jpeg", "image/png", "image/webp")
VIDEOS = ("video/mp4",)
AUDIOS = ("audio/wav", "audio/mpeg", "audio/mp4")
DOCUMENTS = ("application/pdf", DOCX, XLSX, "text/plain")


def sniff(head: bytes) -> str | None:
    """按文件头认类型，认不出返回 None。"""
    return next((t for t, kind in KINDS.items() if kind.has_magic and kind.matches(head)), None)
