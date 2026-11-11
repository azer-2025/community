"""定时任务（A4-25、A4-26，D-119）：后台看有哪些任务、每次执行的记录，手动执行一次（只给平台管理员）。"""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.jobs import JobRun, JobState
from ..services import jobs
from ..timeutil import iso

router = APIRouter(prefix="/api/jobs", tags=["定时任务"], dependencies=[Depends(require())])


def run_out(r: JobRun) -> dict:
    return {
        "id": r.id,
        "name": r.name,
        "started_at": iso(r.started_at),
        "seconds": r.seconds,
        "ok": r.ok,
        "result": r.result,
        "count": r.count,
    }


@router.get("")
def list_jobs(db: Session = Depends(get_db)) -> list[dict]:
    out = []
    for name, j in sorted(jobs.JOBS.items()):
        state = db.get(JobState, name)
        last = jobs.runs(db, name, 1)
        out.append(
            {
                "name": name,
                "doc": j.doc,
                "every_minutes": j.interval.total_seconds() / 60 if j.interval else None,
                "daily_at": j.at or None,
                "next_at": iso(state.next_at) if state else None,
                "last": run_out(last[0]) if last else None,
            }
        )
    return out


@router.get("/runs")
def list_runs(name: str = "", db: Session = Depends(get_db)) -> list[dict]:
    return [run_out(r) for r in jobs.runs(db, name or None, 100)]


@router.post("/{name}/run")
def run_now(name: str, db: Session = Depends(get_db)) -> dict:
    if name not in jobs.JOBS:
        raise HTTPException(404, "没有这个定时任务")
    r = jobs.run(name, db=db)
    if r is None:
        raise HTTPException(409, "这个任务正在跑，等它跑完再试")
    return run_out(r)
