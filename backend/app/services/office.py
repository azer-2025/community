"""AI 办公助手 · 会议录音（A2-60、A2-61，规则见 docs/rules/office.md）。

流程：建会议并开分片上传 → 浏览器逐片直传 → 传完合并、核对 → 后台转码（ffmpeg，单声道 16 kHz）→ 转写
（paraformer-v2，区分说话人）→ 存句子。转码、转写在中台进程里的后台线程做，状态写在会议上，页面轮询；
服务重启时没做完的从 `resume_unfinished()` 接着做（转码好的音频已存进存储的，直接转写）。
"""

import logging
import math
import re
import subprocess
import tempfile
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import imageio_ffmpeg
from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .. import config
from ..ai import asr
from ..ai import client as ai_client
from ..db import SessionLocal
from ..models.enterprise import Member
from ..models.office import DONE, FAILED, TRANSCODING, TRANSCRIBING, UPLOADING, WORKING, Meeting, MeetingSentence
from ..models.storage import UPLOAD_DONE, UPLOAD_REJECTED, StoredFile
from ..rules import office as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow
from . import storage as uploads

logger = logging.getLogger(__name__)

SERVICE = "office"
BUCKET = BUCKETS[SERVICE]
PART_BYTES = rules.PART_MB * 1024 * 1024
LINK_SECONDS = rules.PART_LINK_MINUTES * 60
TRANSCODE_TIMEOUT = 1800  # 转码最多等这么久（4 小时的录音转码一般 1 分钟内）
AUDIO_TYPE = "audio/mpeg"  # 转码结果：MP3，体积小（1 小时约 14 MB），百炼收


def uploader_of(member: Member) -> str:
    return f"member:{member.id}"


def content_type_of(filename: str) -> str:
    """按扩展名认录音格式；浏览器报的类型不可靠（audio/x-m4a、audio/x-wav、空的都有）。"""
    kind = rules.AUDIO_TYPES.get(Path(filename).suffix.lower())
    if not kind:
        names = "、".join(name for _, name in rules.AUDIO_TYPES.values())
        raise HTTPException(400, f"只能上传{names}格式的录音")
    return kind[0]


def create(db: Session, member: Member, filename: str, size: int, title: str, speakers: int | None) -> Meeting:
    """建一个会议，开分片上传。标题不填用文件名（去掉扩展名）。"""
    if speakers is not None and not rules.SPEAKERS_MIN <= speakers <= rules.SPEAKERS_MAX:
        raise HTTPException(400, f"说话人数填 {rules.SPEAKERS_MIN}～{rules.SPEAKERS_MAX}，不确定就不填")
    title = (title.strip() or Path(filename).stem.strip() or "未命名会议")[: rules.TITLE_MAX]
    f = uploads.start_multipart(db, SERVICE, filename, content_type_of(filename), size, uploader_of(member))
    db.flush()
    meeting = Meeting(
        enterprise_id=member.enterprise_id, member_id=member.id, title=title, file_id=f.id, speakers=speakers
    )
    db.add(meeting)
    db.commit()
    return meeting


def get(db: Session, member: Member, meeting_id: int) -> Meeting:
    """只有上传的人自己能看（docs/rules/office.md「谁能看到」）。"""
    meeting = db.get(Meeting, meeting_id)
    if not meeting or meeting.member_id != member.id:
        raise HTTPException(404, "没有这个会议")
    return meeting


def upload_plan(db: Session, meeting: Meeting) -> dict:
    if meeting.status != UPLOADING:
        raise HTTPException(400, "录音已经传完了")
    return uploads.part_plan(db.get(StoredFile, meeting.file_id), PART_BYTES, LINK_SECONDS)


def finish_upload(db: Session, member: Member, meeting: Meeting) -> Meeting:
    """传完：合并分片、核对文件，然后排进后台转码、转写。重复调用不重复排队。"""
    if meeting.status != UPLOADING:
        return meeting
    try:
        uploads.finish_multipart(db, meeting.file_id, uploader_of(member), SERVICE, PART_BYTES)
    except HTTPException as e:
        # 文件不合格已被删掉的，会议记成失败（要重新上传）；没传完、存储连不上的，还是上传中，可以接着传
        if db.get(StoredFile, meeting.file_id).status == UPLOAD_REJECTED:
            meeting.status, meeting.error = FAILED, e.detail
            db.commit()
        raise
    meeting.status = TRANSCODING
    db.commit()
    enqueue(meeting.id)
    return meeting


def retry(db: Session, meeting: Meeting) -> Meeting:
    """失败了重来：录音已经传好的才能重试，转码好了的直接转写。"""
    if meeting.status != FAILED:
        raise HTTPException(400, "只有失败的会议能重试")
    if db.get(StoredFile, meeting.file_id).status != UPLOAD_DONE:
        raise HTTPException(400, "录音没有传成功，请重新上传")
    meeting.status = TRANSCRIBING if meeting.audio_key else TRANSCODING
    meeting.error = ""
    db.commit()
    enqueue(meeting.id)
    return meeting


# ---- 后台处理 ----

_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="office")


def _submit(meeting_id: int) -> None:
    _pool.submit(process, meeting_id)


enqueue: Callable[[int], None] = _submit  # 测试里换成直接调用 process


def resume_unfinished() -> int:
    """服务启动时调：上次没处理完（转码中、转写中）的会议接着做。返回个数。"""
    with SessionLocal() as db:
        ids = db.scalars(select(Meeting.id).where(Meeting.status.in_(WORKING))).all()
    for meeting_id in ids:
        enqueue(meeting_id)
    return len(ids)


