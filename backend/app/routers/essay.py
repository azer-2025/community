"""作文批改（D-135，docs/rules/kids_learning.md「作文批改」）。

孩子（儿童令牌，/api/essay/kids/*）：拍作文（多页直传 → 认字，孩子核对）或直接输入 → 提交批改（后台做，页面轮询）→
逐段点评、错别字病句、总评和分数档、参考范文；批改记录。儿童模式、时长锁定、内容安全照成长伙伴（services/study.py）。
家长（居民令牌，/api/essay/children/*）：儿童档案里登记的家长看孩子的批改记录。
"""

import logging
import tempfile
from pathlib import Path

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..ai import client as ai
from ..ai import vision
from ..db import get_db
from ..deps import current_resident
from ..models.essay import EssayReview
from ..models.houses import Resident
from ..models.study import KidsSession
from ..rules.kids_learning import (
    ESSAY_BANDS,
    ESSAY_GRADES,
    ESSAY_PAGES_MAX,
    ESSAY_PHOTO_MAX_MB,
    ESSAY_TEXT_MAX,
    ESSAY_TEXT_MIN,
    ESSAY_TITLE_MAX,
    TOO_SHORT_TEXT,
)
from ..serial.essay import correction_out, review_out
from ..services import essay, study
from ..services.storage import finish_upload, start_upload
from ..storage import client as storage
from ..storage.buckets import BUCKETS

router = APIRouter(prefix="/api/essay", tags=["作文批改"])
logger = logging.getLogger(__name__)
LLM_TIMEOUT = 120


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _reviews(db: Session, child_id: int, limit: int = 30) -> list[EssayReview]:
    rows = list(
        db.scalars(
            select(EssayReview).where(EssayReview.child_id == child_id).order_by(EssayReview.id.desc()).limit(limit)
        )
    )
    essay.expire_stale(db, rows)
    return rows


# ---- 孩子（儿童令牌） ----


