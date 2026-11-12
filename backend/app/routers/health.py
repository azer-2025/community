"""AI 问诊（A，D-102、D-122）。规则见 docs/rules/health.md。

居民端（居民会话令牌）：健康信息同意与撤回、症状自查、问诊记录、摘要、授权家庭医生看、转家庭医生、医生号源、预约、我的预约。
卫生服务中心工作台（后台 clinic 角色）：预约确认、改时间、取消、已就诊、摘要评价；家庭医生看签约居民授权的摘要、回复请求。
内部接口 `internal`（/api/internal/health，只认服务令牌）：健康 MCP（mcp/hys_health/，A3-49）查科室、查排班。
"""

import logging
from datetime import date

import httpx
from fastapi import APIRouter, Depends, Query
from fastapi.exceptions import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import config
from ..agent import health as agent
from ..db import get_db
from ..deps import current_resident, require
from ..models.health import HealthDoctor
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import health as rules
from ..serial.health import appointment_out, chat_out, doctor_out, referral_out
from ..services import health as health_service
from ..timeutil import cn_date, utcnow

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/health", tags=["AI 问诊"])
internal = APIRouter(prefix="/health", tags=["内部：AI 问诊"])
clinic = require("clinic")
TIMEOUT = httpx.Timeout(60.0, connect=10.0)
BUSY = "AI 问诊暂时不能用，请稍后再试；不舒服得厉害请直接拨打 120"


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=TIMEOUT)


def _model_ready() -> None:
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, BUSY)


def _upstream(e: httpx.HTTPError) -> HTTPException:
    detail = e.response.text[:300] if isinstance(e, httpx.HTTPStatusError) else str(e)
    logger.error("AI 问诊调用模型失败：%s %s", type(e).__name__, detail)
    return HTTPException(502, BUSY)


