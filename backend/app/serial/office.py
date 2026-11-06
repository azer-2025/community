from ..models.office import DONE, STATUS_NAMES, Meeting, MeetingSentence
from ..models.storage import StoredFile
from ..services.office import BUCKET, duration_text, paragraphs
from ..storage import client
from ..timeutil import cn_iso

AUDIO_LINK_EXPIRES = 3 * 3600  # 边听边看转写，一场会听下来链接也还有效


def meeting_out(m: Meeting, f: StoredFile) -> dict:
    return {
        "id": m.id,
        "title": m.title,
        "status": m.status,
        "status_text": STATUS_NAMES[m.status],
        "error": m.error,
        "filename": f.filename,
        "size": f.size,
        "speakers": m.speakers,
        "seconds": m.seconds,
        "duration": duration_text(m.seconds) if m.seconds is not None else None,
        "created_at": cn_iso(m.created_at),
        "done_at": cn_iso(m.done_at),
    }


def meeting_detail(m: Meeting, f: StoredFile, sentences: list[MeetingSentence]) -> dict:
    """会议详情：转写好的按段给（同一个人连着说的合成一段），带转码后音频的临时链接，可以边听边看。"""
    out = meeting_out(m, f)
    out["audio"] = client.temp_link(BUCKET, m.audio_key, AUDIO_LINK_EXPIRES) if m.audio_key else None
    out["paragraphs"] = paragraphs(sentences) if m.status == DONE else []
    out["speaker_count"] = len({s.speaker for s in sentences if s.speaker is not None})
    return out
