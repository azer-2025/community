"""求职 · 居民端（A，D-136，居民端目录 services/jobs/）：填 / 拍简历、AI 简历优化、写字楼企业的岗位、投递、模拟面试。

只能看、改自己的简历、优化记录、投递和面试，别人的接口上和不存在一样返回 404。企业端处理投递以后做（D-136）。
"""

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..db import get_db
from ..deps import current_resident
from ..models.career import CareerApplication, CareerInterview, CareerJob, CareerResume, CareerReview
from ..models.enterprise import Enterprise
from ..models.houses import Resident
from ..rules import career as rules
from ..serial.career import application_out, interview_out, job_out, resume_out, review_out
from ..services import career as svc
from ..services.writing import chat, ocr_photo
from ..timeutil import utcnow

router = APIRouter(prefix="/api/career", tags=["求职"])
CALLER = "career"
LLM_TIMEOUT = 90
REVIEWS_KEEP = 20


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _need_llm() -> None:
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "AI 求职助手暂时不能用，请稍后再试")


def _need_bailian(what: str) -> None:
    if not (config.AI_API_KEY or config.DASHSCOPE_API_KEY):
        raise HTTPException(503, f"{what}暂时不能用，请直接打字")


def _resume(db: Session, me: Resident) -> CareerResume | None:
    return db.scalar(select(CareerResume).where(CareerResume.resident_id == me.id))


@router.get("/meta")
def meta(_: Resident = Depends(current_resident)):
    return {
        "categories": rules.CATEGORIES,
        "application_status": rules.APPLICATION_STATUS,
        "questions": rules.INTERVIEW_QUESTIONS,
        "score_max": rules.SCORE_MAX,
        "resume_max": rules.RESUME_MAX,
        "answer_max": rules.ANSWER_MAX,
    }


# ---- 简历 ----


