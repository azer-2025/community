"""私人助理 · 居民端（A，D-136）：一句话建日程 / 提醒 / 待办（大模型解析、居民确认）、日历（周 / 月）、今日待办与勾选、
到点站内信提醒（services/assistant.py 的定时任务）、邮件和消息起草。数据存中台，换设备登录同一位居民即同步。
只能看、改自己的事项和草稿，别人的接口上和不存在一样返回 404。
"""

from datetime import date, timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..db import get_db
from ..deps import current_resident
from ..models.assistant import AssistantDraft, AssistantItem
from ..models.houses import Resident
from ..rules import assistant as rules
from ..serial.assistant import draft_out, item_out
from ..services import assistant as svc
from ..services.writing import chat
from ..timeutil import cn_date, utcnow

router = APIRouter(prefix="/api/assistant", tags=["私人助理"])
CALLER = "assistant"
LLM_TIMEOUT = 60
DRAFTS_KEEP = 50


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _need_llm() -> None:
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "AI 助理暂时不能用，可以手动添加")


def _item(db: Session, me: Resident, item_id: int) -> AssistantItem:
    r = db.get(AssistantItem, item_id)
    if not r or r.resident_id != me.id:
        raise HTTPException(404, "没有这条事项")
    return r


@router.get("/meta")
def meta(_: Resident = Depends(current_resident)):
    return {
        "kinds": rules.KINDS,
        "remind_before": {str(k): v for k, v in rules.REMIND_BEFORE.items()},
        "default_remind_before": rules.DEFAULT_REMIND_BEFORE,
        "draft_kinds": rules.DRAFT_KINDS,
        "draft_scenes": rules.DRAFT_SCENES,
        "draft_tones": rules.DRAFT_TONES,
        "say_max": rules.SAY_MAX,
        "points_max": rules.POINTS_MAX,
    }


class SayIn(BaseModel):
    text: str


