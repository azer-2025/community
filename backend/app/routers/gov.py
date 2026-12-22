"""社区治理（A，D-147，docs/rules/gov.md）：居民端接口用居民会话令牌，工作人员接口（/api/gov/staff/...）用后台账号令牌。

随手拍报事（AI 判断分类、提交、我报的、大家报的、我也遇到了）；社区公告（读通知与活动的 notice 表，置顶）；
政策问答（按关键字找惠民政策 + AI 回答）；志愿服务（活动、报名、取消、我的志愿时长和徽章）。
工作人员：受理、处理、办结报事（可带办结照片），置顶公告，发志愿活动、看报名、标没到。运营端界面待做（D-147）。
"""

import json
from datetime import UTC, datetime

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..agent import resident as resident_agent
from ..db import get_db
from ..deps import current_resident, require
from ..models.gov import GovReport
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import gov as rules
from ..serial.gov import (
    notice_out,
    policy_card,
    question_out,
    report_detail,
    reports_out,
    volunteer_out,
)
from ..services import gov as svc
from ..services.storage import start_upload
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/gov", tags=["社区治理"])
handlers = require(*rules.HANDLER_ROLES)
LLM_TIMEOUT = 60
AI_OFF = "AI 暂时不能用"


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


@router.get("/meta")
def meta(me: Resident = Depends(current_resident)):
    return {
        "categories": rules.CATEGORIES,
        "statuses": rules.STATUSES,
        "buildings": svc.buildings(),
        "my_building": svc.building_of(me),
        "places": list(rules.PLACES),
        "limits": {
            "text_min": rules.TEXT_MIN,
            "text": rules.TEXT_MAX,
            "place": rules.PLACE_MAX,
            "photos": rules.PHOTOS_MAX,
            "question": rules.QUESTION_MAX,
        },
        "accept_within_hours": rules.ACCEPT_WITHIN_HOURS,
        "volunteer_kinds": rules.VOLUNTEER_KINDS,
        "levels": [{"name": n, "hours": h} for h, n in rules.LEVELS],
        "quick_questions": list(rules.QUICK_QUESTIONS),
        "disclaimer": rules.DISCLAIMER,
        "cancel_before_hours": rules.CANCEL_BEFORE_HOURS,
        "ai": bool(config.DEEPSEEK_API_KEY),
    }


@router.get("/home")
def home(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """社区治理首页：最新公告两条（置顶的在前）、正在招募的志愿活动、我报的事还有几件没办完、我的志愿时长。"""
    now, pins = utcnow(), svc.pinned_ids(db)
    notices = svc.notices(db)[: rules.HOME_NOTICES]
    open_acts = svc.activities(db)
    counts = svc.signed_counts(db, [v.id for v in open_acts])
    recruiting = [v for v in open_acts if counts.get(v.id, 0) < v.need][: rules.HOME_VOLUNTEER]
    mine = svc.my_signups(db, me, [v.id for v in recruiting])
    reports = svc.mine(db, me)
    return {
        "notices": [notice_out(n, pins, now) for n in notices],
        "volunteers": [volunteer_out(v, counts.get(v.id, 0), mine.get(v.id)) for v in recruiting],
        "reports_open": sum(1 for r in reports if r.status in rules.OPEN_STATUSES),
        "reports_total": len(reports),
        "volunteer_hours": sum(v.hours for v, _ in svc.attended(db, me)),
    }


# ---- 随手拍报事 ----


class ClassifyIn(BaseModel):
    text: str = Field(max_length=500)


@router.post("/reports/classify")
async def classify(body: ClassifyIn, me: Resident = Depends(current_resident)):
    """AI 从一句话里判断分类（几秒），只是建议，居民可以改。AI 不可用时返回 503，页面让居民自己选。"""
    svc.check_text(body.text)
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, f"{AI_OFF}，请自己选个分类")
    try:
        category = await svc.classify(_complete, body.text)
    except (svc.ModelError, httpx.HTTPError) as e:
        raise HTTPException(502, "AI 这次没判断出来，请自己选个分类") from e
    return {"category": category, "category_name": rules.CATEGORIES[category]}


