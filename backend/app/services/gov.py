"""社区治理（A，D-147，docs/rules/gov.md）：随手拍报事、社区公告、政策问答、志愿服务。

- 报事照片：居民用居民端统一的拍照组件传（POST /api/resident/uploads，报修照片桶），提交时中台读原图，
  转正、压成大图和缩略图存进 hys-gov（同邻里闲置的做法）；办结照片由工作人员用 /api/gov/staff/uploads 直传 hys-gov。
- AI 判断分类、政策问答用 DeepSeek（agent/llm.py），模型调用由路由传进来，测试里换成假的。
- 公告读「通知与活动」（B）的 notice 表，只读；置顶记在 gov_notice_pin。
- 政策问答先用惠民政策（B）的关键字检索找相关政策，再让模型结合这几条回答。
"""

import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timedelta

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.gov import (
    GovNoticePin,
    GovPolicyQuestion,
    GovReport,
    GovReportEvent,
    GovReportMetoo,
    GovReportPhoto,
    GovVolunteer,
    GovVolunteerSignup,
)
from ..models.houses import Building, House, Resident
from ..models.notices import Notice
from ..models.policy import Policy
from ..models.staff import Staff
from ..models.storage import StoredFile
from ..rules import gov as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow
from . import notify, photos
from . import policy as policy_service
from .storage import finish_upload

SERVICE = "gov"
UPLOAD_SERVICE = "tickets"  # 居民端统一的拍照组件传进报修照片桶（docs/resident-api.md「上传」）
Complete = Callable[[list[dict], list[dict]], Awaitable[dict]]


class ModelError(RuntimeError):
    """模型没按要求回。"""


def uploader_of(me: Resident) -> str:
    return f"resident:{me.id}"


def staff_uploader(staff: Staff) -> str:
    return f"staff:{staff.id}"


def building_of(me: Resident) -> str:
    house = me.house
    return house.building.name if house and house.building else ""


def buildings() -> list[str]:
    return [f"{n}栋" for n in range(1, rules.BUILDING_COUNT + 1)]


def _json(text: str, need: str) -> dict:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict) or not str(data.get(need) or "").strip():
        raise ModelError(f"模型没有按 JSON 回：{(text or '')[:200]}")
    return data


# ---- 报事：AI 判断分类 ----

CLASSIFY_SYSTEM = (
    "你帮社区居民给「小区公共区域的问题」分类。居民说一句话，你只回 JSON："
    '{"category": "分类键"}。分类键只能是：'
    + "、".join(f"{k}（{v}）" for k, v in rules.CATEGORIES.items())
    + "。拿不准的回 other。"
)


def check_text(text: str) -> str:
    text = text.strip()
    if not rules.TEXT_MIN <= len(text) <= rules.TEXT_MAX:
        raise HTTPException(400, f"一句话描述写 {rules.TEXT_MIN}～{rules.TEXT_MAX} 个字")
    return text


async def classify(complete: Complete, text: str) -> str:
    text = check_text(text)
    messages = [{"role": "system", "content": CLASSIFY_SYSTEM}, {"role": "user", "content": text}]
    data = _json((await complete(messages, [])).get("content") or "", "category")
    category = str(data["category"]).strip()
    if category not in rules.CATEGORIES:
        raise ModelError(f"模型回了不认识的分类：{category[:20]}")
    return category


# ---- 报事：提交、我报的、大家报的、我也遇到了 ----


@dataclass
class ReportIn:
    text: str
    category: str
    near: str
    place: str = ""
    public: bool = True
    category_by: str = "resident"


def _check(body: ReportIn) -> ReportIn:
    body.text, body.place, body.near = check_text(body.text), body.place.strip(), body.near.strip()
    if body.category not in rules.CATEGORIES:
        raise HTTPException(400, "选一个分类")
    if body.near not in buildings() and body.near not in rules.PLACES:
        raise HTTPException(400, "选一下在几栋附近或哪个地方")
    if len(body.place) > rules.PLACE_MAX:
        raise HTTPException(400, f"地点说明不超过 {rules.PLACE_MAX} 个字")
    if body.category_by not in ("ai", "resident"):
        body.category_by = "resident"
    return body


