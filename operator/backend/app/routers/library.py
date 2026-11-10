from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import audit, module
from ..models import AgentTemplate, Phrase, User
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/library", tags=["模板与话术"])


def tpl_out(t: AgentTemplate) -> dict:
    return {
        "id": t.id,
        "name": t.name,
        "scene": t.scene,
        "scene_name": rules.SCENES[t.scene],
        "audience": t.audience,
        "audience_name": rules.AUDIENCES[t.audience],
        "description": t.description,
        "prompt": t.prompt,
        "welcome": t.welcome,
        "fallback": t.fallback,
        "tools": t.tools,
        "capabilities": t.capabilities,
        "used": t.used,
        "updated_at": iso(t.updated_at),
    }


@router.get("/templates")
def templates(user: User = Depends(module("agents")), db: Session = Depends(get_db)):
    return [tpl_out(t) for t in db.scalars(select(AgentTemplate).order_by(AgentTemplate.id))]


class TplIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    scene: str
    audience: str
    description: str = Field("", max_length=200)
    prompt: str = Field(min_length=1, max_length=8000)
    welcome: str = Field("", max_length=500)
    fallback: str = Field(min_length=1, max_length=500)
    tools: list[str] = []
    capabilities: dict = {}


def check_tpl(body: TplIn) -> None:
    if body.scene not in rules.SCENES or body.audience not in rules.AUDIENCES:
        raise HTTPException(400, "场景或服务对象不认识")
    if set(body.tools) - set(rules.TOOLS):
        raise HTTPException(400, "有不认识的工具")


@router.post("/templates")
def create_tpl(body: TplIn, user: User = Depends(module("library", write=True)), db: Session = Depends(get_db)):
    check_tpl(body)
    t = AgentTemplate(**body.model_dump())
    db.add(t)
    audit(db, user, "library", "新增模板", body.name)
    db.commit()
    return {"id": t.id}


@router.put("/templates/{tid}")
def update_tpl(
    tid: int, body: TplIn, user: User = Depends(module("library", write=True)), db: Session = Depends(get_db)
):
    t = db.get(AgentTemplate, tid)
    if not t:
        raise HTTPException(404, "没有这个模板")
    check_tpl(body)
    for k, v in body.model_dump().items():
        setattr(t, k, v)
    t.updated_at = utcnow()
    audit(db, user, "library", "修改模板", body.name)
    db.commit()
    return {"ok": True}


def phrase_out(p: Phrase) -> dict:
    return {
        "id": p.id,
        "kind": p.kind,
        "kind_name": rules.PHRASE_KINDS[p.kind],
        "title": p.title,
        "text": p.text,
        "scenes": p.scenes,
        "scene_names": [rules.SCENES[s] for s in p.scenes],
        "updated_at": iso(p.updated_at),
    }


@router.get("/phrases")
def phrases(user: User = Depends(module("agents")), db: Session = Depends(get_db)):
    return [phrase_out(p) for p in db.scalars(select(Phrase).order_by(Phrase.kind, Phrase.id))]


class PhraseIn(BaseModel):
    kind: str
    title: str = Field(min_length=1, max_length=60)
    text: str = Field(min_length=1, max_length=500)
    scenes: list[str] = []


@router.post("/phrases")
def create_phrase(body: PhraseIn, user: User = Depends(module("library", write=True)), db: Session = Depends(get_db)):
    if body.kind not in rules.PHRASE_KINDS or set(body.scenes) - set(rules.SCENES):
        raise HTTPException(400, "类型或场景不认识")
    p = Phrase(**body.model_dump(), updated_by=user.id)
    db.add(p)
    audit(db, user, "library", "新增话术", body.title)
    db.commit()
    return {"id": p.id}


@router.put("/phrases/{pid}")
def update_phrase(
    pid: int, body: PhraseIn, user: User = Depends(module("library", write=True)), db: Session = Depends(get_db)
):
    p = db.get(Phrase, pid)
    if not p:
        raise HTTPException(404, "没有这条话术")
    if body.kind not in rules.PHRASE_KINDS or set(body.scenes) - set(rules.SCENES):
        raise HTTPException(400, "类型或场景不认识")
    for k, v in body.model_dump().items():
        setattr(p, k, v)
    p.updated_by, p.updated_at = user.id, utcnow()
    audit(db, user, "library", "修改话术", body.title)
    db.commit()
    return {"ok": True}


@router.delete("/phrases/{pid}")
def delete_phrase(pid: int, user: User = Depends(module("library", write=True)), db: Session = Depends(get_db)):
    p = db.get(Phrase, pid)
    if not p:
        raise HTTPException(404, "没有这条话术")
    audit(db, user, "library", "删除话术", p.title)
    db.delete(p)
    db.commit()
    return {"ok": True}