@router.post("/parse")
async def parse(body: SayIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一句话 → 事项草稿（不存）。居民在确认页核对、改好后 POST /items。"""
    said = body.text.strip()
    if not said:
        raise HTTPException(400, "说一句要办的事吧")
    if len(said) > rules.SAY_MAX:
        raise HTTPException(400, f"一句话最多 {rules.SAY_MAX} 个字")
    _need_llm()
    reply, _ = await chat(db, _complete, CALLER, svc.parse_messages(said, utcnow()))
    try:
        p = svc.parse(reply, said)
    except ValueError as e:
        raise HTTPException(502, "没听明白，换个说法或者手动添加") from e
    return {
        "kind": p.kind,
        "title": p.title,
        "day": p.day.isoformat() if p.day else None,
        "time": p.time,
        "end_time": p.end_time,
        "remind_before": p.remind_before,
        "note": p.note,
        "missing": p.missing,
        "said": said,
    }


class ItemIn(BaseModel):
    kind: str
    title: str
    note: str = ""
    day: date | None = None
    time: str = Field("", description="北京时间 HH:MM；空是全天 / 没定时间")
    end_time: str = ""
    remind_before: int | None = Field(None, description="提前几分钟提醒；空是不提醒")
    said: str = Field("", max_length=200, description="一句话建的：居民原话")


@router.post("/items")
def create_item(body: ItemIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    item = AssistantItem(resident_id=me.id, said=body.said.strip())
    svc.apply(item, body.model_dump(), utcnow())
    db.add(item)
    db.commit()
    return item_out(item)


@router.get("/today")
def today(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    now = utcnow()
    got = svc.today_of(db, me, now)
    return {"date": cn_date(now).isoformat()} | {k: [item_out(r) for r in v] for k, v in got.items()}


@router.get("/items")
def items(start: date, end: date, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """日历：start～end（含）这几天的事项，周视图、月视图用。"""
    if end < start or (end - start) > timedelta(days=rules.RANGE_DAYS_MAX):
        raise HTTPException(400, f"一次最多看 {rules.RANGE_DAYS_MAX} 天")
    rows = db.scalars(
        select(AssistantItem)
        .where(AssistantItem.resident_id == me.id, AssistantItem.day >= start, AssistantItem.day <= end)
        .order_by(AssistantItem.day, AssistantItem.start_at, AssistantItem.id)
    )
    return {"items": [item_out(r) for r in rows]}


@router.get("/todos")
def todos(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """全部待办：没做完的在前，做完的最近 30 条。"""
    rows = list(
        db.scalars(select(AssistantItem).where(AssistantItem.resident_id == me.id, AssistantItem.kind == "todo"))
    )
    open_ = sorted((r for r in rows if not r.done), key=lambda r: (r.day is None, r.day or date.max, r.id))
    done = sorted((r for r in rows if r.done), key=lambda r: r.done_at or r.updated_at, reverse=True)[:30]
    return {"open": [item_out(r) for r in open_], "done": [item_out(r) for r in done]}


@router.get("/items/{item_id}")
def get_item(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return item_out(_item(db, me, item_id))


@router.put("/items/{item_id}")
def update_item(item_id: int, body: ItemIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    item = _item(db, me, item_id)
    svc.apply(item, body.model_dump(), utcnow())
    db.commit()
    return item_out(item)


class DoneIn(BaseModel):
    done: bool = True


@router.post("/items/{item_id}/done")
def set_done(item_id: int, body: DoneIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    item = _item(db, me, item_id)
    item.done = body.done
    item.done_at = utcnow() if body.done else None
    item.updated_at = utcnow()
    db.commit()
    return item_out(item)


@router.delete("/items/{item_id}", status_code=204)
def delete_item(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    db.delete(_item(db, me, item_id))
    db.commit()


# ---- 起草 ----


class DraftIn(BaseModel):
    kind: str = "message"
    scene: str
    tone: str = "warm"
    to: str = Field("", max_length=40)
    points: str


@router.post("/drafts")
async def create_draft(body: DraftIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    if body.kind not in rules.DRAFT_KINDS or body.scene not in rules.DRAFT_SCENES or body.tone not in rules.DRAFT_TONES:
        raise HTTPException(400, "类型、场景或语气选得不对")
    points = body.points.strip()
    if not points:
        raise HTTPException(400, "写几句要点吧")
    if len(points) > rules.POINTS_MAX:
        raise HTTPException(400, f"要点最多 {rules.POINTS_MAX} 个字")
    _need_llm()
    messages = svc.draft_messages(body.kind, body.scene, body.tone, body.to.strip(), points)
    reply, _ = await chat(db, _complete, CALLER, messages)
    subject, content = svc.parse_draft(reply)
    if not content:
        raise HTTPException(502, "没写出来，请再试一次")
    d = AssistantDraft(
        resident_id=me.id,
        kind=body.kind,
        scene=body.scene,
        tone=body.tone,
        to=body.to.strip(),
        points=points,
        subject=subject if body.kind == "email" else "",
        content=content,
    )
    db.add(d)
    db.commit()
    return draft_out(d)


@router.get("/drafts")
def drafts(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(AssistantDraft)
        .where(AssistantDraft.resident_id == me.id)
        .order_by(AssistantDraft.id.desc())
        .limit(DRAFTS_KEEP)
    )
    return {"items": [draft_out(d) for d in rows]}


def _draft(db: Session, me: Resident, draft_id: int) -> AssistantDraft:
    d = db.get(AssistantDraft, draft_id)
    if not d or d.resident_id != me.id:
        raise HTTPException(404, "没有这份草稿")
    return d


@router.get("/drafts/{draft_id}")
def get_draft(draft_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return draft_out(_draft(db, me, draft_id))


@router.delete("/drafts/{draft_id}", status_code=204)
def delete_draft(draft_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    db.delete(_draft(db, me, draft_id))
    db.commit()
