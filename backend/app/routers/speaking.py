"""口语陪练（D-135，docs/rules/kids_learning.md「口语陪练」）。

孩子（儿童令牌，/api/speaking/kids/*）：按级别和场景选课、开始练习、按住说话（录音直传 → 转文字 → 纠错打分 → 角色回一句）、
打字说一句（没有麦克风时）、练完打分、练习记录。儿童模式、时长锁定、内容安全照成长伙伴（services/study.py）。
家长（居民令牌，/api/speaking/children/*）：儿童档案里登记的家长看孩子的练习记录。
"""

import logging
import tempfile
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..ai import client as ai
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.speaking import SpeakingPractice, SpeakingScene, SpeakingTurn
from ..models.storage import StoredFile
from ..models.study import ChildProfile, KidsSession
from ..rules.children import BLOCK_REPLY
from ..rules.kids_learning import (
    AUDIO_MAX_MB,
    AUDIO_MAX_SECONDS,
    SPEAKING_BANDS,
    SPEAKING_LEVELS,
    SPEAKING_TEXT_MAX,
    SPEAKING_TURNS_MAX,
)
from ..serial.speaking import practice_out, scene_out, turn_out
from ..services import education_demo, speaking, study
from ..services.storage import finish_upload, start_upload
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow

router = APIRouter(prefix="/api/speaking", tags=["口语陪练"])
logger = logging.getLogger(__name__)
LLM_TIMEOUT = 60


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _need_llm() -> None:
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "口语陪练暂时不能用，请稍后再试")


def _scenes(db: Session, level: str) -> list[SpeakingScene]:
    return list(
        db.scalars(
            select(SpeakingScene).where(SpeakingScene.level == level).order_by(SpeakingScene.order, SpeakingScene.id)
        )
    )


def _practices(db: Session, child_id: int, limit: int = 30) -> list[SpeakingPractice]:
    return list(
        db.scalars(
            select(SpeakingPractice)
            .where(SpeakingPractice.child_id == child_id)
            .order_by(SpeakingPractice.id.desc())
            .limit(limit)
        )
    )


def _scene_rows(db: Session, child_id: int, level: str) -> list[dict]:
    """场景课，带这个孩子练过几次、最高分。"""
    done = [p for p in _practices(db, child_id, 200) if p.status == "done"]
    out = []
    for s in _scenes(db, level):
        mine = [p.score for p in done if p.scene_id == s.id and p.score is not None]
        out.append({**scene_out(s), "times": len(mine), "best": max(mine) if mine else None})
    return out


# ---- 孩子（儿童令牌） ----


