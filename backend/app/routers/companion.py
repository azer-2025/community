"""老人陪伴（D-134）：居民端接口，用居民会话令牌。规则见 docs/rules/companion.md。

老人自己：陪伴聊天（打字或按住说话 → 语音识别 → 回复并打情绪）、读报、听戏曲目、收子女留言。
家属（同户成员、授权家属）：给老人留文字或语音、看老人的情绪周报（看不到聊天内容）。
"""

import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.companion import CompanionMessage, CompanionOpera, CompanionTurn
from ..models.houses import Resident
from ..rules import companion as rules
from ..serial.companion import BUCKET, message_out, opera_out, paper_out, turn_out
from ..services import companion as service
from ..storage import client as storage
from ..timeutil import cn_today, utcnow

router = APIRouter(prefix="/api/companion", tags=["老人陪伴"])


@router.get("/home")
def home(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """首页：称呼、没听的留言、最近一句的情绪、我能照看的老人。"""
    last = db.scalar(
        select(CompanionTurn)
        .where(CompanionTurn.resident_id == me.id, CompanionTurn.role == "elder")
        .order_by(CompanionTurn.id.desc())
    )
    return {
        "name": me.name,
        "unplayed": service.unplayed(db, me.id),
        "last_mood": last.mood if last else "",
        "last_mood_name": rules.MOODS.get(last.mood, "") if last else "",
        "elders": [{"id": r.id, "name": r.name, "kind": kind} for r, kind in service.elders_of(db, me)],
        "moods": rules.MOODS,
        "voice_seconds_max": rules.VOICE_SECONDS_MAX,
    }


# ---- 陪伴聊天 ----


@router.get("/turns")
def turns(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """最近的聊天（只有本人看得到）。"""
    rows = db.scalars(
        select(CompanionTurn).where(CompanionTurn.resident_id == me.id).order_by(CompanionTurn.id.desc()).limit(40)
    ).all()
    return [turn_out(t) for t in reversed(rows)]


@router.post("/asr")
async def asr(
    file: UploadFile = File(description="按住说话录的一段音"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """录音转文字（几秒）：返回识别出的话，老人看一眼再发。"""
    data = await file.read(rules.VOICE_MB_MAX * 1024 * 1024 + 1)
    kind = service.check_audio(data, file.content_type or "")
    text = service.transcribe(db, data, kind)
    db.commit()  # 语音识别的用量记录
    if not text:
        raise HTTPException(400, "没听清，请靠近手机再说一次")
    return {"text": text[: rules.CHAT_TEXT_MAX]}


class ChatIn(BaseModel):
    text: str = Field(max_length=rules.CHAT_TEXT_MAX * 2)
    source: str = Field("text", pattern="^(text|voice)$")


@router.post("/chat")
async def chat(body: ChatIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """老人说一句 → 陪伴回一句（几秒），返回两句和告诉了几位家属（连着低落时）。"""
    mine, ai, told = await service.chat(db, me, body.text, body.source)
    return {"turns": [turn_out(mine), turn_out(ai)], "family_told": told}


# ---- 读报、听戏 ----


@router.post("/paper")
async def paper(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """今天的读报稿：一天生成一次，再点直接返回。"""
    return paper_out(await service.paper(db, me))


@router.get("/operas")
def operas(db: Session = Depends(get_db), _: Resident = Depends(current_resident)):
    rows = db.scalars(select(CompanionOpera).order_by(CompanionOpera.sort, CompanionOpera.id))
    return [opera_out(o) for o in rows]


# ---- 子女留言 ----


def _names(db: Session, ids: set[int]) -> dict[int, Resident]:
    if not ids:
        return {}
    return {r.id: r for r in db.scalars(select(Resident).where(Resident.id.in_(ids)))}


@router.get("/messages")
def messages(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """老人收到的留言（最近 MESSAGE_KEEP_DAYS 天）。"""
    since = utcnow() - timedelta(days=rules.MESSAGE_KEEP_DAYS)
    rows = db.scalars(
        select(CompanionMessage)
        .where(CompanionMessage.elder_id == me.id, CompanionMessage.created_at >= since)
        .order_by(CompanionMessage.id.desc())
    ).all()
    names = _names(db, {m.from_id for m in rows})
    return [message_out(m, names.get(m.from_id)) for m in rows]


@router.post("/messages/{message_id}/played")
def played(message_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    m = db.get(CompanionMessage, message_id)
    if m is None or m.elder_id != me.id:
        raise HTTPException(404, "没有这条留言")
    if m.played_at is None:
        m.played_at = utcnow()
        db.commit()
    return message_out(m, db.get(Resident, m.from_id))


@router.post("/messages")
async def leave_message(
    elder_id: int = Form(),
    text: str = Form(""),
    seconds: int = Form(0),
    file: UploadFile | None = File(None, description="语音留言，可不传"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """家属给老人留言：文字、语音，或都有。"""
    elder = service.elder_for(db, me, elder_id)
    text = text.strip()
    if len(text) > rules.MESSAGE_TEXT_MAX:
        raise HTTPException(400, f"文字最多 {rules.MESSAGE_TEXT_MAX} 个字")
    key, kind = "", ""
    if file is not None:
        data = await file.read(rules.VOICE_MB_MAX * 1024 * 1024 + 1)
        kind = service.check_audio(data, file.content_type or "")
        key = f"{cn_today():%Y/%m/%d}/{uuid.uuid4().hex}{rules.AUDIO_SUFFIX[kind]}"
        storage.put_bytes(BUCKET, key, data, kind)
    if not text and not key:
        raise HTTPException(400, "说句话或者写句话再发吧")
    m = CompanionMessage(
        elder_id=elder.id,
        from_id=me.id,
        text=text,
        audio_key=key,
        audio_type=kind,
        seconds=max(0, min(seconds, rules.VOICE_SECONDS_MAX)) if key else 0,
    )
    db.add(m)
    db.commit()
    return message_out(m, me, elder)


@router.get("/sent")
def sent(elder_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我给这位老人留过的话，看听没听。"""
    elder = service.elder_for(db, me, elder_id)
    rows = db.scalars(
        select(CompanionMessage)
        .where(CompanionMessage.elder_id == elder.id, CompanionMessage.from_id == me.id)
        .order_by(CompanionMessage.id.desc())
        .limit(30)
    )
    return [message_out(m, me, elder) for m in rows]


# ---- 家属看情绪周报 ----


@router.get("/report")
def report(elder_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """老人最近 7 天的情绪：每天各种情绪几次、提醒过几次。看不到聊天内容。"""
    return service.report(db, service.elder_for(db, me, elder_id))
