from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import audit, current_user
from ..models import Community, KnowledgeBase, User
from ..security import check_password, create_token, hash_password
from ..serial import community_out, user_out
from ..services import platform_on
from ..timeutil import utcnow

router = APIRouter(prefix="/api", tags=["登录"])


class LoginIn(BaseModel):
    username: str
    password: str


@router.post("/auth/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    u = db.scalar(select(User).where(User.username == body.username.strip()))
    if not u or not check_password(body.password, u.password_hash):
        raise HTTPException(400, "账号或密码不对")
    if not u.active:
        raise HTTPException(400, "这个账号已停用，请联系管理员")
    u.last_login_at = utcnow()
    audit(db, u, "tenants", "登录", u.username)
    db.commit()
    return {"token": create_token(u.id), "user": user_out(u)}


@router.get("/auth/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


class PasswordIn(BaseModel):
    old: str
    new: str = Field(min_length=8, max_length=64)


@router.post("/auth/password")
def change_password(body: PasswordIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not check_password(body.old, user.password_hash):
        raise HTTPException(400, "原密码不对")
    user.password_hash = hash_password(body.new)
    audit(db, user, "tenants", "修改密码", user.username)
    db.commit()
    return {"ok": True}


@router.get("/meta")
def meta(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """页面下拉框、标签用的口径和基础数据。"""
    return {
        "agent_status": rules.AGENT_STATUS,
        "agent_flow": rules.AGENT_FLOW,
        "scenes": rules.SCENES,
        "audiences": rules.AUDIENCES,
        "entries": rules.ENTRIES,
        "tools": rules.TOOLS,
        "kb_scopes": rules.KB_SCOPES,
        "kb_folders": rules.KB_FOLDERS,
        "doc_status": rules.DOC_STATUS,
        "outcomes": rules.OUTCOMES,
        "verdicts": rules.VERDICTS,
        "rule_categories": rules.RULE_CATEGORIES,
        "rule_actions": rules.RULE_ACTIONS,
        "alert_kinds": rules.ALERT_KINDS,
        "alert_levels": rules.ALERT_LEVELS,
        "alert_status": rules.ALERT_STATUS,
        "feedback_sources": rules.FEEDBACK_SOURCES,
        "feedback_tags": rules.FEEDBACK_TAGS,
        "feedback_status": rules.FEEDBACK_STATUS,
        "resolutions": rules.RESOLUTIONS,
        "phrase_kinds": rules.PHRASE_KINDS,
        "roles": rules.ROLES,
        "modules": rules.MODULES,
        "role_modules": rules.ROLE_MODULES,
        "communities": [community_out(c) for c in db.scalars(select(Community).order_by(Community.id))],
        "users": [{"id": u.id, "name": u.name, "role": u.role} for u in db.scalars(select(User).where(User.active))],
        "kbs": [
            {"id": k.id, "name": k.name, "scope": k.scope, "community_id": k.community_id}
            for k in db.scalars(select(KnowledgeBase).order_by(KnowledgeBase.id))
        ],
        "platform_ai_enabled": platform_on(db),
    }
