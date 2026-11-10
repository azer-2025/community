"""产品运营 · 满意度：各业务线满意度、NPS、低分原因、回访。查之前先跑 run_tick（回访跟着工单关闭、月初推 NPS）。"""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import rules, sat
from ..db import get_db
from ..deps import audit, module
from ..models import Event, Revisit, ServiceOrder, Survey, User
from ..timeutil import cn_day_start, cn_today, iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/sat", tags=["sat"])


@router.get("/options")
def options(_: User = Depends(module("products"))):
    return {
        "lines": {k: v["name"] for k, v in rules.SAT_LINES.items()},
        "sources": rules.SAT_SOURCES,
        "low": rules.SAT_LOW,
        "revisit_hours": rules.REVISIT_HOURS,
        "revisit_tries": rules.REVISIT_MAX_TRIES,
        "revisit_status": rules.REVISIT_STATUS,
        "revisit_stages": rules.REVISIT_STAGES,
        "outcomes": rules.REVISIT_OUTCOMES,
        "reasons": list(rules.SAT_REASONS) + ["其他"],
        "nps": {"promoter": rules.NPS_PROMOTER, "detractor": rules.NPS_DETRACTOR, "sample": rules.NPS_SAMPLE},
    }


@router.get("/overview")
def overview(days: int = 30, _: User = Depends(module("products")), db: Session = Depends(get_db)):
    """近 days 天各业务线满意度、NPS、低分原因、回访；再加近 8 周的 NPS 和综合满意度走势"""
    run_tick(db)
    today = cn_today()
    end = cn_day_start(today + timedelta(days=1))
    out = sat.overview(db, end - timedelta(days=days), end)
    monday = today - timedelta(days=today.weekday())
    weeks = []
    for k in range(7, -1, -1):
        ws = cn_day_start(monday - timedelta(weeks=k))
        rows = list(
            db.scalars(select(Survey).where(Survey.answered_at >= ws, Survey.answered_at < ws + timedelta(weeks=1)))
        )
        scores = [s.score for s in rows if s.score is not None]
        nps = [s.nps for s in rows if s.nps is not None]
        pro = sum(x >= rules.NPS_PROMOTER for x in nps)
        det = sum(x <= rules.NPS_DETRACTOR for x in nps)
        weeks.append(
            {
                "week": (monday - timedelta(weeks=k)).isoformat(),
                "avg": round(sum(scores) / len(scores), 2) if scores else None,
                "good": round(sum(x >= 4 for x in scores) / len(scores), 3) if scores else None,
                "rated": len(scores),
                "nps": round((pro - det) / len(nps) * 100) if nps else None,
                "answered": len(nps),
            }
        )
    return {**out, "weeks": weeks, "days": days}


def _ref(db: Session, s: Survey, agents: dict[int, str]) -> str:
    if s.source == "order" and s.ref_id:
        o = db.get(ServiceOrder, s.ref_id)
        return f"{o.no} · {o.service}" if o else ""
    if s.source == "ai":
        return agents.get(s.ref_id, "")
    if s.source == "event" and s.ref_id:
        e = db.get(Event, s.ref_id)
        return e.name if e else ""
    return "NPS 问卷"


def survey_out(db: Session, s: Survey, agents: dict[int, str]) -> dict:
    return {
        "id": s.id,
        "source": s.source,
        "line": s.line,
        "line_name": rules.SAT_LINES[s.line]["name"] if s.line in rules.SAT_LINES else "",
        "ref": _ref(db, s, agents),
        "ref_id": s.ref_id,
        "resident": s.resident.name if s.resident else "匿名",
        "phone": s.resident.phone if s.resident else "",
        "community": s.community.name,
        "score": s.score,
        "nps": s.nps,
        "reason": s.reason,
        "comment": s.comment,
        "sent_at": iso(s.sent_at),
        "answered_at": iso(s.answered_at),
    }


@router.get("/surveys")
def surveys(line: str = "", low: bool = False, _: User = Depends(module("products")), db: Session = Depends(get_db)):
    """最近的评价（最多 100 条）"""
    stmt = select(Survey).where(Survey.answered_at.is_not(None)).order_by(Survey.answered_at.desc())
    if line:
        stmt = stmt.where(Survey.line == line)
    if low:
        stmt = stmt.where((Survey.score <= rules.SAT_LOW) | (Survey.nps <= rules.NPS_DETRACTOR))
    agents = sat.agent_names(db)
    return [survey_out(db, s, agents) for s in db.scalars(stmt.limit(100))]


def revisit_out(db: Session, v: Revisit, agents: dict[int, str], now) -> dict:
    return {
        "id": v.id,
        "no": v.no,
        "status": v.status,
        "due_at": iso(v.due_at),
        "late": v.status == "new" and v.due_at < now,
        "tries": v.tries,
        "result": v.result,
        "outcome": v.outcome,
        "ticket_id": v.ticket_id,
        "ticket_no": v.ticket.no if v.ticket else None,
        "ticket_status": v.ticket.status if v.ticket else None,
        "handler": v.handler,
        "created_at": iso(v.created_at),
        "called_at": iso(v.called_at),
        "closed_at": iso(v.closed_at),
        "survey": survey_out(db, v.survey, agents),
    }


@router.get("/revisits")
def revisits(_: User = Depends(module("products")), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    agents = sat.agent_names(db)
    return [revisit_out(db, v, agents, now) for v in db.scalars(select(Revisit).order_by(Revisit.id.desc()).limit(300))]


@router.get("/revisits/{vid}")
def revisit_detail(vid: int, _: User = Depends(module("products")), db: Session = Depends(get_db)):
    run_tick(db)
    v = db.get(Revisit, vid)
    if not v:
        raise HTTPException(404, "没有这条回访")
    return {**revisit_out(db, v, sat.agent_names(db), utcnow()), "events": events(db, "revisit", v.id)}


class CallIn(BaseModel):
    reached: bool
    outcome: str = ""
    result: str = Field("", max_length=500)


@router.post("/revisits/{vid}/call")
def call(vid: int, body: CallIn, user: User = Depends(module("products", write=True)), db: Session = Depends(get_db)):
    v = db.get(Revisit, vid)
    if not v:
        raise HTTPException(404, "没有这条回访")
    sat.call(db, v, body.reached, body.outcome, body.result, user.name, utcnow())
    what = rules.REVISIT_OUTCOMES.get(v.outcome, "未接通") if body.reached else "未接通"
    audit(db, user, "products", "满意度回访", v.no, what)
    db.commit()
    return {"ok": True, "status": v.status, "ticket_id": v.ticket_id}
