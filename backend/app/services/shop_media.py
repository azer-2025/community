"""AI 店长的图片和语音（D-225，docs/rules/shop.md「AI 店长」）：

- 拍商品：千问看图模型认出商品名、分类、价签上的价格，照片压成大图、缩略图存进 hys-shop 桶，填进「加商品」给店长改；
- 发图片：看图模型先说图里有什么，连同店长这句话交给 AI 店长（DeepSeek 看不了图）；图不存；
- 说话：百炼 paraformer 把录音转成文字；录音不存。

模型接口出错时 502，照实说「这会儿认不出 / 听不清」，店长手动填。
"""

import json
import logging
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..ai import asr, vision
from ..ai.asr import AUDIO_SUFFIXES
from ..ai.client import AiError
from ..models.merchant import MerchantUser
from ..models.storage import StoredFile
from ..rules.shop import CHAT_IMAGE_NOTE_MAX, CHAT_PHOTO_MAX_MB, PRODUCT_CATEGORY_MAX, PRODUCT_NAME_MAX, VOICE_MAX_MB
from . import photos

SERVICE = "shop"
logger = logging.getLogger(__name__)

PRODUCT_PROMPT = (
    "这是一家社区小店的店长拍的一件商品。只回一行 JSON，不要别的字："
    '{"name": "商品名，看包装、价签上写的，看不出就写常见叫法，20 字以内", '
    '"category": "分类，如 饮料、零食、面点、蔬菜、水果、日用品，看不出写空字符串", '
    '"price_yuan": 价签上看得到的价格数字，看不到写 null}'
)
CHAT_IMAGE_PROMPT = (
    "社区小店的店长把这张图发给 AI 店长。用 2～4 句话说图里有什么，和开店有关的写细："
    "商品和价格、小票或报表上的数、评价截图里的原话、海报上的字。看不清的不猜，不要加建议。"
)


def uploader_of(user: MerchantUser) -> str:
    return f"merchant:{user.id}"


def _image_bytes(data: bytes) -> bytes:
    if not data:
        raise HTTPException(400, "没收到图片")
    if len(data) > CHAT_PHOTO_MAX_MB * 1024 * 1024:
        raise HTTPException(400, f"图片不能超过 {CHAT_PHOTO_MAX_MB} MB")
    return data


def _look(http: httpx.Client, db: Session, data: bytes, prompt: str, caller: str) -> str:
    """看图模型看一张图（写到临时文件再交给 vision.describe）。"""
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "photo.jpg"
        path.write_bytes(data)
        try:
            return vision.describe(http, db, path, prompt, caller=caller).text.strip()
        except (AiError, httpx.HTTPError) as e:
            logger.error("看图失败（%s）：%s", caller, e)
            raise HTTPException(502, "这会儿看不了图，请稍后再试") from e


@dataclass
class Guess:
    name: str
    category: str
    price_fen: int | None


def parse_guess(text: str) -> Guess:
    """模型回复 → 商品名、分类、价格。不是要的格式就当没认出（名字空着让店长填）。"""
    match = re.search(r"\{.*\}", text, re.S)
    try:
        data = json.loads(match.group(0)) if match else {}
    except json.JSONDecodeError:
        data = {}
    if not isinstance(data, dict):
        data = {}
    price = data.get("price_yuan")
    try:
        fen = round(float(price) * 100) if price not in (None, "") else None
    except (TypeError, ValueError):
        fen = None
    return Guess(
        str(data.get("name") or "").strip()[:PRODUCT_NAME_MAX],
        str(data.get("category") or "").strip()[:PRODUCT_CATEGORY_MAX],
        fen if fen and fen > 0 else None,
    )


def save_photo(db: Session, user: MerchantUser, data: bytes, name: str) -> photos.Photo:
    """商品照片压成大图、缩略图存进桶（不提交）。"""
    return photos.from_bytes(db, SERVICE, _image_bytes(data), name or "商品.jpg", uploader_of(user))


def recognize_product(http: httpx.Client, db: Session, data: bytes) -> Guess:
    return parse_guess(_look(http, db, _image_bytes(data), PRODUCT_PROMPT, "shop-product"))


def describe_for_chat(http: httpx.Client, db: Session, data: bytes) -> str:
    return _look(http, db, _image_bytes(data), CHAT_IMAGE_PROMPT, "shop-chat")[:CHAT_IMAGE_NOTE_MAX]


def own_photo(db: Session, user: MerchantUser, photo_id: int, thumb_id: int) -> tuple[StoredFile, StoredFile]:
    """店长自己拍的商品照片（大图、缩略图）：要是这个账号在 hys-shop 存的，别人的、别的服务的 404。"""
    files = [db.get(StoredFile, i) for i in (photo_id, thumb_id)]
    if any(f is None or f.service != SERVICE or f.uploader != uploader_of(user) for f in files):
        raise HTTPException(404, "没有这张照片，请重新拍")
    return files[0], files[1]


def transcribe(http: httpx.Client, db: Session, data: bytes, filename: str) -> str:
    """一段语音 → 文字。"""
    if not data:
        raise HTTPException(400, "没收到录音")
    if len(data) > VOICE_MAX_MB * 1024 * 1024:
        raise HTTPException(400, f"一段语音不能超过 {VOICE_MAX_MB} MB，说短一点")
    suffix = Path(filename or "").suffix.lower() or ".webm"
    if suffix not in AUDIO_SUFFIXES:
        raise HTTPException(400, f"不支持的录音格式：{suffix}")
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / f"voice{suffix}"
        path.write_bytes(data)
        try:
            text = asr.transcribe(http, db, path, caller="shop-voice").text.strip()
        except (AiError, httpx.HTTPError, ValueError) as e:
            logger.error("语音识别失败：%s", e)
            raise HTTPException(502, "这会儿听不清，请打字或稍后再试") from e
    if not text:
        raise HTTPException(422, "没听清说了什么，再说一遍")
    return text