@router.get("/kids/home")
def kids_home(level: str = "", session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """首页：孩子的级别（默认按年级）、这个级别的场景课、最近的练习。"""
    child = session.child
    level = level if level in SPEAKING_LEVELS else speaking.level_of(child.grade)
    return {
        "nickname": child.nickname,
        "grade": child.grade,
        "level": level,
        "levels": SPEAKING_LEVELS,
        "scenes": _scene_rows(db, child.id, level),
        "recent": [practice_out(p) for p in _practices(db, child.id, 10)],
        "limits": {"audio_seconds": AUDIO_MAX_SECONDS, "audio_mb": AUDIO_MAX_MB, "text_max": SPEAKING_TEXT_MAX},
        "bands": SPEAKING_BANDS,
    }


class StartIn(BaseModel):
    scene_id: int


@router.post("/kids/practices")
def start_practice(body: StartIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """开始一次练习：角色先开口（场景课里写好的第一句），带「你可以这样说」。"""
    scene = db.get(SpeakingScene, body.scene_id)
    if not scene:
        raise HTTPException(404, "没有这一课")
    study.require_open(db, session.child, study.clock())
    p = SpeakingPractice(child_id=session.child_id, scene_id=scene.id, level=scene.level)
    p.turns.append(SpeakingTurn(role="ai", text=scene.opener, text_zh=scene.opener_zh, sample=scene.sample))
    db.add(p)
    db.commit()
    return practice_out(p, turns=True)


@router.get("/kids/practices")
def kids_practices(session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    return [practice_out(p) for p in _practices(db, session.child_id)]


def _mine(db: Session, session: KidsSession, practice_id: int) -> SpeakingPractice:
    p = db.get(SpeakingPractice, practice_id)
    if not p or p.child_id != session.child_id:
        raise HTTPException(404, "没有这次练习")
    return p


@router.get("/kids/practices/{practice_id}")
def kids_practice(practice_id: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    return practice_out(_mine(db, session, practice_id), turns=True)


def _uploader(session: KidsSession) -> str:
    return f"child:{session.child_id}"


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/kids/uploads")
def create_upload(body: UploadIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """申请直传一段录音（WAV、MP3、M4A，2 MB 以内）。"""
    return start_upload(db, "speaking", body.filename, body.content_type, body.size, _uploader(session))


class SayIn(BaseModel):
    file_id: int | None = Field(None, description="录音：POST /kids/uploads 返回的 id，直传完成后提交")
    text: str = Field("", description="打字说的一句（没有麦克风时）")


def _hear(db: Session, session: KidsSession, file_id: int) -> str:
    """录音转文字，转完（不管成没成）立刻删掉录音（不保存孩子的声音）。"""
    if not config.DASHSCOPE_API_KEY:
        raise HTTPException(503, "听写的服务暂时不能用，可以先打字说")
    f: StoredFile = finish_upload(db, file_id, _uploader(session), "speaking")
    try:
        data = storage.read(BUCKETS["speaking"], f.key)
        with tempfile.TemporaryDirectory() as tmp, ai.new_http() as http:
            path = Path(tmp) / f"say.{Path(f.filename).suffix.lstrip('.') or 'wav'}"
            path.write_bytes(data)
            try:
                return speaking.transcribe(http, db, path, caller=f"speaking:{session.child_id}")
            except (ai.AiError, httpx.HTTPError) as e:
                raise HTTPException(502, "听写的服务暂时连不上，再说一次试试") from e
    finally:
        storage.delete(BUCKETS["speaking"], f.key)
        db.delete(f)
        db.commit()


@router.post("/kids/practices/{practice_id}/say")
async def say(
    practice_id: int, body: SayIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)
):
    """孩子说一句（录音或打字）→ 和「你可以这样说」逐词对、模型纠错打分、角色回下一句。要几秒到十几秒。"""
    p = _mine(db, session, practice_id)
    child: ChildProfile = session.child
    study.require_open(db, child, study.clock())
    if p.status != "going":
        raise HTTPException(400, "这次练习已经结束了，再开一课吧")
    if sum(t.role == "child" for t in p.turns) >= SPEAKING_TURNS_MAX:
        raise HTTPException(400, "这一课说了很多啦，点「练完了」看看得分吧")
    if body.file_id is None and not body.text.strip():
        raise HTTPException(400, "说点什么吧")
    _need_llm()
    via = "text"
    if body.file_id is not None:
        heard = await run_in_threadpool(_hear, db, session, body.file_id)
        via = "voice"
    else:
        heard = body.text
    text = study.mask(" ".join(heard.split()))
    if not text:
        raise HTTPException(422, "没听清，靠近一点再说一次吧")
    if len(text) > SPEAKING_TEXT_MAX:
        raise HTTPException(400, f"一次最多说 {SPEAKING_TEXT_MAX} 个字")
    if category := study.blocked_category(text):
        study.record_block(db, child.id, "in", category)
        added = [
            SpeakingTurn(role="child", text="（这句话没有发出去）", via=via, guard="blocked"),
            SpeakingTurn(role="ai", text=BLOCK_REPLY, guard="blocked"),
        ]
        p.turns.extend(added)
        db.commit()
        return {"turns": [turn_out(t) for t in added], "praise": ""}
    expected = next((t.sample for t in reversed(p.turns) if t.role == "ai" and t.guard != "blocked"), "")
    words, match = speaking.compare(expected, text)
    try:
        r = await speaking.reply(_complete, p, text)
    except (httpx.HTTPError, speaking.ModelError) as e:
        logger.error("口语陪练回复失败：%s %s", type(e).__name__, str(e)[:300])
        raise HTTPException(502, "口语老师开了个小差，再说一次试试") from e
    mine = SpeakingTurn(
        role="child",
        text=text,
        via=via,
        expected=expected,
        words=words,
        errors=[] if r.blocked else r.errors,
        better="" if r.blocked else r.better,
        score=speaking.turn_score(match, bool(expected), r.model_score),
    )
    if r.blocked:
        study.record_block(db, child.id, "out", "口语陪练")
        theirs = SpeakingTurn(role="ai", text=BLOCK_REPLY, guard="blocked")
    else:
        theirs = SpeakingTurn(role="ai", text=r.reply, text_zh=r.reply_zh, sample=r.sample)
    p.turns.extend([mine, theirs])
    db.commit()
    return {"turns": [turn_out(mine), turn_out(theirs)], "praise": "" if r.blocked else r.praise}


@router.post("/kids/practices/{practice_id}/finish")
def finish(practice_id: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """练完了：算平均分和档。"""
    p = _mine(db, session, practice_id)
    if p.status == "going":
        speaking.finish(p)
        p.finished_at = utcnow()
        db.commit()
    return practice_out(p, turns=True)


# ---- 家长（居民令牌） ----


@router.get("/children/{child_id}/practices")
def parent_practices(child_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    education_demo.ensure_education_demo(db, me)
    child = study.child_of(db, me, child_id)
    rows = _practices(db, child.id, 50)
    scores = [p.score for p in rows if p.score is not None]
    return {
        "child": {"id": child.id, "nickname": child.nickname, "grade": child.grade},
        "count": len(rows),
        "avg": round(sum(scores) / len(scores)) if scores else None,
        "practices": [practice_out(p) for p in rows],
    }


@router.get("/children/{child_id}/practices/{practice_id}")
def parent_practice(
    child_id: int, practice_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    child = study.child_of(db, me, child_id)
    p = db.get(SpeakingPractice, practice_id)
    if not p or p.child_id != child.id:
        raise HTTPException(404, "没有这次练习")
    return practice_out(p, turns=True)