@router.get("/kids/home")
def kids_home(session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    child = session.child
    return {
        "nickname": child.nickname,
        "grade": child.grade,
        "grades": ESSAY_GRADES,
        "reviews": [review_out(r) for r in _reviews(db, child.id)],
        "limits": {
            "pages": ESSAY_PAGES_MAX,
            "photo_mb": ESSAY_PHOTO_MAX_MB,
            "text_min": ESSAY_TEXT_MIN,
            "text_max": ESSAY_TEXT_MAX,
            "title_max": ESSAY_TITLE_MAX,
        },
        "bands": ESSAY_BANDS,
    }


def _uploader(session: KidsSession) -> str:
    return f"child:{session.child_id}"


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/kids/uploads")
def create_upload(body: UploadIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """申请直传一页作文照片（10 MB 以内的图片）。"""
    return start_upload(db, "essay", body.filename, body.content_type, body.size, _uploader(session))


class OcrIn(BaseModel):
    file_ids: list[int] = Field(description="按页的顺序，直传完成后提交")


@router.post("/kids/ocr")
def ocr(body: OcrIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """认出几页作文的字，按页拼好给孩子核对、改认错的字。照片认完（不管成没成）就删，不保存。每页要几秒。"""
    if not 1 <= len(body.file_ids) <= ESSAY_PAGES_MAX:
        raise HTTPException(400, f"一次拍 1～{ESSAY_PAGES_MAX} 页")
    if not vision.available():
        raise HTTPException(503, "认字功能暂时不能用，可以直接把作文打进来")
    study.require_open(db, session.child, study.clock())
    files = [finish_upload(db, i, _uploader(session), "essay") for i in body.file_ids]
    texts = []
    try:
        with tempfile.TemporaryDirectory() as tmp, ai.new_http() as http:
            for n, f in enumerate(files, 1):
                path = Path(tmp) / f"page{n}{Path(f.filename).suffix or '.jpg'}"
                path.write_bytes(storage.read(BUCKETS["essay"], f.key))
                try:
                    texts.append(essay.ocr_page(http, db, path, caller=f"essay:{session.child_id}"))
                except (ai.AiError, httpx.HTTPError) as e:
                    raise HTTPException(502, "认字的服务暂时连不上，请稍后再试，或者直接把作文打进来") from e
    finally:
        for f in files:
            storage.delete(BUCKETS["essay"], f.key)
            db.delete(f)
        db.commit()
    text = "\n".join(t for t in texts if t).strip()
    if not text:
        raise HTTPException(422, "没认出字来，拍清楚一点再试试")
    return {"text": study.mask(text)[:ESSAY_TEXT_MAX], "pages": len(files)}


class EssayIn(BaseModel):
    title: str
    grade: str
    text: str
    source: str = Field("text", description="photo 拍的 / text 输入的")


@router.post("/kids/essays")
def submit(
    body: EssayIn,
    tasks: BackgroundTasks,
    session: KidsSession = Depends(study.current_kids),
    db: Session = Depends(get_db),
):
    """交一篇作文批改：在后台批，页面轮询 GET /kids/essays/{id}。"""
    title = body.title.strip()
    text = study.mask(body.text.strip())
    if not 1 <= len(title) <= ESSAY_TITLE_MAX:
        raise HTTPException(400, f"作文题目写 1～{ESSAY_TITLE_MAX} 个字")
    if body.grade not in ESSAY_GRADES:
        raise HTTPException(400, "请选择年级")
    size = essay.text_size(text)
    if size < ESSAY_TEXT_MIN:
        raise HTTPException(400, TOO_SHORT_TEXT)
    if size > ESSAY_TEXT_MAX:
        raise HTTPException(400, f"作文最多 {ESSAY_TEXT_MAX} 字")
    study.require_open(db, session.child, study.clock())
    study.check_input(db, session.child_id, f"{title}\n{text}")
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "作文批改暂时不能用，请稍后再试")
    row = EssayReview(
        child_id=session.child_id,
        grade=body.grade,
        title=title,
        text=text,
        source="photo" if body.source == "photo" else "text",
    )
    db.add(row)
    db.commit()
    tasks.add_task(essay.run, row.id, _complete)
    return review_out(row, full=True)


def _mine(db: Session, session: KidsSession, review_id: int) -> EssayReview:
    r = db.get(EssayReview, review_id)
    if not r or r.child_id != session.child_id:
        raise HTTPException(404, "没有这篇作文")
    return r


@router.get("/kids/essays/{review_id}")
def kids_essay(review_id: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    r = _mine(db, session, review_id)
    essay.expire_stale(db, [r])
    return review_out(r, full=True)


@router.post("/kids/essays/{review_id}/retry")
def retry(
    review_id: int,
    tasks: BackgroundTasks,
    session: KidsSession = Depends(study.current_kids),
    db: Session = Depends(get_db),
):
    """批改失败了，重新批。"""
    r = _mine(db, session, review_id)
    if r.status != "failed":
        raise HTTPException(400, "这篇作文没有批改失败")
    study.require_open(db, session.child, study.clock())
    r.status, r.error = "queued", ""
    db.commit()
    tasks.add_task(essay.run, r.id, _complete)
    return review_out(r, full=True)


@router.put("/kids/essays/{review_id}/corrections/{index}")
def save_correction(
    review_id: int, index: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)
):
    """收藏一条已完成的作文批改，同一条重复请求返回原记录。"""
    return correction_out(essay.save_correction(db, _mine(db, session, review_id), index))


@router.put("/kids/corrections/{correction_id}/reviewed")
def review_correction(
    correction_id: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)
):
    return correction_out(essay.review_correction(db, session.child_id, correction_id))


def _correction_page(response: Response, db: Session, child_id: int, before: int | None) -> dict:
    response.headers["Cache-Control"] = "private, no-store"
    rows, cursor = essay.corrections_page(db, child_id, before)
    return {"items": [correction_out(row) for row in rows], "next": cursor}


@router.get("/kids/corrections")
def kids_corrections(
    response: Response,
    before: int | None = Query(None, ge=1),
    session: KidsSession = Depends(study.current_kids),
    db: Session = Depends(get_db),
):
    return _correction_page(response, db, session.child_id, before)


# ---- 家长（居民令牌） ----


@router.get("/children/{child_id}/essays")
def parent_essays(child_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    child = study.child_of(db, me, child_id)
    rows = _reviews(db, child.id, 50)
    return {
        "child": {"id": child.id, "nickname": child.nickname, "grade": child.grade},
        "reviews": [review_out(r) for r in rows],
    }


@router.get("/children/{child_id}/essays/{review_id}")
def parent_essay(
    child_id: int, review_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    child = study.child_of(db, me, child_id)
    r = db.get(EssayReview, review_id)
    if not r or r.child_id != child.id:
        raise HTTPException(404, "没有这篇作文")
    return review_out(r, full=True)


@router.get("/children/{child_id}/corrections")
def parent_corrections(
    child_id: int,
    response: Response,
    before: int | None = Query(None, ge=1),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    child = study.child_of(db, me, child_id)
    return _correction_page(response, db, child.id, before)
