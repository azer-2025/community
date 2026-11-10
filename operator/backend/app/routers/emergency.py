from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import audit, module
from ..models import Agent, AuditLog, Community, User
from ..serial import user_brief
from ..services import get_setting, platform_on, set_setting
from ..timeutil import iso

router = APIRouter(prefix="/api/emergency", tags=["应急管理"])
FALLBACK_KEY = "emergency_fallback"
DEFAULT_FALLBACK = (
    "智能助手正在维护，暂时不能使用。报修请拨打物业服务电话，其他事项请到社区党群服务中心或联系您的网格员。"
)


@router.get("")
def status(user: User = Depends(module("emergency")), db: Session = Depends(get_db)):
    logs = db.scalars(
        select(AuditLog).where(AuditLog.module == "emergency").order_by(AuditLog.at.desc()).limit(20)
    ).all()
    return {
        "platform_ai_enabled": platform_on(db),
        "fallback": get_setting(db, FALLBACK_KEY, DEFAULT_FALLBACK),
        "agents": [
            {
                "id": a.id,
                "name": a.name,
                "status": a.status,
                "status_name": rules.AGENT_STATUS[a.status],
                "enabled": a.enabled,
                "scene_name": rules.SCENES[a.scene],
                "communities": len(a.communities),
            }
            for a in db.scalars(select(Agent).where(Agent.status.in_(("testing", "gray", "online"))).order_by(Agent.id))
        ],
        "communities": [
            {"id": c.id, "name": c.name, "ai_enabled": c.ai_enabled, "active": c.active}
            for c in db.scalars(select(Community).order_by(Community.id))
        ],
        "logs": [
            {
                "id": r.id,
                "action": r.action,
                "target": r.target,
                "detail": r.detail,
                "actor": user_brief(r.actor),
                "at": iso(r.at),
            }
            for r in logs
        ],
    }


class PlatformIn(BaseModel):
    enabled: bool
    reason: str = Field("", max_length=200)


@router.post("/platform")
def platform(body: PlatformIn, user: User = Depends(module("emergency", write=True)), db: Session = Depends(get_db)):
    if user.role != "admin":
        raise HTTPException(403, "全平台关停只有管理员能操作")
    if not body.enabled and not body.reason.strip():
        raise HTTPException(400, "紧急关停要写原因")
    set_setting(db, "platform_ai_enabled", "1" if body.enabled else "0")
    audit(db, user, "emergency", "恢复全平台 AI" if body.enabled else "关停全平台 AI", "全平台", body.reason)
    db.commit()
    return {"ok": True}


class FallbackIn(BaseModel):
    text: str = Field(min_length=1, max_length=300)


@router.put("/fallback")
def fallback(body: FallbackIn, user: User = Depends(module("emergency", write=True)), db: Session = Depends(get_db)):
    """AI 不可用时居民看到的兜底话术（引导到人工渠道）。"""
    set_setting(db, FALLBACK_KEY, body.text)
    audit(db, user, "emergency", "修改应急兜底话术", "全平台", body.text)
    db.commit()
    return {"ok": True}
