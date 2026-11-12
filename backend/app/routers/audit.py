from collections import Counter
from datetime import datetime, timedelta
from time import perf_counter
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.audit import AgentClient, AuditLog, McpService
from ..models.houses import Resident
from ..models.staff import Staff
from ..services import audit as audit_service
from ..services import mcp_registry
from ..timeutil import cn_date, cn_day_start, cn_today, iso, utcnow

router = APIRouter(prefix="/api/platform", tags=["平台：审计与计量"])
# 内部接口：main.py 挂到 /api/internal/platform，只认服务令牌。网关的注册表（A2-15）等从这里读。
internal = APIRouter(prefix="/platform", tags=["内部：平台"])
admin = require()  # 仅平台管理员


class ClientIn(BaseModel):
    name: str = Field(min_length=2, max_length=40)
    scopes: list[str]


class AuthIn(BaseModel):
    token: str = Field(max_length=200)
    resident_token: str = Field("", max_length=500)  # 居民在对话时带上；网关据此注入居民身份（A2-17）
    merchant_token: str = Field("", max_length=500)  # 商户端和 AI 店长对话时带上；网关注入商户账号（D-216）


class KeyIn(BaseModel):
    """写类工具的一个幂等键（A2-21）。resident_id 为 0 表示没有居民身份。"""

    agent: str = Field(max_length=40)
    resident_id: int = Field(ge=0)
    tool: str = Field(max_length=60)
    key: str = Field(min_length=1, max_length=64)


class KeyResultIn(KeyIn):
    result: dict[str, Any]


class AuditIn(BaseModel):
    """网关写的一条审计。鉴权被拒时 service、tool、risk 为空（A2-14）。"""

    trace_id: str = Field(max_length=32)
    agent: str = Field("", max_length=40)
    resident_id: int | None = None
    service: str = Field("", max_length=40)
    tool: str = Field("", max_length=60)
    risk: Literal["read", "write", "trade", ""] = ""
    duration_ms: int = Field(0, ge=0)
    ok: bool
    error: str = ""
    params: dict[str, Any] = {}
    source: str = Field("", max_length=60)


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
        "params": a.params,
        "source": a.source,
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
    clash = audit_service.clashing_tools(db, body.name, found["tools"])
    if clash:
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
            "enabled": c.enabled,
        }
        for c in db.scalars(select(AgentClient).order_by(AgentClient.id)).all()
    ]


@router.post("/clients")
def issue_client(body: ClientIn, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    try:
        return {"token": audit_service.issue_client(db, body.name, body.scopes)}
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/clients/{client_id}/toggle")
def toggle_client(client_id: int, db: Session = Depends(get_db), _: Staff = Depends(admin)):
    """停用 / 启用智能体令牌；停用后网关拒绝它的每一次调用并记审计（A2-13、A2-14）。"""
    client = db.get(AgentClient, client_id)
    if not client:
        raise HTTPException(404, "智能体不存在")
    client.enabled = not client.enabled
    db.commit()
    return {"enabled": client.enabled}


@internal.get("/ping")
def internal_ping():
    """确认中台地址和服务令牌配对了：MCP 服务、网关部署后可以先调它试一下。"""
    return {"ok": True}


@internal.post("/agent-auth")
def agent_auth(body: AuthIn, db: Session = Depends(get_db)):
    """网关校验智能体令牌（A2-13），带了居民会话令牌的再解析居民和房屋（A2-17）。

    校验结果是数据不是错误：通过返回智能体、可调用的服务和居民身份，不通过返回原因，由网关拒绝并记审计。
    """
    result = audit_service.authenticate(db, body.token, body.resident_token, body.merchant_token)
    if not result.ok:
        return {"ok": False, "agent": result.agent, "reason": result.reason}
    return {
        "ok": True,
        "agent": result.agent,
        "scopes": list(result.scopes),
        "user_id": result.user_id,
        "household_id": result.household_id,
        "merchant_user_id": result.merchant_user_id,
    }


@internal.get("/services")
def registry(db: Session = Depends(get_db)):
    """网关的服务注册表（A2-15）：启用的服务、地址、请求头（密钥仍是 ${变量名}，网关连接时换真值）和登记过的工具。

    网关只转发这里登记过的工具：服务新加了工具，要在后台「刷新工具」之后才对智能体可见。
    """
    return [
        {
            "name": s.name,
            "url": s.url,
            "headers": s.headers,
            "tools": [{"name": t["name"], "risk": t["risk"]} for t in s.tool_specs],
        }
        for s in db.scalars(select(McpService).where(McpService.enabled).order_by(McpService.id)).all()
    ]


@internal.post("/idempotency/claim")
def claim_key(body: KeyIn, db: Session = Depends(get_db)):
    """网关调写类工具前占住幂等键（A2-21）：new 去调工具；pending 同一个键正在调用；done 带回第一次的结果。"""
    claim = audit_service.claim_key(db, body.agent, body.resident_id, body.tool, body.key)
    return {"state": claim.state, "result": claim.result}


@internal.post("/idempotency/finish")
def finish_key(body: KeyResultIn, db: Session = Depends(get_db)):
    try:
        audit_service.finish_key(db, body.agent, body.resident_id, body.tool, body.key, body.result)
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    return {"ok": True}


@internal.post("/idempotency/release")
def release_key(body: KeyIn, db: Session = Depends(get_db)):
    audit_service.release_key(db, body.agent, body.resident_id, body.tool, body.key)
    return {"ok": True}


@internal.post("/audit", status_code=201)
def write_audit(body: AuditIn, db: Session = Depends(get_db)):
    """网关每次调用工具、每次拒绝都写一条（A2-11、A2-14）；参数和错误在这里脱敏后入库（A2-12）。"""
    if body.resident_id is not None and db.get(Resident, body.resident_id) is None:
        raise HTTPException(422, f"居民 {body.resident_id} 不存在")
    log = audit_service.write_log(db, **body.model_dump())
    return {"id": log.id}
