"""社区招聘 · 居民端（A，D-136、D-148，居民端目录 services/jobs/）：填 / 拍简历、AI 简历优化、社区发布的岗位、
投递与社区跟进、求职意向登记、模拟面试；另有社区工作人员发布 / 下架岗位、推进投递、给登记了意向的居民推荐岗位的接口
（/api/career/staff/...，运营端界面以后做，D-148）。

居民只能看、改自己的简历、优化记录、投递、意向和面试，别人的接口上和不存在一样返回 404。
"""

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..ai import vision
from ..db import get_db
from ..deps import current_resident, require
from ..models.career import (
    CareerApplication,
    CareerIntent,
    CareerInterview,
    CareerJob,
    CareerResume,
    CareerReview,
)
from ..models.enterprise import Enterprise
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import career as rules
from ..serial.career import application_out, intent_out, interview_out, job_out, resume_out, review_out
from ..services import career as svc
from ..services.resident_points import charge
from ..services.writing import chat, ocr_photo
from ..timeutil import iso, utcnow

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
    if not config.DASHSCOPE_API_KEY:
        raise HTTPException(503, f"{what}暂时不能用，请直接打字")


def _resume(db: Session, me: Resident) -> CareerResume | None:
    return db.scalar(select(CareerResume).where(CareerResume.resident_id == me.id))