@router.get("/resume")
def get_resume(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return resume_out(_resume(db, me))


class ResumeIn(BaseModel):
    content: str


@router.put("/resume")
def save_resume(body: ResumeIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    content = body.content.strip()
    if len(content) > rules.RESUME_MAX:
        raise HTTPException(400, f"简历最多 {rules.RESUME_MAX} 个字")
    r = _resume(db, me) or CareerResume(resident_id=me.id)
    r.content, r.updated_at = content, utcnow()
    db.add(r)
    db.commit()
    return resume_out(r)


@router.post("/resume/ocr")
def resume_ocr(photo: UploadFile = File(...), me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """拍纸质简历：返回认出的文字，居民核对改好再保存。照片不保存。"""
    _need_bailian("拍照识别")
    return {"text": ocr_photo(db, photo.file.read(), photo.filename or "", CALLER)[: rules.RESUME_MAX]}


class ReviewIn(BaseModel):
    target: str = Field("", max_length=rules.TARGET_MAX)


@router.post("/resume/review")
async def review(body: ReviewIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    r = _resume(db, me)
    if not r or not r.content:
        raise HTTPException(400, "先填好简历再优化")
    _need_llm()
    reply, _ = await chat(db, _complete, CALLER, svc.review_messages(r.content, body.target.strip()))
    try:
        got = svc.parse_review(reply)
    except ValueError as e:
        raise HTTPException(502, "这次没分析出来，请再试一次") from e
    rv = CareerReview(resident_id=me.id, target=body.target.strip(), original=r.content, **got)
    db.add(rv)
    db.commit()
    return review_out(rv)


@router.get("/reviews")
def reviews(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(CareerReview)
        .where(CareerReview.resident_id == me.id)
        .order_by(CareerReview.id.desc())
        .limit(REVIEWS_KEEP)
    )
    return {"items": [review_out(r, full=False) for r in rows]}


def _review(db: Session, me: Resident, review_id: int) -> CareerReview:
    rv = db.get(CareerReview, review_id)
    if not rv or rv.resident_id != me.id:
        raise HTTPException(404, "没有这次优化记录")
    return rv


@router.get("/reviews/{review_id}")
def get_review(review_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return review_out(_review(db, me, review_id))


@router.post("/reviews/{review_id}/adopt")
def adopt(review_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """用改写版替换现在的简历（居民之后还能改）。"""
    rv = _review(db, me, review_id)
    if not rv.rewritten:
        raise HTTPException(400, "这次没有改写版本")
    r = _resume(db, me) or CareerResume(resident_id=me.id)
    r.content, r.updated_at = rv.rewritten, utcnow()
    rv.adopted = True
    db.add(r)
    db.commit()
    return resume_out(r)


# ---- 岗位与投递 ----


def _applied(db: Session, me: Resident) -> dict[int, CareerApplication]:
    rows = db.scalars(select(CareerApplication).where(CareerApplication.resident_id == me.id))
    return {a.job_id: a for a in rows}


@router.get("/jobs")
def jobs(
    category: str = Query("", description="岗位分类；空是全部"),
    q: str = Query("", max_length=20, description="搜岗位名或企业名"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    stmt = (
        select(CareerJob, Enterprise)
        .join(Enterprise, CareerJob.enterprise_id == Enterprise.id)
        .where(CareerJob.open.is_(True), Enterprise.active.is_(True))
    )
    if category:
        stmt = stmt.where(CareerJob.category == category)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(CareerJob.title.like(like) | Enterprise.name.like(like))
    applied = _applied(db, me)
    rows = db.execute(stmt.order_by(CareerJob.id.desc())).all()
    return {"items": [job_out(j, e, applied.get(j.id)) for j, e in rows]}


def _job(db: Session, job_id: int) -> tuple[CareerJob, Enterprise]:
    job = db.get(CareerJob, job_id)
    ent = db.get(Enterprise, job.enterprise_id) if job else None
    if not job or not ent or not ent.active:
        raise HTTPException(404, "没有这个岗位")
    return job, ent


@router.get("/jobs/{job_id}")
def job(job_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    j, e = _job(db, job_id)
    return job_out(j, e, _applied(db, me).get(j.id), full=True)


class ApplyIn(BaseModel):
    note: str = Field("", max_length=rules.NOTE_MAX)


@router.post("/jobs/{job_id}/apply")
def apply(job_id: int, body: ApplyIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    j, e = _job(db, job_id)
    if not j.open:
        raise HTTPException(400, "这个岗位已经招满了")
    if j.id in _applied(db, me):
        raise HTTPException(409, "已经投过这个岗位了")
    r = _resume(db, me)
    if not r or not r.content:
        raise HTTPException(400, "先填好简历再投递")
    a = CareerApplication(job_id=j.id, resident_id=me.id, resume=r.content, note=body.note.strip())
    db.add(a)
    db.commit()
    return application_out(a, j, e)


@router.get("/applications")
def applications(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.execute(
        select(CareerApplication, CareerJob, Enterprise)
        .join(CareerJob, CareerApplication.job_id == CareerJob.id)
        .join(Enterprise, CareerJob.enterprise_id == Enterprise.id)
        .where(CareerApplication.resident_id == me.id)
        .order_by(CareerApplication.id.desc())
    ).all()
    return {"items": [application_out(a, j, e) for a, j, e in rows]}


# ---- 模拟面试 ----


class InterviewIn(BaseModel):
    job_id: int | None = None
    title: str = Field("", max_length=rules.TARGET_MAX, description="不选岗位时自己写想面的岗位")


def _interview(db: Session, me: Resident, interview_id: int) -> CareerInterview:
    iv = db.get(CareerInterview, interview_id)
    if not iv or iv.resident_id != me.id:
        raise HTTPException(404, "没有这场面试")
    return iv


def _brief(db: Session, iv: CareerInterview) -> str:
    return svc.job_brief(db.get(CareerJob, iv.job_id) if iv.job_id else None, iv.title)


@router.post("/interviews")
async def start_interview(body: InterviewIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    job_ = _job(db, body.job_id)[0] if body.job_id else None
    title = job_.title if job_ else body.title.strip()
    if not title:
        raise HTTPException(400, "选一个岗位，或者写上想面试的岗位")
    _need_llm()
    r = _resume(db, me)
    reply, _ = await chat(
        db, _complete, CALLER, svc.questions_messages(svc.job_brief(job_, title), r.content if r else "")
    )
    try:
        questions = svc.parse_questions(reply)
    except ValueError as e:
        raise HTTPException(502, "面试官还没准备好题目，请再试一次") from e
    turns = [
        {"question": q, "answer": "", "voice": False, "score": None, "comment": "", "better": ""} for q in questions
    ]
    iv = CareerInterview(resident_id=me.id, job_id=job_.id if job_ else None, title=title, turns=turns)
    db.add(iv)
    db.commit()
    return interview_out(iv)


class AnswerIn(BaseModel):
    answer: str
    voice: bool = False


@router.post("/interviews/{interview_id}/answer")
async def answer(
    interview_id: int, body: AnswerIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """回答当前这道题：AI 点评；最后一题答完再给总评。"""
    iv = _interview(db, me, interview_id)
    if iv.finished_at:
        raise HTTPException(400, "这场面试已经结束了")
    text = body.answer.strip()
    if not text:
        raise HTTPException(400, "说点什么再提交吧")
    if len(text) > rules.ANSWER_MAX:
        raise HTTPException(400, f"回答最多 {rules.ANSWER_MAX} 个字")
    _need_llm()
    turns = [dict(t) for t in iv.turns]
    k = next(i for i, t in enumerate(turns) if not t["answer"])
    brief = _brief(db, iv)
    reply, _ = await chat(db, _complete, CALLER, svc.answer_messages(brief, turns[k]["question"], text))
    try:
        got = svc.parse_answer(reply)
    except ValueError as e:
        raise HTTPException(502, "面试官没反应过来，请再提交一次") from e
    turns[k] |= {"answer": text, "voice": body.voice, **got}
    if k == len(turns) - 1:
        reply, _ = await chat(db, _complete, CALLER, svc.summary_messages(brief, turns))
        try:
            iv.score, iv.summary = svc.parse_summary(reply, turns)
        except ValueError as e:
            raise HTTPException(502, "总评没写出来，请再提交一次") from e
        iv.finished_at = utcnow()
    iv.turns = turns
    db.commit()
    return interview_out(iv)


@router.post("/interviews/{interview_id}/voice")
def voice(
    interview_id: int,
    audio: UploadFile = File(...),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """语音回答转文字（不直接提交）：居民看过、改好再交。录音不保存。"""
    iv = _interview(db, me, interview_id)
    if iv.finished_at:
        raise HTTPException(400, "这场面试已经结束了")
    _need_bailian("语音回答")
    return {"text": svc.transcribe(db, audio.file.read(), audio.filename or "", CALLER)}


@router.get("/interviews")
def interviews(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(CareerInterview)
        .where(CareerInterview.resident_id == me.id)
        .order_by(CareerInterview.id.desc())
        .limit(rules.INTERVIEWS_KEEP)
    )
    return {"items": [interview_out(iv, full=False) for iv in rows]}


@router.get("/interviews/{interview_id}")
def get_interview(interview_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return interview_out(_interview(db, me, interview_id))
