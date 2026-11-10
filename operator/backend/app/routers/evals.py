"""智能体生态 · 效果评测。测试角色也能跑评测、复核（这是测试的本职），但不能发布。"""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import evals, rules
from ..db import get_db
from ..deps import audit, module
from ..models import AgentVersion, EvalRun, Listing, User
from ..timeutil import iso, utcnow
from .service import events

router = APIRouter(prefix="/api/evals", tags=["evals"])


def run_out(r: EvalRun, items: bool = False) -> dict:
    if r.version_id:
        who, version, owner = r.agent.name, f"v{r.version.number}", "自营"
    else:
        who, version, owner = r.listing.name, r.listing.version, r.listing.developer.name
    out = {
        "id": r.id,
        "no": r.no,
        "set": r.set,
        "set_name": rules.EVAL_SETS[r.set],
        "agent": who,
        "version": version,
        "owner": owner,
        "agent_id": r.agent_id,
        "version_id": r.version_id,
        "listing_id": r.listing_id,
        "status": r.status,
        "total": len(r.items),
        "disputes": sum(it["auto"] == "dispute" for it in r.items),
        "pending": sum(it["final"] is None for it in r.items),
        "metrics": r.metrics,
        "passed": r.passed,
        "bar": rules.EVAL_BAR[r.set],
        "note": r.note,
        "created_by": r.created_by,
        "reviewed_by": r.reviewed_by,
        "created_at": iso(r.created_at),
        "reported_at": iso(r.reported_at),
    }
    if items:
        out["items"] = r.items
    return out


@router.get("/options")
def options(_: User = Depends(module("ecosystem")), db: Session = Depends(get_db)):
    agents = evals.agent_options(db)
    for a in agents:
        for v in a["versions"]:
            ver = db.get(AgentVersion, v["id"])
            v["publish_block"] = evals.publish_block(db, ver)
            v["sizes"] = {s: len(evals.build_items(db, s, ver)) for s in rules.EVAL_SETS}
    listings = db.scalars(select(Listing).where(Listing.status.in_(("submit", "review", "gray", "live"))))
    return {
        "sets": rules.EVAL_SETS,
        "bar": rules.EVAL_BAR,
        "correct": rules.EVAL_CORRECT,
        "dispute": rules.EVAL_DISPUTE,
        "publish_needs": rules.PUBLISH_NEEDS,
        "status": rules.EVAL_STATUS,
        "agents": agents,
        "listings": [
            {"id": x.id, "name": x.name, "version": x.version, "developer": x.developer.name, "status": x.status}
            for x in listings
        ],
    }


@router.get("/runs")
def runs(_: User = Depends(module("ecosystem")), db: Session = Depends(get_db)):
    return [run_out(r) for r in db.scalars(select(EvalRun).order_by(EvalRun.created_at.desc()))]


@router.get("/runs/{rid}")
def run_detail(rid: int, _: User = Depends(module("ecosystem")), db: Session = Depends(get_db)):
    r = db.get(EvalRun, rid)
    if not r:
        raise HTTPException(404, "没有这次评测")
    return {**run_out(r, items=True), "events": events(db, "eval", r.id)}


class RunIn(BaseModel):
    set: str
    version_id: int | None = None
    listing_id: int | None = None
    note: str = Field("", max_length=200)


@router.post("/runs")
def create_run(body: RunIn, user: User = Depends(module("ecosystem")), db: Session = Depends(get_db)):
    v = db.get(AgentVersion, body.version_id) if body.version_id else None
    x = db.get(Listing, body.listing_id) if body.listing_id else None
    if (body.version_id and not v) or (body.listing_id and not x):
        raise HTTPException(404, "没有这个版本 / 上架申请")
    r = evals.run(db, body.set, user.name, utcnow(), version=v, listing=x, note=body.note)
    audit(db, user, "ecosystem", "跑评测", r.no, rules.EVAL_SETS[r.set])
    db.commit()
    return {"id": r.id}


class ItemIn(BaseModel):
    verdict: str


@router.post("/runs/{rid}/items/{idx}")
def review_item(
    rid: int, idx: int, body: ItemIn, user: User = Depends(module("ecosystem")), db: Session = Depends(get_db)
):
    r = db.get(EvalRun, rid)
    if not r:
        raise HTTPException(404, "没有这次评测")
    evals.review_item(db, r, idx, body.verdict, user.name, utcnow())
    db.commit()
    return {"ok": True}


@router.post("/runs/{rid}/report")
def report(rid: int, user: User = Depends(module("ecosystem")), db: Session = Depends(get_db)):
    r = db.get(EvalRun, rid)
    if not r:
        raise HTTPException(404, "没有这次评测")
    evals.report(db, r, user.name, utcnow())
    audit(db, user, "ecosystem", "评测出报告", r.no, "通过" if r.passed else "未通过")
    db.commit()
    return {"ok": True, "passed": r.passed}


def summary(db: Session) -> dict:
    """全局看板用：基准集平均准确率（各版本最近一次报告）、待复核"""
    rows = db.scalars(select(EvalRun).order_by(EvalRun.created_at)).all()
    last: dict[tuple, float] = {}
    for r in rows:
        if r.set == "bench" and r.status == "report":
            last[(r.version_id, r.listing_id)] = r.metrics["main"]
    return {
        "bench_avg": round(sum(last.values()) / len(last), 3) if last else None,
        "review_evals": sum(r.status == "review" for r in rows),
    }