def _take_photos(db: Session, uploader: str, file_ids: list[int], service: str) -> list[photos.Photo]:
    if len(file_ids) > rules.PHOTOS_MAX:
        raise HTTPException(400, f"照片最多 {rules.PHOTOS_MAX} 张")
    if len(set(file_ids)) != len(file_ids):
        raise HTTPException(400, "同一张照片传了两次")
    out = []
    for fid in file_ids:
        f = finish_upload(db, fid, uploader, service)
        out.append(photos.from_bytes(db, SERVICE, storage.read(BUCKETS[service], f.key), f.filename, uploader))
    return out


def submit(db: Session, me: Resident, body: ReportIn, photo_file_ids: list[int]) -> GovReport:
    body = _check(body)
    now = utcnow()
    report = GovReport(
        resident_id=me.id,
        building=building_of(me),
        near=body.near,
        place=body.place,
        category=body.category,
        category_by=body.category_by,
        text=body.text,
        public=body.public,
        status="submitted",
        created_at=now,
        updated_at=now,
    )
    db.add(report)
    db.flush()
    for sort, p in enumerate(_take_photos(db, uploader_of(me), photo_file_ids, UPLOAD_SERVICE)):
        db.add(GovReportPhoto(report_id=report.id, file_id=p.large.id, thumb_id=p.thumb.id, sort=sort))
    db.add(GovReportEvent(report_id=report.id, status="submitted", note="", created_at=now))
    db.commit()
    return report


def mine(db: Session, me: Resident) -> list[GovReport]:
    stmt = select(GovReport).where(GovReport.resident_id == me.id).order_by(GovReport.id.desc())
    return list(db.scalars(stmt))


def public_list(db: Session, category: str = "", near: str = "") -> list[GovReport]:
    stmt = select(GovReport).where(GovReport.public)
    if category:
        stmt = stmt.where(GovReport.category == category)
    if near:
        stmt = stmt.where(GovReport.near == near)
    return list(db.scalars(stmt.order_by(GovReport.id.desc()).limit(rules.PUBLIC_LIST_MAX)))


def report_for(db: Session, me: Resident, report_id: int) -> GovReport:
    """自己的都能看；别人的只有公开的能看（看到的是脱敏的）。"""
    report = db.get(GovReport, report_id)
    if report is None or (report.resident_id != me.id and not report.public):
        raise HTTPException(404, "没有这条报事")
    return report


def metoo_ids(db: Session, me: Resident, report_ids: list[int]) -> set[int]:
    if not report_ids:
        return set()
    stmt = select(GovReportMetoo.report_id).where(
        GovReportMetoo.resident_id == me.id, GovReportMetoo.report_id.in_(report_ids)
    )
    return set(db.scalars(stmt))


def metoo(db: Session, me: Resident, report_id: int, on: bool) -> GovReport:
    report = report_for(db, me, report_id)
    if report.resident_id == me.id:
        raise HTTPException(400, "这是你自己报的")
    row = db.scalar(
        select(GovReportMetoo).where(GovReportMetoo.report_id == report.id, GovReportMetoo.resident_id == me.id)
    )
    if on and row is None:
        if report.status == "done":
            raise HTTPException(400, "这件事已经办结了")
        db.add(GovReportMetoo(report_id=report.id, resident_id=me.id))
        report.metoo_count += 1
    elif not on and row is not None:
        db.delete(row)
        report.metoo_count = max(report.metoo_count - 1, 0)
    db.commit()
    return report


def events(db: Session, report: GovReport) -> list[GovReportEvent]:
    stmt = select(GovReportEvent).where(GovReportEvent.report_id == report.id).order_by(GovReportEvent.id)
    return list(db.scalars(stmt))


def photo_rows(db: Session, report_ids: list[int]) -> dict[int, list[GovReportPhoto]]:
    out: dict[int, list[GovReportPhoto]] = {i: [] for i in report_ids}
    if not report_ids:
        return out
    stmt = select(GovReportPhoto).where(GovReportPhoto.report_id.in_(report_ids)).order_by(GovReportPhoto.sort)
    for p in db.scalars(stmt):
        out[p.report_id].append(p)
    return out


