"""学情周报（D-135，docs/rules/kids_learning.md「学情周报」）：给家长看（居民令牌），儿童档案里登记的家长才能看。

选孩子 → 选一周生成周报（汇总成长伙伴、口语陪练、作文批改、绘本伴读，模型写点评和下周建议，推荐社区托管与兴趣班）→ 历史周报。
同一周重新生成会覆盖上一份。
"""

import logging
from datetime import date, timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.study import ChildGuardian, ChildProfile
from ..models.weekly import WeeklyReport
from ..serial.weekly import report_out
from ..services import study, weekly
from ..services.resident_points import charge
from ..timeutil import cn_date, utcnow

router = APIRouter(prefix="/api/weekly", tags=["学情周报"])
logger = logging.getLogger(__name__)
LLM_TIMEOUT = 60
WEEKS_SHOWN = 4  # 能选最近几周生成


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _reports(db: Session, child_id: int) -> list[WeeklyReport]:
    return list(
        db.scalars(
            select(WeeklyReport).where(WeeklyReport.child_id == child_id).order_by(WeeklyReport.week_start.desc())
        )
    )


def _weeks() -> list[date]:
    this = weekly.week_start_of(cn_date(study.clock()))
    return [this - timedelta(weeks=i) for i in range(WEEKS_SHOWN)]


@router.get("/home")
def home(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我登记为家长的孩子，各自最近一份周报。"""
    children = db.scalars(
        select(ChildProfile)
        .join(ChildGuardian)
        .where(ChildGuardian.resident_id == me.id, ChildProfile.house_id == me.house_id)
        .order_by(ChildProfile.id)
    ).all()
    out = []
    for c in children:
        rows = _reports(db, c.id)
        out.append(
            {
                "id": c.id,
                "nickname": c.nickname,
                "grade": c.grade,
                "latest": report_out(db, rows[0]) if rows else None,
                "count": len(rows),
            }
        )
    return {"children": out}


@router.get("/children/{child_id}")
def child_page(child_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一个孩子的周报页：能生成哪几周、历史周报。"""
    child = study.child_of(db, me, child_id)
    rows = _reports(db, child.id)
    done = {r.week_start for r in rows}
    return {
        "child": {"id": child.id, "nickname": child.nickname, "grade": child.grade},
        "weeks": [
            {"week_start": w.isoformat(), "week_end": (w + timedelta(days=6)).isoformat(), "done": w in done}
            for w in _weeks()
        ],
        "reports": [report_out(db, r) for r in rows],
    }


class MakeIn(BaseModel):
    week_start: date


@router.post("/children/{child_id}/reports")
async def make_report(
    request: Request,
    response: Response,
    child_id: int,
    body: MakeIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """生成（或重新生成）一周的周报。要几秒到十几秒。"""
    child = study.child_of(db, me, child_id)
    if body.week_start not in _weeks():
        raise HTTPException(400, f"只能生成最近 {WEEKS_SHOWN} 周的周报")
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "学情周报暂时不能用，请稍后再试")
    data = weekly.summary(db, child, body.week_start)
    with charge(request, response, me, "weekly"):
        try:
            words, advice = await weekly.comment(_complete, child, data)
        except (httpx.HTTPError, weekly.ModelError) as e:
            logger.error("学情周报点评失败：%s %s", type(e).__name__, str(e)[:300])
            raise HTTPException(502, "周报的点评没写出来，再试一次吧") from e
        orgs = weekly.pick_orgs(db, child, data)
        row = db.scalar(
            select(WeeklyReport).where(WeeklyReport.child_id == child.id, WeeklyReport.week_start == body.week_start)
        )
        if row is None:
            row = WeeklyReport(child_id=child.id, week_start=body.week_start)
            db.add(row)
        row.data, row.comment, row.advice = data, words, advice
        row.org_ids = [o.id for o in orgs]
        row.created_by, row.created_at = me.id, utcnow()
        db.commit()
        return report_out(db, row, full=True)


@router.get("/children/{child_id}/reports/{report_id}")
def get_report(child_id: int, report_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    child = study.child_of(db, me, child_id)
    r = db.get(WeeklyReport, report_id)
    if not r or r.child_id != child.id:
        raise HTTPException(404, "没有这份周报")
    return {**report_out(db, r, full=True), "child": {"id": child.id, "nickname": child.nickname, "grade": child.grade}}