@router.get("/meta")
def meta():
    """页面要的固定文字：免责、分诊档次、科室、摘要各项、预约规则。"""
    return {
        "center": rules.CENTER,
        "page_disclaimer": rules.PAGE_DISCLAIMER,
        "disclaimer": rules.DISCLAIMER,
        "levels": rules.LEVELS,
        "depts": list(rules.DEPTS),
        "summary_fields": rules.SUMMARY_FIELDS,
        "statuses": rules.APPT_STATUS,
        "halves": rules.HALF_NAMES,
        "book_days": rules.BOOK_DAYS,
        "cancel_hours": int(rules.CANCEL_BEFORE.total_seconds() // 3600),
        "retention_days": rules.RETENTION_DAYS,
        "phone": rules.EMERGENCY_PHONE,
    }


# ---- 健康信息单独同意（A4-45）----


@router.get("/consent")
def consent(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return {
        "agreed": health_service.consented(db, me),
        "version": rules.CONSENT_VERSION,
        "items": list(rules.CONSENT_ITEMS),
    }


@router.post("/consent")
def agree(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """本人同意保存问诊对话。"""
    health_service.agree(db, me)
    return {"agreed": True, "version": rules.CONSENT_VERSION}


@router.delete("/consent")
def revoke(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """撤回同意：已保存的对话和摘要一起删。以后的问诊照样能用，只是不保存。"""
    return {"agreed": False, "deleted": health_service.revoke(db, me)}


# ---- 症状自查（A4-41、A5-43）----


class Turn(BaseModel):
    role: str
    text: str


class AskIn(BaseModel):
    text: str = Field(max_length=2000)
    chat_id: int | None = Field(None, description="接着哪次问；同意过保存的才有")
    history: list[Turn] = Field(default_factory=list, description="没同意保存时，页面带上前面的对话")


@router.post("/ask")
async def ask(body: AskIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """居民说一句，AI 回一句。危急症状直接返回拨 120 的提示，不问模型。"""
    if not agent.emergency_of(body.text):
        _model_ready()
    history = [t.model_dump() for t in body.history]
    try:
        async with _client() as http:
            return await health_service.ask(http, db, me, body.text, body.chat_id, history)
    except httpx.HTTPError as e:
        raise _upstream(e) from e


@router.get("/chats")
def list_chats(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """保存了的问诊记录（同意过才有）。"""
    return [chat_out(c) for c in health_service.chats(db, me)]


@router.get("/chats/{chat_id}")
def chat_detail(chat_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return chat_out(health_service.own_chat(db, me, chat_id), detail=True)


@router.delete("/chats/{chat_id}")
def delete_chat(chat_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    health_service.delete_chat(db, me, chat_id)
    return {"ok": True}


class SummaryIn(BaseModel):
    chat_id: int | None = None
    history: list[Turn] = Field(default_factory=list)


@router.post("/summary")
async def summary(body: SummaryIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """对话生成就诊摘要（A5-41）。保存了的对话摘要也存上。"""
    _model_ready()
    history = [t.model_dump() for t in body.history]
    try:
        async with _client() as http:
            data = await health_service.summary_of(http, db, me, body.chat_id, history)
    except httpx.HTTPError as e:
        raise _upstream(e) from e
    return {"summary": data, "fields": rules.SUMMARY_FIELDS, "label": "AI 生成"}


class ShareIn(BaseModel):
    shared: bool


@router.put("/chats/{chat_id}/share")
def share(chat_id: int, body: ShareIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """授权签约家庭医生看这次问诊的摘要（A5-40，默认关）。"""
    return chat_out(health_service.share(db, me, chat_id, body.shared), detail=True)


@router.get("/family-doctor")
def my_family_doctor(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    doctor = health_service.family_doctor(db, me)
    return {"doctor": doctor_out(doctor) if doctor else None}


class ReferralIn(BaseModel):
    question: str = Field(max_length=500)
    chat_id: int | None = None
    summary: dict | None = None


@router.post("/referrals")
def refer(body: ReferralIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """AI 拿不准时，请签约家庭医生看看（A5-43）。"""
    row = health_service.refer(db, me, body.question, body.summary, body.chat_id)
    return referral_out(row, db.get(HealthDoctor, row.doctor_id))


@router.get("/referrals")
def my_referrals(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return [referral_out(r, db.get(HealthDoctor, r.doctor_id)) for r in health_service.referrals_of(db, me)]


# ---- 医生、号源、预约（A4-42）----


@router.get("/people")
def people(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """能替谁预约：自己、同户成员、我是授权家属的老人。"""
    return [{"id": r.id, "name": r.name, "me": k == "me", "kind": k} for r, k in health_service.people(db, me)]


@router.get("/doctors")
def doctors(db: Session = Depends(get_db), _: Resident = Depends(current_resident)):
    return {
        "days": [d.isoformat() for d in health_service.book_days(utcnow())],
        "doctors": [doctor_out(d, health_service.shifts(db, d)) for d in health_service.doctors(db)],
    }


@router.get("/slots")
def slots(doctor_id: int, day: date, db: Session = Depends(get_db), _: Resident = Depends(current_resident)):
    doctor = health_service.doctor_of(db, doctor_id)
    return health_service.slots(db, doctor, day, utcnow())


class BookIn(BaseModel):
    resident_id: int | None = Field(None, description="给谁约，不填是自己")
    doctor_id: int
    day: date = Field(description="北京日期")
    at: str = Field(pattern=r"^\d\d:\d\d$", description="北京时间 HH:MM，时段开始")
    note: str = Field("", max_length=200)
    summary: dict | None = Field(None, description="随预约交给医生的问诊摘要（本人才能带）")


def _appt(db: Session, a, desk: bool = False) -> dict:
    return appointment_out(
        a, db.get(Resident, a.resident_id), db.get(HealthDoctor, a.doctor_id), db.get(Resident, a.booked_by), desk
    )


@router.post("/appointments")
def book(body: BookIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    patient = health_service.patient_of(db, me, body.resident_id)
    appt = health_service.book(db, me, patient, body.doctor_id, body.day, body.at, body.note, body.summary)
    return _appt(db, appt)


@router.get("/appointments")
def my_appointments(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return [_appt(db, a) for a in health_service.appointments(db, me)]


@router.post("/appointments/{appt_id}/cancel")
def cancel(appt_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return _appt(db, health_service.resident_cancel(db, me, appt_id))


class AnswerIn(BaseModel):
    accept: bool


@router.post("/appointments/{appt_id}/answer")
def answer(appt_id: int, body: AnswerIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """中心改了时间：同意或不同意（不同意就取消）。"""
    return _appt(db, health_service.resident_answer(db, me, appt_id, body.accept))


# ---- 卫生服务中心工作台（A4-43）----


@router.get("/desk/appointments")
def desk_list(
    status: str = Query("", description="rules.APPT_STATUS 的键，不填是全部"),
    day: date | None = Query(None),
    staff: Staff = Depends(clinic),
    db: Session = Depends(get_db),
):
    if status and status not in rules.APPT_STATUS:
        raise HTTPException(400, "没有这个状态")
    now = utcnow()
    items = []
    for a in health_service.desk_appointments(db, status, day):
        row = _appt(db, a, desk=True)
        row["overdue"] = health_service.overdue(a, now)
        items.append(row)
    return {
        "items": items,
        "counts": health_service.desk_counts(db),
        "statuses": rules.APPT_STATUS,
        "today": cn_date(now).isoformat(),
    }


@router.get("/desk/doctors")
def desk_doctors(staff: Staff = Depends(clinic), db: Session = Depends(get_db)):
    return {
        "days": [d.isoformat() for d in health_service.book_days(utcnow())],
        "doctors": [doctor_out(d, health_service.shifts(db, d)) for d in health_service.doctors(db)],
    }


@router.get("/desk/slots")
def desk_slots(
    doctor_id: int,
    day: date,
    exclude: int | None = None,
    staff: Staff = Depends(clinic),
    db: Session = Depends(get_db),
):
    return health_service.slots(db, health_service.doctor_of(db, doctor_id), day, utcnow(), exclude)


@router.post("/desk/appointments/{appt_id}/confirm")
def desk_confirm(appt_id: int, staff: Staff = Depends(clinic), db: Session = Depends(get_db)):
    return _appt(db, health_service.desk_confirm(db, staff, appt_id), desk=True)


class MoveIn(BaseModel):
    day: date
    at: str = Field(pattern=r"^\d\d:\d\d$")
    reason: str = Field(max_length=100)


@router.post("/desk/appointments/{appt_id}/move")
def desk_move(appt_id: int, body: MoveIn, staff: Staff = Depends(clinic), db: Session = Depends(get_db)):
    """改时间：居民同意才算数（D-102）。"""
    return _appt(db, health_service.desk_move(db, staff, appt_id, body.day, body.at, body.reason), desk=True)


class ReasonIn(BaseModel):
    reason: str = Field(max_length=100)


@router.post("/desk/appointments/{appt_id}/cancel")
def desk_cancel(appt_id: int, body: ReasonIn, staff: Staff = Depends(clinic), db: Session = Depends(get_db)):
    return _appt(db, health_service.desk_cancel(db, staff, appt_id, body.reason), desk=True)


@router.post("/desk/appointments/{appt_id}/done")
def desk_done(appt_id: int, staff: Staff = Depends(clinic), db: Session = Depends(get_db)):
    return _appt(db, health_service.desk_done(db, staff, appt_id), desk=True)


class ReviewIn(BaseModel):
    review: str = Field(description="ok 有用、bad 不准、空字符串清掉")


@router.post("/desk/appointments/{appt_id}/review")
def desk_review(appt_id: int, body: ReviewIn, staff: Staff = Depends(clinic), db: Session = Depends(get_db)):
    """医生评价随预约来的问诊摘要（A5-41「医生认可」靠它统计）。"""
    return _appt(db, health_service.desk_review(db, appt_id, body.review), desk=True)


# ---- 家庭医生（A5-40、A5-43）----


@router.get("/desk/family")
def desk_family(staff: Staff = Depends(clinic), db: Session = Depends(get_db)):
    """签约家庭医生看：签约居民、他们授权的问诊摘要（只有摘要，没有对话）、转来的请求。"""
    doctor = health_service.doctor_of_staff(db, staff)
    residents = {r.id: r for _, r in health_service.signed(db, doctor)}
    return {
        "doctor": doctor_out(doctor),
        "residents": [
            {"id": r.id, "name": r.name, "house": r.house.label, "signed_on": s.signed_on.isoformat()}
            for s, r in health_service.signed(db, doctor)
        ],
        "summaries": [
            {
                "chat_id": c.id,
                "resident": {"id": c.resident_id, "name": residents[c.resident_id].name},
                "title": c.title,
                "created_at": chat_out(c)["created_at"],
                "triage": c.triage,
                "summary": c.summary,
            }
            for c in health_service.shared_chats(db, doctor)
        ],
        "referrals": [
            referral_out(r, doctor, db.get(Resident, r.resident_id))
            for r in health_service.doctor_referrals(db, doctor)
        ],
        "fields": rules.SUMMARY_FIELDS,
    }


class ReplyIn(BaseModel):
    text: str = Field(max_length=500)


@router.post("/desk/referrals/{referral_id}/reply")
def desk_reply(referral_id: int, body: ReplyIn, staff: Staff = Depends(clinic), db: Session = Depends(get_db)):
    doctor = health_service.doctor_of_staff(db, staff)
    row = health_service.reply_referral(db, doctor, referral_id, body.text)
    return referral_out(row, doctor, db.get(Resident, row.resident_id))


# ---- 内部接口：健康 MCP（A3-49，docs/mcp-tools/health.md）----


@internal.get("/depts")
def internal_depts(db: Session = Depends(get_db)):
    return {
        "center": rules.CENTER,
        "depts": [
            {"dept": row["dept"], "doctors": [doctor_out(d) for d in row["doctors"]]}
            for row in health_service.depts(db)
        ],
    }


@internal.get("/schedule")
def internal_schedule(
    dept: str = "", doctor_id: int | None = None, day: date | None = None, db: Session = Depends(get_db)
):
    rows = health_service.schedule(db, utcnow(), dept, doctor_id, day)
    return {
        "center": rules.CENTER,
        "book_days": rules.BOOK_DAYS,
        "days": [
            {
                "day": r["day"].isoformat(),
                "weekday": r["weekday"],
                "doctors": [{**doctor_out(x["doctor"]), "halves": x["halves"]} for x in r["doctors"]],
            }
            for r in rows
        ],
    }
