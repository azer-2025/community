"""录音文件转文字（A1-45）：百炼 paraformer-v2。

录音文件识别只收网址，所以本地文件先传到百炼临时存储（oss://，48 小时有效）；正式环境改成对象存储的地址（A1-49 起）。
提交异步任务 → 轮询 → 下载识别结果 JSON。只按有人声的时长计费。
"""

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy.orm import Session

from . import client
from .pricing import ASR_MODEL, audio_cost

ASR_TIMEOUT, ASR_POLL = 1200.0, 5.0
AUDIO_SUFFIXES = {".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".amr", ".wma", ".mp4", ".webm"}


@dataclass
class Transcript:
    text: str
    sentences: list[dict[str, Any]]  # 每句 begin_time、end_time（毫秒）、text，开了区分说话人还有 speaker_id
    seconds: float  # 计费时长（有人声的部分）
    cost_yuan: float


def transcribe(
    http: httpx.Client,
    db: Session,
    audio: Path,
    *,
    speakers: int | None = None,
    diarize: bool = False,
    caller: str = "cli",
    timeout: float = ASR_TIMEOUT,
) -> Transcript:
    """录音文件 → 文字。diarize 区分说话人，speakers 再给人数（2 以上）更准；只对单声道录音有效。"""
    if audio.suffix.lower() not in AUDIO_SUFFIXES:
        raise ValueError(f"不支持的音频格式：{audio.name}")
    parameters: dict[str, Any] = {"language_hints": ["zh", "en"]}
    if diarize or speakers:
        parameters["diarization_enabled"] = True
    if speakers:
        parameters["speaker_count"] = speakers
    with client.metered(db, "asr", ASR_MODEL, caller) as usage:
        url = client.upload(http, ASR_MODEL, audio)
        body = {"model": ASR_MODEL, "input": {"file_urls": [url]}, "parameters": parameters}
        result = client.submit_and_wait(
            http, "/api/v1/services/audio/asr/transcription", body, timeout=timeout, interval=ASR_POLL, oss=True
        )
        usage.seconds = float(result["usage"]["duration"])
        usage.cost_yuan = audio_cost(ASR_MODEL, usage.seconds)
        file_result = result["output"]["results"][0]
        if file_result.get("subtask_status") != "SUCCEEDED":
            raise client.AiError(f"识别失败：{file_result.get('code')}: {file_result.get('message')}")
        data = json.loads(client.download(http, file_result["transcription_url"]))
    sentences = [s for t in data["transcripts"] for s in t.get("sentences", [])]
    text = "\n".join(t["text"] for t in data["transcripts"])
    return Transcript(text, sentences, usage.seconds, usage.cost_yuan)
