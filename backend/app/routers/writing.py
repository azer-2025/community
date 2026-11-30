"""写作翻译 · 居民端（A，D-136）：写作（场景模板）、翻译（多语种，拍照翻译先取字）、润色校对（标出改动），历史记录和用量。

一期不收费，每次按字数估算 Token 记在记录上和 ai_call 里（docs/rules/writing.md「用量」）。
"""

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.writing import WritingRecord
from ..rules import writing as rules
from ..serial.writing import record_out
from ..services import writing as svc
from ..timeutil import cn_day_start, cn_today

router = APIRouter(prefix="/api/writing", tags=["写作翻译"])
CALLER = "writing"
LLM_TIMEOUT = 90


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _need_llm() -> None:
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "写作翻译暂时不能用，请稍后再试")


def _mine(db: Session, me: Resident, record_id: int) -> WritingRecord:
    r = db.get(WritingRecord, record_id)
    if not r or r.resident_id != me.id:
        raise HTTPException(404, "没有这条记录")
    return r


def _text(text: str, limit: int, empty: str) -> str:
    text = text.strip()
    if not text:
        raise HTTPException(400, empty)
    if len(text) > limit:
        raise HTTPException(400, f"最多 {limit} 个字，分几次来吧")
    return text


@router.get("/meta")
def meta(_: Resident = Depends(current_resident)):
    return {
        "modes": rules.MODES,
        "scenes": rules.SCENES,
        "tones": rules.TONES,
        "lengths": {k: f"约 {v} 字" for k, v in rules.LENGTHS.items()},
        "languages": rules.LANGUAGES,
        "text_max": rules.TEXT_MAX,
        "points_max": rules.POINTS_MAX,
    }


class WriteIn(BaseModel):
    scene: str
    tone: str = "formal"
    length: str = "medium"
    to: str = Field("", max_length=40)
    points: str


class TranslateIn(BaseModel):
    text: str
    source: str = "auto"
    target: str = "en"
    from_photo: bool = False


class PolishIn(BaseModel):
    text: str
    from_photo: bool = False


def _save(db: Session, me: Resident, tokens: int, **fields) -> dict:
    r = WritingRecord(resident_id=me.id, tokens=tokens, **fields)
    db.add(r)
    db.commit()
    return record_out(r)


@router.post("/write")
async def write(body: WriteIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    if body.scene not in rules.SCENES or body.tone not in rules.TONES or body.length not in rules.LENGTHS:
        raise HTTPException(400, "场景、语气或长度选得不对")
    points = _text(body.points, rules.POINTS_MAX, "写几句要点吧，比如为什么、什么时候、给谁")
    _need_llm()
    messages = svc.write_messages(body.scene, body.tone, body.length, body.to.strip(), points)
    text, tokens = await svc.chat(db, _complete, CALLER, messages)
    source = (f"写给：{body.to.strip()}\n" if body.to.strip() else "") + points
    return _save(db, me, tokens, mode="write", scene=body.scene, tone=body.tone, source=source, result=text)


@router.post("/translate")
async def translate(body: TranslateIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    if body.target not in rules.LANGUAGES or (body.source != "auto" and body.source not in rules.LANGUAGES):
        raise HTTPException(400, "没有这种语言")
    if body.source == body.target:
        raise HTTPException(400, "原文和译文选了同一种语言")
    text = _text(body.text, rules.TEXT_MAX, "先输入或拍下要翻译的文字")
    _need_llm()
    out, tokens = await svc.chat(db, _complete, CALLER, svc.translate_messages(text, body.source, body.target))
    return _save(
        db,
        me,
        tokens,
        mode="translate",
        source_lang=body.source,
        target_lang=body.target,
        source=text,
        result=out,
        from_photo=body.from_photo,
    )


@router.post("/polish")
async def polish(body: PolishIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    text = _text(body.text, rules.TEXT_MAX, "先输入要润色的文字")
    _need_llm()
    reply, tokens = await svc.chat(db, _complete, CALLER, svc.polish_messages(text))
    out, changes = svc.parse_polish(reply, text)
    return _save(db, me, tokens, mode="polish", source=text, result=out, changes=changes, from_photo=body.from_photo)


@router.post("/ocr")
def ocr(photo: UploadFile = File(...), me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """拍照取字：返回认出的文字，居民核对后再翻译或润色。照片不保存。"""
    if not (config.AI_API_KEY or config.DASHSCOPE_API_KEY):
        raise HTTPException(503, "拍照识字暂时不能用，请直接输入文字")
    return {"text": svc.ocr_photo(db, photo.file.read(), photo.filename or "", CALLER)[: rules.TEXT_MAX]}


@router.get("/records")
def records(
    mode: str = Query("", description="只看某种模式；空是全部"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    q = select(WritingRecord).where(WritingRecord.resident_id == me.id)
    if mode:
        q = q.where(WritingRecord.mode == mode)
    rows = db.scalars(q.order_by(WritingRecord.id.desc()).limit(rules.HISTORY_KEEP))
    return {"items": [record_out(r, full=False) for r in rows]}


@router.get("/records/{record_id}")
def record(record_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return record_out(_mine(db, me, record_id))


@router.delete("/records/{record_id}", status_code=204)
def delete_record(record_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    db.delete(_mine(db, me, record_id))
    db.commit()


@router.get("/usage")
def usage(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """本月用了几次、约多少 Token。一期不收费，只记录。"""
    month_start = cn_day_start(cn_today().replace(day=1))
    calls, tokens = db.execute(
        select(func.count(), func.coalesce(func.sum(WritingRecord.tokens), 0)).where(
            WritingRecord.resident_id == me.id, WritingRecord.created_at >= month_start
        )
    ).one()
    return {"month_calls": calls, "month_tokens": int(tokens), "price_per_call": rules.PRICE_PER_CALL, "free": True}
