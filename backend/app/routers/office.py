"""AI 办公助手 · 会议录音（A2-60、A2-61）：建会议并分片上传录音 → 后台转码、转写 → 看转写结果。

企业端成员令牌（deps.current_member）。规则见 docs/rules/office.md，流程见 app/services/office.py。
"""

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_member
from ..models.enterprise import Member
from ..models.office import Meeting, MeetingSentence
from ..models.storage import StoredFile
from ..rules import office as rules
from ..serial.office import meeting_detail, meeting_out
from ..services import office

router = APIRouter(prefix="/api/office", tags=["AI 办公助手"])


@router.get("/config")
def upload_config(member: Member = Depends(current_member)):
    """页面上传前要知道的：格式、上限、分片、同时传几片、说话人数范围。"""
    return {
        "types": {ext: name for ext, (_, name) in rules.AUDIO_TYPES.items()},
        "file_max_mb": rules.FILE_MAX_MB,
        "max_hours": rules.MAX_HOURS,
        "part_size": office.PART_BYTES,
        "parallel": rules.PARALLEL,
        "speakers": [rules.SPEAKERS_MIN, rules.SPEAKERS_MAX],
        "title_max": rules.TITLE_MAX,
    }


class MeetingIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    size: int
    title: str = Field("", max_length=200)
    speakers: int | None = None


def _out(db: Session, m: Meeting) -> dict:
    return meeting_out(m, db.get(StoredFile, m.file_id))


@router.post("/meetings")
def create_meeting(body: MeetingIn, db: Session = Depends(get_db), member: Member = Depends(current_member)):
    """建会议、开分片上传，返回会议和第一批分片上传链接。"""
    m = office.create(db, member, body.filename, body.size, body.title, body.speakers)
    return {"meeting": _out(db, m), "upload": office.upload_plan(db, m)}


@router.get("/meetings/{meeting_id}/upload")
def upload_plan(meeting_id: int, db: Session = Depends(get_db), member: Member = Depends(current_member)):
    """接着传：哪些分片已经传了，没传的重新给链接（链接过期、断网、关了页面后再打开都用它）。"""
    return office.upload_plan(db, office.get(db, member, meeting_id))


@router.post("/meetings/{meeting_id}/uploaded")
def uploaded(meeting_id: int, db: Session = Depends(get_db), member: Member = Depends(current_member)):
    """分片都传完了：合并、核对，排进后台转码、转写。"""
    return _out(db, office.finish_upload(db, member, office.get(db, member, meeting_id)))


@router.post("/meetings/{meeting_id}/retry")
def retry(meeting_id: int, db: Session = Depends(get_db), member: Member = Depends(current_member)):
    return _out(db, office.retry(db, office.get(db, member, meeting_id)))


@router.get("/meetings")
def list_meetings(
    limit: int = Query(50, ge=1, le=200), db: Session = Depends(get_db), member: Member = Depends(current_member)
):
    """自己上传的会议，新的在前。"""
    rows = db.execute(
        select(Meeting, StoredFile)
        .join(StoredFile, StoredFile.id == Meeting.file_id)
        .where(Meeting.member_id == member.id)
        .order_by(Meeting.created_at.desc(), Meeting.id.desc())
        .limit(limit)
    ).all()
    return [meeting_out(m, f) for m, f in rows]


@router.get("/meetings/{meeting_id}")
def get_meeting(meeting_id: int, db: Session = Depends(get_db), member: Member = Depends(current_member)):
    m = office.get(db, member, meeting_id)
    sentences = db.scalars(
        select(MeetingSentence).where(MeetingSentence.meeting_id == m.id).order_by(MeetingSentence.seq)
    ).all()
    return meeting_detail(m, db.get(StoredFile, m.file_id), list(sentences))
