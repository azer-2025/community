from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import audit, module
from ..models import Agent, AuditLog, Community, DailyStat, User
from ..security import hash_password
from ..serial import community_out, user_brief, user_out
from ..services import agent_live
from ..timeutil import cn_today, iso

router = APIRouter(prefix="/api/tenants", tags=["小区与权限"])


@router.get("/communities")
def communities(user: User = Depends(module("dashboard")), db: Session = Depends(get_db)):
    since = cn_today() - timedelta(days=6)
    week = dict(
        db.execute(
            select(DailyStat.community_id, func.sum(DailyStat.conversations))
            .where(DailyStat.day >= since)
            .group_by(DailyStat.community_id)
        ).all()
    )
    agents = db.scalars(select(Agent)).all()
    out = []
    for c in db.scalars(select(Community).order_by(Community.id)):
        mine = [a for a in agents if c.id in a.communities]
        out.append(
            {
                **community_out(c),
                "agents": [
                    {"id": a.id, "name": a.name, "gray": c.id in a.gray_communities, "live": agent_live(db, a, c)}
                    for a in mine
                ],
                "conversations_7d": week.get(c.id, 0),
            }
        )
    return out


class CommunityIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    district: str = Field("", max_length=60)
    households: int = Field(0, ge=0, le=100000)
    contact: str = Field("", max_length=60)


@router.post("/communities")
def create_community(
    body: CommunityIn, user: User = Depends(module("tenants", write=True)), db: Session = Depends(get_db)
):
    if db.scalar(select(Community.id).where(Community.name == body.name)):
        raise HTTPException(409, "已经有这个小区了")
    c = Community(**body.model_dump())
    db.add(c)
    audit(db, user, "tenants", "开通小区", body.name)
    db.commit()
    return {"id": c.id}


@router.put("/communities/{cid}")
def update_community(
    cid: int, body: CommunityIn, user: User = Depends(module("tenants", write=True)), db: Session = Depends(get_db)
):
    c = db.get(Community, cid)
    if not c:
        raise HTTPException(404, "没有这个小区")
    for k, v in body.model_dump().items():
        setattr(c, k, v)
    audit(db, user, "tenants", "修改小区", body.name)
    db.commit()
    return {"ok": True}


class CommunityToggle(BaseModel):
    active: bool | None = None
    ai_enabled: bool | None = None
    reason: str = Field("", max_length=200)


@router.post("/communities/{cid}/toggle")
def toggle_community(
    cid: int,
    body: CommunityToggle,
    user: User = Depends(module("emergency", write=True)),
    db: Session = Depends(get_db),
):
    """停用小区服务（tenants）或一键关停整个小区的 AI（emergency）。"""
    c = db.get(Community, cid)
    if not c:
        raise HTTPException(404, "没有这个小区")
    if body.active is not None:
        if user.role != "admin":
            raise HTTPException(403, "只有管理员能停用、恢复小区服务")
        c.active = body.active
        audit(db, user, "tenants", "恢复小区服务" if body.active else "停用小区服务", c.name, body.reason)
    if body.ai_enabled is not None:
        if not body.ai_enabled and not body.reason.strip():
            raise HTTPException(400, "紧急关停要写原因")
        c.ai_enabled = body.ai_enabled
        audit(db, user, "emergency", "恢复小区 AI" if body.ai_enabled else "关停小区 AI", c.name, body.reason)
    db.commit()
    return {"ok": True}


# ---------- 账号 ----------


@router.get("/users")
def users(user: User = Depends(module("tenants")), db: Session = Depends(get_db)):
    return [user_out(u) for u in db.scalars(select(User).order_by(User.id))]


class UserIn(BaseModel):
    username: str = Field(min_length=2, max_length=40, pattern=r"^[a-z0-9_]+$")
    name: str = Field(min_length=1, max_length=40)
    role: str
    password: str = Field("", max_length=64)


@router.post("/users")
def create_user(body: UserIn, user: User = Depends(module("tenants", write=True)), db: Session = Depends(get_db)):
    if user.role != "admin":
        raise HTTPException(403, "只有管理员能新增账号")
    if body.role not in rules.ROLES:
        raise HTTPException(400, "不认识的角色")
    if len(body.password) < 8:
        raise HTTPException(400, "初始密码至少 8 位")
    if db.scalar(select(User.id).where(User.username == body.username)):
        raise HTTPException(409, "这个用户名已经有人用了")
    u = User(username=body.username, name=body.name, role=body.role, password_hash=hash_password(body.password))
    db.add(u)
    audit(db, user, "tenants", "新增账号", f"{body.username}（{rules.ROLES[body.role]}）")
    db.commit()
    return {"id": u.id}


class UserEdit(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    role: str
    active: bool
    password: str = Field("", max_length=64)


@router.put("/users/{uid}")
def update_user(
    uid: int, body: UserEdit, user: User = Depends(module("tenants", write=True)), db: Session = Depends(get_db)
):
    if user.role != "admin":
        raise HTTPException(403, "只有管理员能改账号")
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "没有这个账号")
    if body.role not in rules.ROLES:
        raise HTTPException(400, "不认识的角色")
    if u.id == user.id and (body.role != "admin" or not body.active):
        raise HTTPException(400, "不能停用自己或去掉自己的管理员权限")
    changes = []
    if u.role != body.role:
        changes.append(f"角色 {rules.ROLES[u.role]} → {rules.ROLES[body.role]}")
    if u.active != body.active:
        changes.append("启用" if body.active else "停用")
    u.name, u.role, u.active = body.name, body.role, body.active
    if body.password:
        if len(body.password) < 8:
            raise HTTPException(400, "密码至少 8 位")
        u.password_hash = hash_password(body.password)
        changes.append("重置密码")
    audit(db, user, "tenants", "修改账号", u.username, "；".join(changes))
    db.commit()
    return {"ok": True}


# ---------- 审计日志 ----------


@router.get("/audit")
def audit_logs(
    module_name: str | None = None,
    actor_id: int | None = None,
    q: str = "",
    page: int = 1,
    size: int = 30,
    user: User = Depends(module("tenants")),
    db: Session = Depends(get_db),
):
    stmt = select(AuditLog).order_by(AuditLog.at.desc())
    if module_name:
        stmt = stmt.where(AuditLog.module == module_name)
    if actor_id:
        stmt = stmt.where(AuditLog.actor_id == actor_id)
    if q:
        stmt = stmt.where(AuditLog.target.contains(q) | AuditLog.detail.contains(q) | AuditLog.action.contains(q))
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = db.scalars(stmt.offset((page - 1) * size).limit(size)).all()
    return {
        "total": total,
        "items": [
            {
                "id": r.id,
                "module": r.module,
                "module_name": rules.MODULES.get(r.module, r.module),
                "action": r.action,
                "target": r.target,
                "detail": r.detail,
                "actor": user_brief(r.actor),
                "at": iso(r.at),
            }
            for r in rows
        ],
    }
