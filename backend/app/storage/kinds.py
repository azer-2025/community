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


def _ftyp(*brands: bytes) -> Callable[[bytes], bool]:
    """ISO 媒体格式（HEIC、MP4、M4A）：第 4～8 字节是 ftyp，后面 4 字节是品牌。"""
    return lambda head: head[4:8] == b"ftyp" and head[8:12] in brands


def _mp3(head: bytes) -> bool:
    return head[:3] == b"ID3" or (len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0)


KINDS: dict[str, Kind] = {
    "image/jpeg": Kind("jpg", "JPEG 图片", lambda head: head[:3] == b"\xff\xd8\xff"),
    "image/png": Kind("png", "PNG 图片", lambda head: head[:8] == b"\x89PNG\r\n\x1a\n"),
    "image/webp": Kind("webp", "WebP 图片", lambda head: head[:4] == b"RIFF" and head[8:12] == b"WEBP"),
    "image/heic": Kind("heic", "HEIC 图片", _ftyp(b"heic", b"heix", b"heim", b"heis", b"mif1", b"msf1")),
    "video/mp4": Kind("mp4", "MP4 视频", _ftyp(b"isom", b"iso2", b"iso5", b"iso6", b"mp41", b"mp42", b"avc1")),
    "audio/wav": Kind("wav", "WAV 录音", lambda head: head[:4] == b"RIFF" and head[8:12] == b"WAVE"),
    "audio/mpeg": Kind("mp3", "MP3 录音", _mp3),
    "audio/mp4": Kind("m4a", "M4A 录音", _ftyp(b"M4A ")),
}

IMAGES = ("image/jpeg", "image/png", "image/webp", "image/heic")
VIDEOS = ("video/mp4",)
AUDIOS = ("audio/wav", "audio/mpeg", "audio/mp4")


def sniff(head: bytes) -> str | None:
    """按文件头认类型，认不出返回 None。"""
    return next((content_type for content_type, kind in KINDS.items() if kind.matches(head)), None)