class TranscodeError(RuntimeError):
    """ffmpeg 转不了：文件坏了、不是录音、没有声音。消息给人看。"""


TIME = re.compile(r"time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)")


def transcode(src: Path, out: Path) -> float:
    """任意录音 / 视频 → 单声道 16 kHz MP3（转写用）。返回时长（秒），从 ffmpeg 的进度输出里读最后的 time=。"""
    cmd = [
        imageio_ffmpeg.get_ffmpeg_exe(),
        *("-hide_banner", "-nostdin", "-y", "-i", str(src)),
        *("-vn", "-ac", "1", "-ar", str(rules.SAMPLE_RATE), "-c:a", "libmp3lame", "-b:a", "32k", str(out)),
    ]
    try:
        result = subprocess.run(
            cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=TRANSCODE_TIMEOUT
        )
    except subprocess.TimeoutExpired as e:
        raise TranscodeError("转码超时，录音可能太长或已损坏") from e
    times = TIME.findall(result.stderr)
    if result.returncode != 0 or not times or not out.is_file():
        logger.warning("ffmpeg 转码失败（%s）：%s", result.returncode, result.stderr[-500:])
        raise TranscodeError("录音转码失败，文件可能已损坏，或里面没有声音")
    hours, minutes, seconds = times[-1]
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds)


def process(meeting_id: int) -> None:
    """后台线程里跑：转码（还没转的话）→ 转写 → 存句子。出错把原因写在会议上，状态改成失败。"""
    with SessionLocal() as db:
        meeting = db.get(Meeting, meeting_id)
        if not meeting or meeting.status not in WORKING:
            return
        try:
            _process(db, meeting)
        except (TranscodeError, ai_client.AiError) as e:
            _fail(db, meeting, str(e))
        except httpx.HTTPError as e:
            logger.warning("会议 %s 转写时连不上百炼：%r", meeting_id, e)
            _fail(db, meeting, "连不上语音识别服务，请稍后重试")
        except Exception:
            logger.exception("会议 %s 处理出错", meeting_id)
            _fail(db, meeting, "处理出错，请重试；还不行请联系运营方")


def _fail(db: Session, meeting: Meeting, error: str) -> None:
    db.rollback()
    meeting.status, meeting.error = FAILED, error[:200]
    db.commit()


def _process(db: Session, meeting: Meeting) -> None:
    with tempfile.TemporaryDirectory(prefix="office-") as tmp:
        audio = Path(tmp) / "audio.mp3"
        if meeting.audio_key:
            storage.download(BUCKET, meeting.audio_key, audio)
        else:
            original = db.get(StoredFile, meeting.file_id)
            src = Path(tmp) / f"original{Path(original.filename).suffix.lower()}"
            storage.download(BUCKET, original.key, src)
            seconds = transcode(src, audio)
            src.unlink()
            if seconds > rules.MAX_HOURS * 3600:
                raise TranscodeError(f"录音有 {duration_text(seconds)}，超过了 {rules.MAX_HOURS} 小时，请剪短后再传")
            if seconds < 1:
                raise TranscodeError("录音不到 1 秒，里面没有能转写的内容")
            key = f"{original.key.rsplit('.', 1)[0]}_16k.mp3"
            storage.put_file(BUCKET, key, audio, AUDIO_TYPE)
            meeting.audio_key, meeting.seconds = key, seconds
            meeting.status = TRANSCRIBING
            db.commit()
        if not config.DASHSCOPE_API_KEY:
            raise TranscodeError("服务器没有配语音识别的密钥（DASHSCOPE_API_KEY），请联系运营方")
        with ai_client.new_http() as http:
            result = asr.transcribe(http, db, audio, speakers=meeting.speakers, diarize=True, caller=SERVICE)
    db.execute(delete(MeetingSentence).where(MeetingSentence.meeting_id == meeting.id))
    db.add_all(
        MeetingSentence(
            meeting_id=meeting.id,
            seq=i,
            begin_ms=int(s["begin_time"]),
            end_ms=int(s["end_time"]),
            speaker=s.get("speaker_id"),
            text=s["text"],
        )
        for i, s in enumerate(result.sentences)
    )
    meeting.cost_yuan = result.cost_yuan
    meeting.status, meeting.error, meeting.done_at = DONE, "", utcnow()
    db.commit()


# ---- 给页面看 ----


def duration_text(seconds: float) -> str:
    """1 小时 02 分、12 分 05 秒、45 秒。"""
    total = math.floor(seconds)
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    if hours:
        return f"{hours} 小时 {minutes:02d} 分"
    return f"{minutes} 分 {secs:02d} 秒" if minutes else f"{secs} 秒"


def clock(ms: int) -> str:
    """段落开始时间：00:03:12。"""
    hours, rest = divmod(ms // 1000, 3600)
    return f"{hours:02d}:{rest // 60:02d}:{rest % 60:02d}"


def paragraphs(sentences: list[MeetingSentence]) -> list[dict]:
    """同一个人连着说的几句合成一段；说话人从 0 编号，显示从 1 起。"""
    out: list[dict] = []
    for s in sentences:
        if out and out[-1]["speaker_id"] == s.speaker:
            out[-1]["text"] += s.text
            out[-1]["end_ms"] = s.end_ms
            continue
        out.append(
            {
                "speaker_id": s.speaker,
                "speaker": f"说话人 {s.speaker + 1}" if s.speaker is not None else "",
                "start": clock(s.begin_ms),
                "begin_ms": s.begin_ms,
                "end_ms": s.end_ms,
                "text": s.text,
            }
        )
    return out
