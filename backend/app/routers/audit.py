from collections import Counter
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.audit import AgentClient, AuditLog, McpService
from ..models.houses import Resident
from ..models.staff import Staff
from ..security import new_agent_token
from ..timeutil import cn_date, cn_day_start, cn_today, iso

router = APIRouter(prefix="/api/platform", tags=["平台：审计与计量"])
admin = require()  # 仅平台管理员


class ClientIn(BaseModel):
    name: str = Field(min_length=2, max_length=40)
    scopes: list[str]


def log_out(a: AuditLog) -> dict:
    return {
        "id": a.id,
        "at": iso(a.at),
        "trace_id": a.trace_id,
        "agent": a.agent,
        "service": a.service,
        "tool": a.tool,
        "risk": a.risk,
        "duration_ms": a.duration_ms,
        "ok": a.ok,
        "error": a.error,
        "resident": f"{a.resident.name}（{a.resident.house.label}）" if a.resident else "",
    }


@router.get("/audit")
def audit(
    agent: str = "",
    tool: str = "",
    resident: str = "",
    failed: bool = False,
    start: datetime | None = None,
    end: datetime | None = None,
    page: int = 1,
    db: Session = Depends(get_db),
    _: Staff = Depends(admin),
):
    stmt = select(AuditLog)
    if agent:
        stmt = stmt.where(AuditLog.agent == agent)
    if tool:
        stmt = stmt.where(AuditLog.tool == tool)
    if resident:
        stmt = stmt.join(Resident, AuditLog.resident_id == Resident.id).where(
            or_(Resident.name.like(f"%{resident}%"), Resident.phone.like(f"%{resident}%"))
        )
    if failed:
        stmt = stmt.where(AuditLog.ok.is_(False))
    if start:
        stmt = stmt.where(AuditLog.at >= start.replace(tzinfo=None))
    if end:
        stmt = stmt.where(AuditLog.at < end.replace(tzinfo=None))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(AuditLog.id.desc()).offset((page - 1) * 50).limit(50)).all()
    return {"total": total, "page": page, "items": [log_out(a) for a in rows]}


@router.get("/usage")
def usage(days: int = Query(7, ge=1, le=90), db: Session = Depends(get_db), _: Staff = Depends(admin)):
    # 和概览页一致：按北京时间整天取最近 N 天（含今天），各项统计用同一窗口
    dates = [cn_today() - timedelta(days=i) for i in range(days - 1, -1, -1)]
    base = AuditLog.at >= cn_day_start(dates[0])

    def grouped(column):
        rows = db.execute(
            select(
                column,
                func.count(),
                func.avg(AuditLog.duration_ms),
                func.sum(case((AuditLog.ok.is_(False), 1), else_=0)),
            )
            .where(base)
            .group_by(column)
            .order_by(func.count().desc())
        ).all()
        return [{"name": n, "calls": c, "avg_ms": round(avg or 0), "errors": int(err or 0)} for n, c, avg, err in rows]

    daily = Counter(cn_date(at) for at in db.scalars(select(AuditLog.at).where(base)))
    return {
        "by_agent": grouped(AuditLog.agent),
        "by_tool": grouped(AuditLog.tool),
        "daily": [{"date": d.strftime("%m-%d"), "calls": daily[d]} for d in dates],
    }


@router.get("/services")
def services(db: Session = Depends(get_db), _: Staff = Depends(admin)):
    return [
        {"id": s.id, "name": s.name, "url": s.url, "tools": s.tools.split(","), "owner": s.owner, "enabled": s.enabled}
        for s in db.scalars(select(McpService).order_by(McpService.id)).all()
    ]


@router.post("/services/{service_id}/toggle")
def toggle_service(service_id: int, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    service = db.get(McpService, service_id)
    if not service:
        raise HTTPException(404, "服务不存在")
    service.enabled = not service.enabled
    db.commit()
    return {"enabled": service.enabled}


@router.get("/clients")
def clients(db: Session = Depends(get_db), _: Staff = Depends(admin)):
    return [
        {
            "id": c.id,
            "name": c.name,
            "token_prefix": c.token_prefix,
            "scopes": c.scopes.split(","),
            "created_at": iso(c.created_at),
        }
        for c in db.scalars(select(AgentClient).order_by(AgentClient.id)).all()
    ]


@router.post("/clients")
def issue_client(body: ClientIn, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    if db.scalar(select(AgentClient).where(AgentClient.name == body.name)):
        raise HTTPException(400, "同名智能体已存在")
    token, prefix, digest = new_agent_token()
    db.add(AgentClient(name=body.name, token_prefix=prefix, token_hash=digest, scopes=",".join(body.scopes)))
    db.commit()
    return {"token": token}