@router.get("/meta")
def meta(_: Resident = Depends(current_resident)):
    return {
        "categories": rules.CATEGORIES,
        "publisher_kinds": rules.PUBLISHER_KINDS,
        "work_types": rules.WORK_TYPES,
        "application_status": rules.APPLICATION_STATUS,
        "intent_times": rules.INTENT_TIMES,
        "intent_ranges": rules.INTENT_RANGES,
        "wish_max": rules.WISH_MAX,
        "note_max": rules.NOTE_MAX,
        "contact": rules.CONTACT_TEXT,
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
    if not vision.available():
        raise HTTPException(503, "拍照识别暂时不能用，请直接打字")
    return {"text": ocr_photo(db, photo.file.read(), photo.filename or "", CALLER)[: rules.RESUME_MAX]}


class ReviewIn(BaseModel):
    target: str = Field("", max_length=rules.TARGET_MAX)


@router.post("/resume/review")
async def review(
    request: Request,
    response: Response,
    body: ReviewIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    r = _resume(db, me)
    if not r or not r.content:
        raise HTTPException(400, "先填好简历再优化")
    _need_llm()
    with charge(request, response, me, "resume"):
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


def _visible():
    """居民能看到的岗位：开着的；写字楼企业的岗位企业还得在用。"""
    return (
        select(CareerJob, Enterprise)
        .outerjoin(Enterprise, CareerJob.enterprise_id == Enterprise.id)
        .where(CareerJob.open.is_(True), (CareerJob.enterprise_id.is_(None)) | Enterprise.active.is_(True))
    )


@router.get("/jobs")
def jobs(
    kind: str = Query("", description="来源：rules.PUBLISHER_KINDS 的键；空是全部"),
    work_type: str = Query("", description="用工类型：rules.WORK_TYPES 的键；空是全部"),
    category: str = Query("", description="岗位分类；空是全部"),
    q: str = Query("", max_length=20, description="搜岗位名或发布方"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """另给各来源有几个岗位（kinds，不受来源筛选影响），首页的来源格子上显示。"""
    stmt = _visible()
    if work_type:
        stmt = stmt.where(CareerJob.work_type == work_type)
    if category:
        stmt = stmt.where(CareerJob.category == category)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(CareerJob.title.like(like) | CareerJob.publisher.like(like))
    rows = db.execute(stmt.order_by(CareerJob.created_at.desc(), CareerJob.id.desc())).all()
    kinds = dict.fromkeys(rules.PUBLISHER_KINDS, 0)
    for j, _ in rows:
        kinds[j.publisher_kind] = kinds.get(j.publisher_kind, 0) + 1
    if kind:
        rows = [(j, e) for j, e in rows if j.publisher_kind == kind]
    applied = _applied(db, me)
    return {"items": [job_out(j, e, applied.get(j.id)) for j, e in rows], "kinds": kinds}


def _job(db: Session, job_id: int) -> tuple[CareerJob, Enterprise | None]:
    row = db.execute(_visible().where(CareerJob.id == job_id)).first() if job_id else None
    if not row:
        raise HTTPException(404, "没有这个岗位，可能已经招满下架了")
    return row[0], row[1]


@router.get("/jobs/{job_id}")
def job(job_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    j, e = _job(db, job_id)
    return job_out(j, e, _applied(db, me).get(j.id), full=True)


class ApplyIn(BaseModel):
    note: str = Field("", max_length=rules.NOTE_MAX)


def _step(a: CareerApplication, status: str, note: str = "") -> None:
    a.status, a.updated_at = status, utcnow()
    a.steps = [*(a.steps or []), {"status": status, "at": iso(a.updated_at), "note": note}]


@router.post("/jobs/{job_id}/apply")
def apply(job_id: int, body: ApplyIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """全职要先写好简历；兼职、零工、志愿没有简历时留一句话介绍自己也能报名。"""
    j, _ = _job(db, job_id)
    if j.id in _applied(db, me):
        raise HTTPException(409, "已经投过这个岗位了")
    r = _resume(db, me)
    resume = r.content if r else ""
    note = body.note.strip()
    if not resume and j.work_type in rules.RESUME_REQUIRED:
        raise HTTPException(400, "全职岗位要先写好简历再投递")
    if not resume and not note:
        raise HTTPException(400, "没有简历的话，留一句话介绍一下自己吧")
    a = CareerApplication(job_id=j.id, resident_id=me.id, resume=resume, note=note)
    _step(a, "submitted")
    db.add(a)
    db.commit()
    return application_out(a, j)


@router.get("/applications")
def applications(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.execute(
        select(CareerApplication, CareerJob)
        .join(CareerJob, CareerApplication.job_id == CareerJob.id)
        .where(CareerApplication.resident_id == me.id)
        .order_by(CareerApplication.updated_at.desc(), CareerApplication.id.desc())
    ).all()
    return {"items": [application_out(a, j) for a, j in rows]}


# ---- 求职意向登记 ----


def _intent(db: Session, resident_id: int) -> CareerIntent | None:
    return db.scalar(select(CareerIntent).where(CareerIntent.resident_id == resident_id))


def _intent_jobs(db: Session, me: Resident, it: CareerIntent | None) -> dict:
    ids = [p["job_id"] for p in (it.pushed if it else [])]
    if not ids:
        return {}
    applied = _applied(db, me)
    rows = db.execute(_visible().where(CareerJob.id.in_(ids))).all()
    return {j.id: (j, applied.get(j.id)) for j, _ in rows}


@router.get("/intent")
def get_intent(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    it = _intent(db, me.id)
    return intent_out(it, _intent_jobs(db, me, it))


class IntentIn(BaseModel):
    wish: str = Field(..., max_length=rules.WISH_MAX)
    work_types: list[str] = []
    times: list[str] = []
    reach: str = ""
    note: str = Field("", max_length=rules.NOTE_MAX)


@router.put("/intent")
def save_intent(body: IntentIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """登记或修改求职意向；改了就重新算「在找」。社区推荐过的岗位留着。"""
    wish = body.wish.strip()
    if not wish:
        raise HTTPException(400, "说说想找什么活吧")
    if any(w not in rules.WORK_TYPES for w in body.work_types):
        raise HTTPException(400, "用工类型不对")
    if any(t not in rules.INTENT_TIMES for t in body.times):
        raise HTTPException(400, "有空的时间不对")
    if body.reach and body.reach not in rules.INTENT_RANGES:
        raise HTTPException(400, "离家远近不对")
    it = _intent(db, me.id) or CareerIntent(resident_id=me.id, pushed=[])
    it.wish, it.work_types, it.times = wish, list(dict.fromkeys(body.work_types)), list(dict.fromkeys(body.times))
    it.reach, it.note, it.active, it.updated_at = body.reach, body.note.strip(), True, utcnow()
    db.add(it)
    db.commit()
    return intent_out(it, _intent_jobs(db, me, it))


@router.post("/intent/close")
def close_intent(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """找到活了或不想找了：社区不再推荐，登记的内容留着，下次改一改就能重新登记。"""
    it = _intent(db, me.id)
    if not it:
        raise HTTPException(404, "还没有登记过求职意向")
    it.active, it.updated_at = False, utcnow()
    db.commit()
    return intent_out(it, _intent_jobs(db, me, it))


# ---- 社区工作人员：发布 / 下架岗位、推进投递、给登记了意向的居民推荐（运营端界面以后做） ----

staff_ok = require(*rules.STAFF_ROLES)


class JobIn(BaseModel):
    publisher_kind: str
    publisher: str = Field(..., min_length=1, max_length=40)
    enterprise_id: int | None = None
    title: str = Field(..., min_length=1, max_length=40)
    category: str
    work_type: str
    salary_min: int | None = Field(None, ge=0)
    salary_max: int | None = Field(None, ge=0)
    salary_unit: str = "月"
    headcount: int = Field(1, ge=1, le=999)
    place: str = Field("", max_length=60)
    distance: str = Field("", max_length=20)
    schedule: str = Field("", max_length=60)
    education: str = "不限"
    experience: str = Field("不限", max_length=20)
    tags: list[str] = Field([], max_length=6)
    description: str = Field("", max_length=2000)
    requirements: str = Field("", max_length=2000)


@router.get("/staff/jobs")
def staff_jobs(db: Session = Depends(get_db), _: Staff = Depends(staff_ok)):
    """全部岗位（含下架的），每个岗位有几个投递。"""
    rows = db.execute(
        select(CareerJob, Enterprise)
        .outerjoin(Enterprise, CareerJob.enterprise_id == Enterprise.id)
        .order_by(CareerJob.id.desc())
    ).all()
    counts: dict[int, int] = {}
    for a in db.scalars(select(CareerApplication)):
        counts[a.job_id] = counts.get(a.job_id, 0) + 1
    return {"items": [job_out(j, e, full=True) | {"applications": counts.get(j.id, 0)} for j, e in rows]}


@router.post("/staff/jobs")
def publish_job(body: JobIn, db: Session = Depends(get_db), me: Staff = Depends(staff_ok)):
    """社区发布岗位：发布的人就是核实的人，岗位直接标「社区核实」。"""
    if body.publisher_kind not in rules.PUBLISHER_KINDS:
        raise HTTPException(400, "岗位来源不对")
    if body.work_type not in rules.WORK_TYPES:
        raise HTTPException(400, "用工类型不对")
    if body.category not in rules.CATEGORIES:
        raise HTTPException(400, "岗位分类不对")
    if body.salary_unit not in rules.SALARY_UNITS:
        raise HTTPException(400, "薪资单位不对")
    if body.education not in rules.EDUCATIONS:
        raise HTTPException(400, "学历要求不对")
    if body.salary_min and body.salary_max and body.salary_min > body.salary_max:
        raise HTTPException(400, "最低薪资不能比最高的还高")
    ent = None
    if body.publisher_kind == "enterprise":
        ent = db.get(Enterprise, body.enterprise_id) if body.enterprise_id else None
        if not ent or not ent.active:
            raise HTTPException(400, "写字楼企业的岗位要选一家在用的企业")
    now = utcnow()
    j = CareerJob(
        **body.model_dump(exclude={"enterprise_id"}),
        enterprise_id=ent.id if ent else None,
        verified=True,
        verifier=me.name,
        verified_at=now,
        staff_id=me.id,
        created_at=now,
    )
    db.add(j)
    db.commit()
    return job_out(j, ent, full=True)


def _staff_job(db: Session, job_id: int) -> CareerJob:
    j = db.get(CareerJob, job_id)
    if not j:
        raise HTTPException(404, "没有这个岗位")
    return j


@router.post("/staff/jobs/{job_id}/close")
def close_job(job_id: int, db: Session = Depends(get_db), _: Staff = Depends(staff_ok)):
    """下架：招满了或用人方不要了，居民端就看不到了；已经投了的投递照常跟进。"""
    j = _staff_job(db, job_id)
    j.open = False
    db.commit()
    return job_out(j, db.get(Enterprise, j.enterprise_id) if j.enterprise_id else None, full=True)


@router.post("/staff/jobs/{job_id}/open")
def reopen_job(job_id: int, db: Session = Depends(get_db), _: Staff = Depends(staff_ok)):
    j = _staff_job(db, job_id)
    j.open = True
    db.commit()
    return job_out(j, db.get(Enterprise, j.enterprise_id) if j.enterprise_id else None, full=True)


@router.get("/staff/applications")
def staff_applications(
    status: str = Query("", description="只看某个状态；空是全部"),
    db: Session = Depends(get_db),
    _: Staff = Depends(staff_ok),
):
    stmt = select(CareerApplication, CareerJob).join(CareerJob, CareerApplication.job_id == CareerJob.id)
    if status:
        stmt = stmt.where(CareerApplication.status == status)
    rows = db.execute(stmt.order_by(CareerApplication.id.desc())).all()
    return {"items": [application_out(a, j, staff_view=True) for a, j in rows]}


class StepIn(BaseModel):
    status: str
    note: str = Field("", max_length=rules.NOTE_MAX, description="给居民的话：约在哪天哪里面试、为什么没成")


@router.post("/staff/applications/{application_id}/status")
def push_application(application_id: int, body: StepIn, db: Session = Depends(get_db), _: Staff = Depends(staff_ok)):
    """社区招聘专员推进投递：已投递 → 社区已转给用人方 → 约面试 → 录用；哪一步都可以标未录用。"""
    a = db.get(CareerApplication, application_id)
    if not a:
        raise HTTPException(404, "没有这条投递")
    if body.status not in rules.APPLICATION_NEXT[a.status]:
        raise HTTPException(400, f"「{rules.APPLICATION_STATUS[a.status]}」之后不能改成这个状态")
    _step(a, body.status, body.note.strip())
    db.commit()
    return application_out(a, db.get(CareerJob, a.job_id), staff_view=True)


@router.get("/staff/intents")
def staff_intents(db: Session = Depends(get_db), _: Staff = Depends(staff_ok)):
    """在找活的居民登记（不找了的不列）。"""
    rows = db.execute(
        select(CareerIntent, Resident)
        .join(Resident, CareerIntent.resident_id == Resident.id)
        .where(CareerIntent.active.is_(True))
        .order_by(CareerIntent.updated_at.desc())
    ).all()
    return {"items": [intent_out(it) | {"resident": {"id": r.id, "name": r.name}} for it, r in rows]}


class PushIn(BaseModel):
    job_id: int
    note: str = Field("", max_length=rules.NOTE_MAX)


@router.post("/staff/intents/{intent_id}/push")
def push_job(intent_id: int, body: PushIn, db: Session = Depends(get_db), _: Staff = Depends(staff_ok)):
    """把一个岗位推荐给登记了意向的居民，居民在「求职意向」页的「社区推荐给您的」里看到。"""
    it = db.get(CareerIntent, intent_id)
    if not it or not it.active:
        raise HTTPException(404, "没有这条在找活的登记")
    j, _e = _job(db, body.job_id)
    if any(p["job_id"] == j.id for p in it.pushed or []):
        raise HTTPException(409, "这个岗位已经推荐过了")
    if len(it.pushed or []) >= rules.INTENT_PUSH_MAX:
        raise HTTPException(400, f"最多推荐 {rules.INTENT_PUSH_MAX} 个岗位")
    it.pushed = [*(it.pushed or []), {"job_id": j.id, "at": iso(utcnow()), "note": body.note.strip()}]
    db.commit()
    return {"ok": True, "pushed": len(it.pushed)}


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