class ReportBody(BaseModel):
    text: str = Field(max_length=500)
    category: str
    near: str = Field(max_length=20, description="几栋附近（「3栋」）或常用地点（rules.PLACES）")
    place: str = Field("", max_length=60)
    public: bool = True
    category_by: str = Field("resident", description="ai：用了 AI 判断的分类；resident：自己选的")
    photo_file_ids: list[int] = Field(default_factory=list, description="居民端拍照组件传好的 file_id")


@router.post("/reports")
def submit(body: ReportBody, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    data = svc.ReportIn(
        text=body.text,
        category=body.category,
        near=body.near,
        place=body.place,
        public=body.public,
        category_by=body.category_by,
    )
    report = svc.submit(db, me, data, body.photo_file_ids)
    return report_detail(db, report, me.id, False)


@router.get("/reports/mine")
def my_reports(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return reports_out(db, svc.mine(db, me), me.id)


@router.get("/reports/public")
def public_reports(
    category: str = "", near: str = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """大家报的：公开的报事，只显示报事人住几栋。"""
    rows = svc.public_list(db, category, near)
    return reports_out(db, rows, me.id, svc.metoo_ids(db, me, [r.id for r in rows]))


@router.get("/reports/{report_id}")
def get_report(report_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    report = svc.report_for(db, me, report_id)
    return report_detail(db, report, me.id, report.id in svc.metoo_ids(db, me, [report.id]))


@router.post("/reports/{report_id}/metoo")
def metoo(report_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我也遇到了：+1（再点一次没变化）。"""
    r = svc.metoo(db, me, report_id, True)
    return {"metoo": True, "metoo_count": r.metoo_count}


@router.delete("/reports/{report_id}/metoo")
def un_metoo(report_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    r = svc.metoo(db, me, report_id, False)
    return {"metoo": False, "metoo_count": r.metoo_count}


# ---- 社区公告 ----


@router.get("/notices")
def list_notices(kind: str = "notice", me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """kind=notice 公告（置顶的在前）、kind=activity 社区活动。只读通知与活动里已发布的。"""
    now, pins = utcnow(), svc.pinned_ids(db)
    return [notice_out(n, pins, now) for n in svc.notices(db, kind)]


@router.get("/notices/{notice_id}")
def get_notice(notice_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return notice_out(svc.notice_of(db, notice_id), svc.pinned_ids(db), utcnow(), detail=True)


# ---- 政策问答 ----


class AskIn(BaseModel):
    question: str = Field(max_length=1000)


@router.post("/policy/ask")
async def ask(
    body: AskIn,
    authorization: str = Header(default=""),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """一句话问政策（十几秒）：按关键字找惠民政策，AI 结合这几条回答。
    AI 不可用或没答上来时不报 5xx：回答为空、ai_error 写明原因，照样列出按关键字找到的政策。"""
    svc.check_question(body.question)
    # 先走智能体（D-247）：提示词由 agents/policy-helper/prompt.md 维护，和评测同一份；
    # 网关不通 / 没配模型时退回原来的单轮实现，居民不会因此用不了
    agent_text = None
    if config.DEEPSEEK_API_KEY:
        token = authorization.partition(" ")[2]
        async with httpx.AsyncClient(timeout=60) as http:
            reply = await resident_agent.ask_resident("policy-helper", body.question, resident_token=token, http=http)
        agent_text = reply.text.strip() if reply and reply.text.strip() else None

    if agent_text:

        async def _prepared(messages, tools):
            return {"content": json.dumps({"answer": agent_text}, ensure_ascii=False)}

        complete = _prepared
    else:
        complete = _complete if config.DEEPSEEK_API_KEY else None
    row, policies = await svc.ask(complete, db, me, body.question, "" if complete else AI_OFF)
    return question_out(row, policies)


@router.get("/policy/questions")
def list_questions(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = svc.questions(db, me)
    found = svc.policies_by_code(db, {c for q in rows for c in q.codes})
    return [question_out(q, [found[c] for c in q.codes if c in found]) for q in rows]


@router.get("/policy/search")
def search(q: str = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """按关键字找政策（不用 AI）。"""
    if not q.strip():
        raise HTTPException(400, "先写要找什么")
    return [policy_card(p) for p in svc.search_policies(db, q)]


# ---- 志愿服务 ----


def _volunteers(db: Session, me: Resident, rows: list) -> list[dict]:
    ids = [v.id for v in rows]
    counts, mine = svc.signed_counts(db, ids), svc.my_signups(db, me, ids)
    return [volunteer_out(v, counts.get(v.id, 0), mine.get(v.id)) for v in rows]


@router.get("/volunteer/activities")
def list_activities(scope: str = "open", me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """scope=open 招募中（还没开始的，按开始时间），scope=past 已结束的。"""
    return _volunteers(db, me, svc.activities(db, scope))


@router.get("/volunteer/activities/{volunteer_id}")
def get_activity(volunteer_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    v = svc.activity_of(db, volunteer_id)
    counts, mine = svc.signed_counts(db, [v.id]), svc.my_signups(db, me, [v.id])
    return volunteer_out(v, counts.get(v.id, 0), mine.get(v.id), detail=True)


@router.post("/volunteer/activities/{volunteer_id}/signup")
def signup(volunteer_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.signup(db, me, volunteer_id)
    return get_activity(volunteer_id, me, db)


@router.delete("/volunteer/activities/{volunteer_id}/signup")
def cancel(volunteer_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.cancel_signup(db, me, volunteer_id)
    return get_activity(volunteer_id, me, db)


@router.get("/volunteer/me")
def my_volunteer(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我的志愿：累计时长、次数、等级、徽章、参加记录、报了还没开始的。"""
    done = svc.attended(db, me)
    hours = round(sum(v.hours for v, _ in done), 1)
    signed = svc.my_signups(db, me)
    upcoming = [v for v in svc.activities(db) if v.id in signed and signed[v.id].cancelled_at is None]
    return {
        "hours": hours,
        "times": len(done),
        "level": svc.level_of(hours),
        "badges": svc.badges_of([v for v, _ in done]),
        "records": [
            {
                "id": v.id,
                "title": v.title,
                "kind": v.kind,
                "kind_name": rules.VOLUNTEER_KINDS[v.kind],
                "place": v.place,
                "start_at": iso(v.start_at),
                "hours": v.hours,
            }
            for v, _ in done
        ],
        "upcoming": _volunteers(db, me, upcoming),
    }


# ---- 工作人员：处理报事、置顶公告、志愿活动 ----


class StaffUploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/staff/uploads")
def staff_upload(body: StaffUploadIn, staff: Staff = Depends(handlers), db: Session = Depends(get_db)):
    """申请直传一张办结照片（docs/storage.md「前端直传」），办结时带上 id。"""
    return start_upload(db, svc.SERVICE, body.filename, body.content_type, body.size, svc.staff_uploader(staff))


report_handlers = require(*rules.HANDLER_ROLES, "duty", "supervisor")


@router.get("/staff/handlers")
def candidates(_: Staff = Depends(report_handlers), db: Session = Depends(get_db)):
    return [
        dict(id=x.id, name=x.name, role=x.role)
        for x in db.scalars(
            select(Staff).where(Staff.active, Staff.role.in_((*rules.HANDLER_ROLES, "duty", "supervisor")))
        )
    ]


@router.get("/staff/reports")
def staff_reports(status: str = "", staff: Staff = Depends(report_handlers), db: Session = Depends(get_db)):
    """全部报事（带报事人名字、门牌、手机号），可按状态筛。"""
    rows = svc.staff_reports(db, status)
    out = reports_out(db, rows, -1)
    for item, r in zip(out, rows, strict=True):
        who = db.get(Resident, r.resident_id)
        item["assignee_id"] = r.assignee_id
        item["reporter"] = {"name": who.name, "phone": who.phone, "house": svc.house_label(db, who)} if who else None
    return out


@router.get("/staff/reports/{report_id}")
def staff_report(report_id: int, staff: Staff = Depends(report_handlers), db: Session = Depends(get_db)):
    report = db.get(GovReport, report_id)
    if report is None:
        raise HTTPException(404, "没有这条报事")
    return report_detail(db, report, -1, False)


class StepIn(BaseModel):
    assignee_id: int | None = None
    note: str = Field("", max_length=400)
    photo_file_ids: list[int] = Field(default_factory=list, description="办结照片（/staff/uploads 传好的 id）")


def _step(to: str):
    def handler(report_id: int, body: StepIn, staff: Staff = Depends(report_handlers), db: Session = Depends(get_db)):
        report = svc.advance(db, staff, report_id, to, body.note, body.photo_file_ids, body.assignee_id)
        return report_detail(db, report, -1, False)

    return handler


router.post("/staff/reports/{report_id}/accept", name="gov_staff_accept", summary="受理报事")(_step("accepted"))
router.post("/staff/reports/{report_id}/process", name="gov_staff_process", summary="开始处理报事")(_step("processing"))
router.post(
    "/staff/reports/{report_id}/finish", name="gov_staff_finish", summary="办结报事（要写处理说明，可带办结照片）"
)(_step("done"))


@router.post("/staff/notices/{notice_id}/pin")
def pin(notice_id: int, staff: Staff = Depends(handlers), db: Session = Depends(get_db)):
    svc.pin(db, staff, notice_id, True)
    return {"pinned": True}


@router.delete("/staff/notices/{notice_id}/pin")
def unpin(notice_id: int, staff: Staff = Depends(handlers), db: Session = Depends(get_db)):
    svc.pin(db, staff, notice_id, False)
    return {"pinned": False}


class VolunteerBody(BaseModel):
    title: str = Field(max_length=40)
    kind: str
    place: str = Field(max_length=60)
    start_at: datetime
    end_at: datetime
    need: int
    hours: float
    intro: str = Field("", max_length=2000)
    organizer: str = Field("", max_length=30)
    contact: str = Field("", max_length=30)


def _naive_utc(value: datetime) -> datetime:
    return value.astimezone(UTC).replace(tzinfo=None) if value.tzinfo else value


@router.post("/staff/volunteer/activities")
def add_activity(body: VolunteerBody, staff: Staff = Depends(handlers), db: Session = Depends(get_db)):
    data = body.model_dump()
    data["start_at"], data["end_at"] = _naive_utc(body.start_at), _naive_utc(body.end_at)
    v = svc.add_activity(db, svc.VolunteerIn(**data))
    return volunteer_out(v, 0, None, detail=True)


@router.get("/staff/volunteer/activities/{volunteer_id}/signups")
def activity_signups(volunteer_id: int, staff: Staff = Depends(handlers), db: Session = Depends(get_db)):
    return [
        {"id": s.id, "name": r.name, "phone": r.phone, "house": svc.house_label(db, r), "absent": s.absent}
        for s, r in svc.signups_of(db, volunteer_id)
    ]


class AbsentIn(BaseModel):
    absent: bool = True


@router.post("/staff/volunteer/signups/{signup_id}/absent")
def mark_absent(signup_id: int, body: AbsentIn, staff: Staff = Depends(handlers), db: Session = Depends(get_db)):
    """标「没到」：活动结束后不记志愿时长。"""
    s = svc.mark_absent(db, signup_id, body.absent)
    return {"id": s.id, "absent": s.absent}
