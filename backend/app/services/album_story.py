"""Decode resident recordings and transcribe them through the existing ASR integration."""

import logging
import secrets
import subprocess
import tempfile
from pathlib import Path

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import config
from ..ai import asr, label
from ..ai import client as ai_client
from ..models.album_collection import AlbumCollection
from ..models.album_story import AlbumStory
from ..models.houses import Resident
from ..rules import album as album_rules
from ..rules.companion import AUDIO_SUFFIX
from ..storage import client
from ..storage.buckets import BUCKETS

BUCKET = BUCKETS["album_story"]
MAX_SECONDS = album_rules.STORY_MAX_SECONDS
MAX_STORIES_PER_PHOTO = album_rules.STORY_MAX_PER_PHOTO
TEXT_MAX = album_rules.STORY_TEXT_MAX
logger = logging.getLogger(__name__)


def normalize(data: bytes, content_type: str) -> bytes:
    suffix = AUDIO_SUFFIX.get(content_type.split(";")[0].strip().lower())
    if not suffix:
        raise HTTPException(415, "录音格式不支持")
    if not data or len(data) > BUCKET.max_bytes:
        raise HTTPException(400, f"请选择不超过 {album_rules.STORY_MAX_MB} MB 的录音")
    formats = {".webm": "matroska", ".m4a": "mov", ".ogg": "ogg", ".mp3": "mp3", ".wav": "wav"}
    with tempfile.TemporaryDirectory(prefix="album-story-") as directory:
        source = Path(directory) / f"voice{suffix}"
        source.write_bytes(data)
        try:
            result = subprocess.run(
                [
                    label.ffmpeg(),
                    "-nostdin",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-protocol_whitelist",
                    "file,pipe",
                    "-f",
                    formats[suffix],
                    "-i",
                    str(source),
                    "-map",
                    "0:a:0",
                    "-map_metadata",
                    "-1",
                    "-t",
                    str(MAX_SECONDS),
                    "-ac",
                    "1",
                    "-ar",
                    "16000",
                    "-b:a",
                    "64k",
                    "-f",
                    "mp3",
                    "pipe:1",
                ],
                capture_output=True,
                timeout=12,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise HTTPException(400, "录音无法读取，请重新录制") from exc
    if result.returncode or len(result.stdout) < 400:
        raise HTTPException(400, "没读到有效录音，请重新录制")
    return result.stdout


def read(story: AlbumStory) -> bytes:
    try:
        return client.read(BUCKET, story.audio_key)
    except (ClientError, BotoCoreError) as exc:
        raise HTTPException(503, "录音暂时无法读取，请稍后再试") from exc


def _delete_audio(key: str) -> None:
    try:
        client.delete(BUCKET, key)
    except (ClientError, BotoCoreError):
        logger.warning("无法删除相册录音对象 %s", key)


def create(db: Session, book: AlbumCollection, photo_id: int, me: Resident, audio: bytes) -> AlbumStory:
    existing = db.scalars(
        select(AlbumStory).where(AlbumStory.collection_id == book.id, AlbumStory.photo_id == photo_id)
    ).all()
    if any(story.resident_id == me.id for story in existing):
        raise HTTPException(409, "你已为这张照片录过故事")
    if len(existing) >= MAX_STORIES_PER_PHOTO:
        raise HTTPException(409, "这张照片的录音故事已满")

    key = f"{book.id}/{photo_id}/{secrets.token_hex(20)}.mp3"
    try:
        client.put_bytes(BUCKET, key, audio, "audio/mpeg")
    except (ClientError, BotoCoreError) as exc:
        raise HTTPException(503, "录音暂时无法保存，请稍后再试") from exc
    story = AlbumStory(collection_id=book.id, photo_id=photo_id, resident_id=me.id, narrator=me.name, audio_key=key)
    db.add(story)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        _delete_audio(key)
        raise HTTPException(409, "这张照片已有你的录音故事，请刷新") from exc
    except Exception:
        db.rollback()
        _delete_audio(key)
        raise
    return story


def transcribe(db: Session, story: AlbumStory) -> str:
    if not config.DASHSCOPE_API_KEY:
        raise HTTPException(503, "语音转写暂未开通，可以先手动写故事")
    audio = read(story)
    with tempfile.TemporaryDirectory(prefix="album-story-asr-") as directory:
        path = Path(directory) / "voice.mp3"
        path.write_bytes(audio)
        try:
            with ai_client.new_http() as http:
                text = asr.transcribe(http, db, path, caller="album_story", timeout=55).text.strip()
        except (ai_client.AiError, httpx.HTTPError, KeyError, ValueError) as exc:
            raise HTTPException(502, "暂时没能转写，可以重试或手动填写") from exc
    if not text:
        raise HTTPException(400, "没有识别到文字，可以手动填写")
    return text[:TEXT_MAX]


def delete(db: Session, story: AlbumStory) -> None:
    key = story.audio_key
    db.delete(story)
    db.commit()
    _delete_audio(key)


def purge_photo(db: Session, photo_id: int) -> None:
    for story in db.scalars(select(AlbumStory).where(AlbumStory.photo_id == photo_id)):
        _delete_audio(story.audio_key)
        db.delete(story)