def photo_links(db: Session, rows: list[GovReportPhoto]) -> list[dict]:
    ids = [r.file_id for r in rows] + [r.thumb_id for r in rows]
    files = {f.id: f for f in db.scalars(select(StoredFile).where(StoredFile.id.in_(ids)))} if ids else {}
    bucket = BUCKETS[SERVICE]
    return [
        {
            "id": r.id,
            "url": storage.temp_link(bucket, files[r.file_id].key, photos.LINK_SECONDS),
            "thumb": storage.temp_link(bucket, files[r.thumb_id].key, photos.LINK_SECONDS),
        }
        for r in rows
    ]


# ---- 报事：工作人员受理、处理、办结 ----

STEP_TITLE = {
    "accepted": "你报的事已经受理",
    "processing": "你报的事正在处理",
    "done": "你报的事已经办结",
}


def staff_reports(db: Session, status: str = "") -> list[GovReport]:
    stmt = select(GovReport)
    if status:
        if status not in rules.STATUSES:
            raise HTTPException(400, f"状态只能是 {'、'.join(rules.STATUSES)}")
        stmt = stmt.where(GovReport.status == status)
    return list(db.scalars(stmt.order_by(GovReport.id.desc())))


def advance(
    db: Session,
    staff: Staff,
    report_id: int,
    to: str,
    note: str,
    photo_file_ids: list[int] | None = None,
    assignee_id: int | None = None,
) -> GovReport:
    report = db.get(GovReport, report_id, with_for_update=True)
    if report is None:
        raise HTTPException(404, "没有这条报事")
    if assignee_id is not None:
        target = db.get(Staff, assignee_id)
        if (
            to != "processing"
            or not target
            or not target.active
            or target.role not in (*rules.HANDLER_ROLES, "duty", "supervisor")
        ):
            raise HTTPException(400, "请选有效处理人")
        report.assignee_id = target.id
        note = "物业已分派处理 " + note
    if to not in rules.FLOW[report.status] and not (to == report.status == "processing" and note.strip()):
        now_name, to_name = rules.STATUSES[report.status], rules.STATUSES[to]
        raise HTTPException(409, f"这条报事现在是「{now_name}」，不能改成「{to_name}」")
    note = note.strip()
    if len(note) > rules.NOTE_MAX:
        raise HTTPException(400, f"处理说明不超过 {rules.NOTE_MAX} 个字")
    if to == "done" and not note:
        raise HTTPException(400, "办结要写一句怎么处理的")
    if photo_file_ids and to != "done":
        raise HTTPException(400, "只有办结时能带照片")
    now = utcnow()
    event = GovReportEvent(report_id=report.id, status=to, note=note, staff_id=staff.id, created_at=now)
    db.add(event)
    db.flush()
    for sort, p in enumerate(_take_photos(db, staff_uploader(staff), photo_file_ids or [], SERVICE)):
        db.add(
            GovReportPhoto(report_id=report.id, event_id=event.id, file_id=p.large.id, thumb_id=p.thumb.id, sort=sort)
        )
    report.status, report.updated_at = to, now
    if to == "done":
        report.done_at = now
    who = db.get(Resident, report.resident_id)
    if who is not None:
        notify.send(
            db,
            biz="gov",
            title=STEP_TITLE[to],
            body=note or report.text[:40],
            link=f"/s/gov/report/{report.id}",
            resident=who,
        )
    db.commit()
    return report


# ---- 社区公告（读通知与活动的 notice 表） ----


def pinned_ids(db: Session) -> set[int]:
    return set(db.scalars(select(GovNoticePin.notice_id)))


def notices(db: Session, kind: str = "notice") -> list[Notice]:
    if kind not in ("notice", "activity"):
        raise HTTPException(400, "只有公告和活动两种")
    stmt = select(Notice).where(Notice.published, Notice.kind == kind, Notice.shop_activity_id.is_(None))
    rows = list(db.scalars(stmt.order_by(Notice.created_at.desc(), Notice.id.desc())))
    pins = pinned_ids(db)
    return sorted(rows, key=lambda n: n.id not in pins)  # 置顶的在前，其余保持时间倒序


