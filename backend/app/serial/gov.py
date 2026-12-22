"""社区治理（D-147）：报事、公告、政策问答、志愿活动转 JSON。"""

from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models.gov import GovPolicyQuestion, GovReport, GovReportEvent, GovReportPhoto, GovVolunteer, GovVolunteerSignup
from ..models.notices import Notice
from ..models.policy import Policy
from ..rules import gov as rules
from ..services import gov as svc
from ..timeutil import iso, utcnow


def report_out(
    r: GovReport,
    photos: list[dict],
    *,
    mine: bool,
    metoo: bool = False,
) -> dict:
    """mine=False 是给邻居看的：只说报事人住几栋，没有名字、门牌。"""
    return {
        "id": r.id,
        "text": r.text,
        "category": r.category,
        "category_name": rules.CATEGORIES.get(r.category, r.category),
        "category_by": r.category_by,
        "near": r.near,
        "place": r.place,
        "where": r.near + (f" · {r.place}" if r.place else ""),
        "who": f"{r.building}居民" if r.building else "邻居",
        "public": r.public,
        "status": r.status,
        "status_name": rules.STATUSES.get(r.status, r.status),
        "metoo_count": r.metoo_count,
        "metoo": metoo,
        "mine": mine,
        "photos": photos,
        "created_at": iso(r.created_at),
        "updated_at": iso(r.updated_at),
        "done_at": iso(r.done_at),
    }


def reports_out(db: Session, rows: list[GovReport], me_id: int, metoo: set[int] | None = None) -> list[dict]:
    by_report = svc.photo_rows(db, [r.id for r in rows])
    out = []
    for r in rows:
        reporter = [p for p in by_report[r.id] if p.event_id is None]
        out.append(
            report_out(
                r, svc.photo_links(db, reporter[:3]), mine=r.resident_id == me_id, metoo=r.id in (metoo or set())
            )
        )
    return out


def event_out(e: GovReportEvent, photos: list[dict]) -> dict:
    return {
        "id": e.id,
        "status": e.status,
        "status_name": rules.STATUSES.get(e.status, e.status),
        "note": e.note,
        "by": "居民提交" if e.staff_id is None else "社区工作人员",
        "photos": photos,
        "at": iso(e.created_at),
    }


def report_detail(db: Session, r: GovReport, me_id: int, metoo: bool) -> dict:
    rows: list[GovReportPhoto] = svc.photo_rows(db, [r.id])[r.id]
    out = report_out(
        r, svc.photo_links(db, [p for p in rows if p.event_id is None]), mine=r.resident_id == me_id, metoo=metoo
    )
    out["events"] = [
        event_out(e, svc.photo_links(db, [p for p in rows if p.event_id == e.id])) for e in svc.events(db, r)
    ]
    return out


def notice_out(n: Notice, pins: set[int], now: datetime, detail: bool = False) -> dict:
    data = {
        "id": n.id,
        "kind": n.kind,
        "title": n.title,
        "summary": n.body.replace("\n", " ")[:60],
        "place": n.place,
        "start_at": iso(n.start_at),
        "end_at": iso(n.end_at),
        "capacity": n.capacity,
        "signup_count": len(n.signups) if n.kind == "activity" else 0,
        "pinned": n.id in pins,
        "new": svc.is_new(n, now),
        "created_at": iso(n.created_at),
    }
    if detail:
        data["body"] = n.body
    return data


def policy_card(p: Policy) -> dict:
    return {
        "code": p.code,
        "name": p.name,
        "summary": p.summary,
        "topic": p.topic,
        "region": p.region,
        "amount": p.amount,
        "payout": p.payout,
        "link": f"/s/policy/p/{p.code}",
    }


def question_out(q: GovPolicyQuestion, policies: list[Policy]) -> dict:
    return {
        "id": q.id,
        "question": q.question,
        "answer": q.answer,
        "ai": bool(q.answer),
        "ai_error": q.ai_error,
        "notice": rules.AI_DOWN if not q.answer else "",
        "disclaimer": rules.DISCLAIMER,
        "policies": [policy_card(p) for p in policies],
        "created_at": iso(q.created_at),
    }


def volunteer_out(v: GovVolunteer, signed: int, mine: GovVolunteerSignup | None, detail: bool = False) -> dict:
    now = utcnow()
    joined = mine is not None and mine.cancelled_at is None
    if v.cancelled_at is not None:
        state = "cancelled"
    elif v.end_at <= now:
        state = "ended"
    elif v.start_at <= now:
        state = "ongoing"
    elif signed >= v.need:
        state = "full"
    else:
        state = "open"
    data = {
        "id": v.id,
        "title": v.title,
        "kind": v.kind,
        "kind_name": rules.VOLUNTEER_KINDS.get(v.kind, v.kind),
        "place": v.place,
        "start_at": iso(v.start_at),
        "end_at": iso(v.end_at),
        "need": v.need,
        "signed": signed,
        "left": max(v.need - signed, 0),
        "hours": v.hours,
        "organizer": v.organizer,
        "state": state,
        "mine": joined,
        "absent": bool(joined and mine.absent),
        "can_cancel": joined
        and state in ("open", "full")
        and v.start_at - now > timedelta(hours=rules.CANCEL_BEFORE_HOURS),
    }
    if detail:
        data["intro"] = v.intro
        data["contact"] = v.contact
    return data
