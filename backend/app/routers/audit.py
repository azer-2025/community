from collections import Counter
from datetime import datetime, timedelta
from time import perf_counter
from typing import Any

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
from ..services import mcp_registry
from ..timeutil import cn_date, cn_day_start, cn_today, iso, utcnow

router = APIRouter(prefix="/api/platform", tags=["平台：审计与计量"])
# 内部接口：main.py 挂到 /api/internal/platform，只认服务令牌。网关的注册表（A2-15）等从这里读。
internal = APIRouter(prefix="/platform", tags=["内部：平台"])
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


CATEGORIES = ("身份", "报修", "通知", "养老", "客服", "知识", "地图", "其他")
NAME = r"^[a-z][a-z0-9-]{1,39}$"


class ServiceIn(BaseModel):
    url: str = Field(pattern=r"^https?://", max_length=200)
    headers: dict[str, str] = {}


class ServiceCreate(ServiceIn):
    name: str = Field(pattern=NAME)
    title: str = Field(min_length=2, max_length=40)
    summary: str = Field("", max_length=300)
    category: str = "其他"


class TryIn(BaseModel):
    tool: str
    arguments: dict[str, Any] = {}


def service_out(s: McpService, stats: dict[str, Any]) -> dict:
    return {
        "id": s.id,
        "name": s.name,
        "title": s.title or s.name,
        "summary": s.summary,
        "category": s.category,
        "kind": s.kind,
        "url": s.url,
        "header_keys": sorted(s.headers),
        "env_vars": mcp_registry.env_vars(s.url, s.headers),
        "tools": s.tool_specs,
        "synced_at": iso(s.synced_at) if s.synced_at else None,
        "owner": s.owner,
        "enabled": s.enabled,
        "stats": stats,
    }


def service_stats(db: Session) -> dict[str, dict[str, Any]]:
    """近 7 天（北京时间整天，含今天）每个服务的调用量、失败数、平均耗时、每天调用数和各工具调用数。"""
    dates = [cn_today() - timedelta(days=i) for i in range(6, -1, -1)]
    rows = db.execute(
        select(AuditLog.service, AuditLog.tool, AuditLog.at, AuditLog.ok, AuditLog.duration_ms).where(
            AuditLog.at >= cn_day_start(dates[0])
        )
    ).all()
    out: dict[str, dict[str, Any]] = {}
    for service, tool, at, ok, ms in rows:
        st = out.setdefault(service, {"calls": 0, "errors": 0, "ms": 0, "daily": Counter(), "by_tool": Counter()})
        st["calls"] += 1
        st["errors"] += 0 if ok else 1
        st["ms"] += ms
        st["daily"][cn_date(at)] += 1
        st["by_tool"][tool] += 1
    return {
        name: {
            "calls": st["calls"],
            "errors": st["errors"],
            "avg_ms": round(st["ms"] / st["calls"]),
            "daily": [st["daily"][d] for d in dates],
            "by_tool": dict(st["by_tool"]),
        }
        for name, st in out.items()
    }


EMPTY_STATS = {"calls": 0, "errors": 0, "avg_ms": 0, "daily": [0] * 7, "by_tool": {}}


def get_service(db: Session, service_id: int) -> McpService:
    service = db.get(McpService, service_id)
    if not service:
        raise HTTPException(404, "服务不存在")
    return service


async def probe_or_400(url: str, headers: dict[str, str]) -> dict[str, Any]:
    try:
        return await mcp_registry.probe(url, headers)
    except mcp_registry.McpError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/services")
def services(db: Session = Depends(get_db), _: Staff = Depends(admin)):
    stats = service_stats(db)
    return [
        service_out(s, stats.get(s.name, EMPTY_STATS))
        for s in db.scalars(select(McpService).order_by(McpService.kind, McpService.id)).all()
    ]


@router.post("/services/probe")
async def probe_service(body: ServiceIn, _: Staff = Depends(admin)):
    """接入前先连一次：看得到工具清单再决定接不接。"""
    return await probe_or_400(body.url, body.headers)


@router.post("/services")
async def create_service(body: ServiceCreate, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    if body.category not in CATEGORIES:
        raise HTTPException(400, "分类不对")
    if db.scalar(select(McpService).where(McpService.name == body.name)):
        raise HTTPException(400, "服务名已存在")
    found = await probe_or_400(body.url, body.headers)
    taken = {spec["name"] for s in db.scalars(select(McpService)).all() for spec in s.tool_specs}
    clash = sorted(taken & {t["name"] for t in found["tools"]})
    if clash:
        # 网关按工具名转发，全部服务里工具名必须唯一（docs/mcp-tools/README.md）
        raise HTTPException(400, f"工具名和已接入的服务重复：{'、'.join(clash)}")
    service = McpService(
        name=body.name,
        title=body.title,
        summary=body.summary or found["instructions"],
        category=body.category,
        kind="external",
        url=body.url,
        headers=body.headers,
        tool_specs=found["tools"],
        synced_at=utcnow(),
        owner="第三方",
        enabled=False,  # 接入后先停用，给智能体令牌加好权限再启用
    )
    db.add(service)
    db.commit()
    return service_out(service, EMPTY_STATS)


@router.post("/services/{service_id}/sync")
async def sync_service(service_id: int, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    """重新连服务读工具清单。"""
    service = get_service(db, service_id)
    found = await probe_or_400(service.url, service.headers)
    service.tool_specs = found["tools"]
    service.synced_at = utcnow()
    db.commit()
    return {"tools": service.tool_specs, "synced_at": iso(service.synced_at)}


@router.post("/services/{service_id}/try")
async def try_tool(service_id: int, body: TryIn, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    """后台试调工具。只放只读工具：写、交易类会改业务数据，后台试调没有居民身份也没有幂等键。"""
    service = get_service(db, service_id)
    spec = next((t for t in service.tool_specs if t["name"] == body.tool), None)
    if spec is None:
        raise HTTPException(404, "这个服务没有该工具，先刷新工具清单")
    if spec["risk"] != "read":
        raise HTTPException(400, "写、交易类工具不在后台试调")
    started = perf_counter()
    try:
        result = await mcp_registry.call(service.url, service.headers, body.tool, body.arguments)
    except mcp_registry.McpError as e:
        raise HTTPException(400, str(e)) from e
    return {**result, "duration_ms": round((perf_counter() - started) * 1000)}


@router.post("/services/{service_id}/toggle")
def toggle_service(service_id: int, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    service = get_service(db, service_id)
    service.enabled = not service.enabled
    db.commit()
    return {"enabled": service.enabled}


@router.delete("/services/{service_id}")
def delete_service(service_id: int, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    service = get_service(db, service_id)
    if service.kind != "external":
        raise HTTPException(400, "自建服务不能在后台移除")
    db.delete(service)
    db.commit()
    return {"ok": True}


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


@internal.get("/ping")
def internal_ping():
    """确认中台地址和服务令牌配对了：MCP 服务、网关部署后可以先调它试一下。"""
    return {"ok": True}