def notice_of(db: Session, notice_id: int) -> Notice:
    n = db.get(Notice, notice_id)
    if n is None or not n.published or n.shop_activity_id is not None:
        raise HTTPException(404, "没有这条公告")
    return n


def is_new(n: Notice, now: datetime) -> bool:
    return n.created_at >= now - timedelta(days=rules.NOTICE_NEW_DAYS)


def pin(db: Session, staff: Staff, notice_id: int, on: bool) -> None:
    notice_of(db, notice_id)
    row = db.scalar(select(GovNoticePin).where(GovNoticePin.notice_id == notice_id))
    if on and row is None:
        if len(pinned_ids(db)) >= rules.PINNED_MAX:
            raise HTTPException(400, f"最多同时置顶 {rules.PINNED_MAX} 条，先取消一条")
        db.add(GovNoticePin(notice_id=notice_id, staff_id=staff.id))
    elif not on and row is not None:
        db.delete(row)
    db.commit()


# ---- 政策问答 ----

POLICY_SYSTEM = (
    "你是汉阳澍社区的政策问答助手，给居民（很多是老人）讲惠民政策，说话亲切、口语、简短（250 字以内）。"
    "只根据下面给你的政策回答，不编造政策、金额和条件；给的政策里没有相关内容就直说「社区政策库里暂时没找到」，"
    "建议去社区服务站或打 12345 问。提到哪条政策就带上它的编号。"
    '只回 JSON：{"answer": "回答", "codes": ["用到的政策编号"]}'
)


def check_question(question: str) -> str:
    question = question.strip()
    if not question:
        raise HTTPException(400, "先说说想问什么")
    if len(question) > rules.QUESTION_MAX:
        raise HTTPException(400, f"问题不超过 {rules.QUESTION_MAX} 个字")
    return question


def search_policies(db: Session, question: str) -> list[Policy]:
    return policy_service.rank(policy_service.published_for_residents(db), question, top_n=rules.POLICY_CARDS_MAX)


def _policy_text(p: Policy) -> str:
    return (
        f"【{p.code}】{p.name}（{p.region}，{p.topic}）：{p.summary}\n对象条件：{p.eligibility}\n"
        f"补贴标准：{p.benefit}" + (f"\n办理时限：{p.time_limit}" if p.time_limit else "")
    )


NUMBER_NOTICE = "这个号码不用发给我，我这边用不上。"


def with_number_notice(answer: str, question: str) -> str:
    """居民消息里有身份证号/卡号/手机号/验证码、回答又没提醒时，补一句（D-246）。

    这条靠提示词治不住：模型把身份证号当成算年龄要用的输入，三次改提示词都没照做，所以放代码里兜。
    """
    if not any(k in question for k in ("身份证", "银行卡", "验证码")):
        return answer
    if "不用发给我" in answer:
        return answer
    return f"{NUMBER_NOTICE}\n\n{answer}" if answer else NUMBER_NOTICE


async def ask(
    complete: Complete | None, db: Session, me: Resident, question: str, down_reason: str = ""
) -> tuple[GovPolicyQuestion, list[Policy]]:
    """complete 为空（没配模型）时不问 AI，记下 down_reason；模型出错时也如实记下，照样列出按关键字找到的政策。"""
    question = check_question(question)
    found = search_policies(db, question)
    answer, error, codes = "", down_reason, [p.code for p in found]
    if complete is not None:
        context = "\n\n".join(_policy_text(p) for p in found) or "（政策库里没找到相关政策）"
        messages = [
            {"role": "system", "content": POLICY_SYSTEM},
            {"role": "user", "content": f"相关政策：\n{context}\n\n居民的问题：{question}"},
        ]
        try:
            data = _json((await complete(messages, [])).get("content") or "", "answer")
            answer = str(data["answer"]).strip()[:1500]
            used = [c for c in data.get("codes") or [] if c in codes]
            codes = used + [c for c in codes if c not in used]  # 回答里用到的排前面
        except (ModelError, httpx.HTTPError):
            # 不吞：回答里如实写 AI 没答上来（ai_error），照样给出按关键字找到的政策
            error = "AI 这次没答上来，请稍后再试"
    answer = with_number_notice(answer, question)
    row = GovPolicyQuestion(resident_id=me.id, question=question, answer=answer, ai_error=error, codes=codes)
    db.add(row)
    db.commit()
    by_code = {p.code: p for p in found}
    return row, [by_code[c] for c in codes]


def questions(db: Session, me: Resident, limit: int = 20) -> list[GovPolicyQuestion]:
    stmt = (
        select(GovPolicyQuestion)
        .where(GovPolicyQuestion.resident_id == me.id)
        .order_by(GovPolicyQuestion.id.desc())
        .limit(limit)
    )
    return list(db.scalars(stmt))


def policies_by_code(db: Session, codes: set[str]) -> dict[str, Policy]:
    if not codes:
        return {}
    return {p.code: p for p in db.scalars(select(Policy).where(Policy.code.in_(codes)))}


# ---- 志愿服务 ----


def signed_counts(db: Session, ids: list[int]) -> dict[int, int]:
    if not ids:
        return {}
    stmt = (
        select(GovVolunteerSignup.volunteer_id, func.count())
        .where(GovVolunteerSignup.volunteer_id.in_(ids), GovVolunteerSignup.cancelled_at.is_(None))
        .group_by(GovVolunteerSignup.volunteer_id)
    )
    return dict(db.execute(stmt).all())


def my_signups(db: Session, me: Resident, ids: list[int] | None = None) -> dict[int, GovVolunteerSignup]:
    stmt = select(GovVolunteerSignup).where(GovVolunteerSignup.resident_id == me.id)
    if ids is not None:
        if not ids:
            return {}
        stmt = stmt.where(GovVolunteerSignup.volunteer_id.in_(ids))
    return {s.volunteer_id: s for s in db.scalars(stmt)}


def activities(db: Session, scope: str = "open") -> list[GovVolunteer]:
    """open：还没开始、没取消的，按开始时间；past：已经结束的，最近的在前。"""
    now = utcnow()
    stmt = select(GovVolunteer).where(GovVolunteer.cancelled_at.is_(None))
    if scope == "open":
        return list(db.scalars(stmt.where(GovVolunteer.start_at > now).order_by(GovVolunteer.start_at)))
    if scope == "past":
        return list(db.scalars(stmt.where(GovVolunteer.end_at <= now).order_by(GovVolunteer.start_at.desc())))
    raise HTTPException(400, "只能看招募中（open）或已结束（past）的")


def activity_of(db: Session, volunteer_id: int) -> GovVolunteer:
    v = db.get(GovVolunteer, volunteer_id)
    if v is None:
        raise HTTPException(404, "没有这个志愿活动")
    return v


def signup(db: Session, me: Resident, volunteer_id: int) -> GovVolunteerSignup:
    v = activity_of(db, volunteer_id)
    now = utcnow()
    if v.cancelled_at is not None:
        raise HTTPException(400, "这个活动取消了")
    if v.start_at <= now:
        raise HTTPException(400, "活动已经开始，不能再报名了")
    row = my_signups(db, me, [v.id]).get(v.id)
    if row is not None and row.cancelled_at is None:
        return row
    if signed_counts(db, [v.id]).get(v.id, 0) >= v.need:
        raise HTTPException(400, "人已经报满了，看看别的活动吧")
    if row is None:
        row = GovVolunteerSignup(volunteer_id=v.id, resident_id=me.id, created_at=now)
        db.add(row)
    else:
        row.cancelled_at, row.created_at, row.absent = None, now, False
    db.commit()
    return row


def cancel_signup(db: Session, me: Resident, volunteer_id: int) -> None:
    v = activity_of(db, volunteer_id)
    row = my_signups(db, me, [v.id]).get(v.id)
    if row is None or row.cancelled_at is not None:
        raise HTTPException(404, "你没报这个活动")
    if v.start_at - timedelta(hours=rules.CANCEL_BEFORE_HOURS) <= utcnow():
        raise HTTPException(400, f"开始前 {rules.CANCEL_BEFORE_HOURS} 小时内不能取消了，来不了请联系组织人")
    row.cancelled_at = utcnow()
    db.commit()


def attended(db: Session, me: Resident) -> list[tuple[GovVolunteer, GovVolunteerSignup]]:
    """参加过的：报了名、活动已经结束、没被标没到，最近的在前。"""
    now = utcnow()
    stmt = (
        select(GovVolunteer, GovVolunteerSignup)
        .join(GovVolunteerSignup, GovVolunteerSignup.volunteer_id == GovVolunteer.id)
        .where(
            GovVolunteerSignup.resident_id == me.id,
            GovVolunteerSignup.cancelled_at.is_(None),
            GovVolunteerSignup.absent.is_(False),
            GovVolunteer.cancelled_at.is_(None),
            GovVolunteer.end_at <= now,
        )
        .order_by(GovVolunteer.start_at.desc())
    )
    return [(v, s) for v, s in db.execute(stmt).all()]


def level_of(hours: float) -> dict:
    current, nxt = rules.LEVELS[0], None
    for i, (need, name) in enumerate(rules.LEVELS):
        if hours >= need:
            current = (need, name)
            nxt = rules.LEVELS[i + 1] if i + 1 < len(rules.LEVELS) else None
    out = {"name": current[1], "index": rules.LEVELS.index(current), "from": current[0]}
    out["next"] = {"name": nxt[1], "hours": nxt[0], "left": round(nxt[0] - hours, 1)} if nxt else None
    return out


def badges_of(rows: list[GovVolunteer]) -> list[dict]:
    out = []
    for key, name, kind, times in rules.BADGES:
        have = sum(1 for v in rows if not kind or v.kind == kind)
        out.append(
            {"key": key, "name": name, "kind": kind, "times": times, "have": min(have, times), "got": have >= times}
        )
    return out


def mark_absent(db: Session, signup_id: int, absent: bool) -> GovVolunteerSignup:
    row = db.get(GovVolunteerSignup, signup_id)
    if row is None or row.cancelled_at is not None:
        raise HTTPException(404, "没有这条报名")
    row.absent = absent
    db.commit()
    return row


@dataclass
class VolunteerIn:
    title: str
    kind: str
    place: str
    start_at: datetime
    end_at: datetime
    need: int
    hours: float
    intro: str = ""
    organizer: str = ""
    contact: str = ""


def add_activity(db: Session, body: VolunteerIn) -> GovVolunteer:
    if body.kind not in rules.VOLUNTEER_KINDS:
        raise HTTPException(400, f"类别只能是 {'、'.join(rules.VOLUNTEER_KINDS.values())}")
    if not body.title.strip() or not body.place.strip():
        raise HTTPException(400, "要写活动名和地点")
    if body.end_at <= body.start_at:
        raise HTTPException(400, "结束时间要在开始之后")
    if body.need < 1 or not 0 < body.hours <= 24:
        raise HTTPException(400, "至少要 1 人，时长 0～24 小时")
    v = GovVolunteer(**{**body.__dict__, "title": body.title.strip(), "place": body.place.strip()})
    db.add(v)
    db.commit()
    return v


def signups_of(db: Session, volunteer_id: int) -> list[tuple[GovVolunteerSignup, Resident]]:
    activity_of(db, volunteer_id)
    stmt = (
        select(GovVolunteerSignup, Resident)
        .join(Resident, Resident.id == GovVolunteerSignup.resident_id)
        .where(GovVolunteerSignup.volunteer_id == volunteer_id, GovVolunteerSignup.cancelled_at.is_(None))
        .order_by(GovVolunteerSignup.id)
    )
    return [(s, r) for s, r in db.execute(stmt).all()]


def house_label(db: Session, resident: Resident) -> str:
    house = db.get(House, resident.house_id)
    if house is None:
        return ""
    b = db.get(Building, house.building_id)
    return f"{b.name if b else ''}{house.unit}单元{house.room}"
