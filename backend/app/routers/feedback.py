"""居民意见反馈（D-115，docs/rules/feedback.md）：居民端提交；运营端从内部接口拉去处理（分配、修复、关闭都在运营端）。"""

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.feedback import ResidentFeedback
from ..models.houses import Resident
from ..rules.feedback import CONTENT_MAX, CONTEXT_MAX, ENTRIES, TAGS
from ..timeutil import iso

router = APIRouter(prefix="/api/feedback", tags=["居民反馈"])
# 内部接口：main.py 挂到 /api/internal/feedback，只认服务令牌，给运营端拉居民反馈用
internal = APIRouter(prefix="/feedback", tags=["内部：居民反馈"])


@router.get("/meta")
def meta(_: Resident = Depends(current_resident)):
    return {"tags": TAGS, "content_max": CONTENT_MAX}


class FeedbackIn(BaseModel):
    entry: str
    tag: str
    content: str = Field("", max_length=CONTENT_MAX)
    question: str = Field("", max_length=CONTEXT_MAX)
    answer: str = Field("", max_length=CONTEXT_MAX)


@router.post("", status_code=201)
def submit(body: FeedbackIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    if body.entry not in ENTRIES.values():
        raise HTTPException(400, "不认识的反馈入口")
    if body.tag not in TAGS.values():
        raise HTTPException(400, "选一个反馈分类")
    content = body.content.strip()
    if not content and body.entry != "chat":  # 对话里点「回答不对」可以不写字，问答本身就是内容
        raise HTTPException(400, "写一下遇到了什么问题")
    if body.entry == "chat" and not body.answer.strip():
        raise HTTPException(400, "对话里的反馈要带上 AI 的回答")
    fb = ResidentFeedback(
        resident_id=me.id,
        entry=body.entry,
        tag=body.tag,
        content=content,
        question=body.question.strip(),
        answer=body.answer.strip(),
    )
    db.add(fb)
    db.commit()
    return {"id": fb.id}


@internal.get("")
def pull(after_id: int = 0, limit: int = Query(200, ge=1, le=500), db: Session = Depends(get_db)):
    """id 大于 after_id 的反馈，按 id 升序；运营端记住拉到哪一条，下次接着拉。居民只给「几栋住户」。"""
    rows = db.scalars(
        select(ResidentFeedback).where(ResidentFeedback.id > after_id).order_by(ResidentFeedback.id).limit(limit)
    )
    return {
        "items": [
            {
                "id": f.id,
                "entry": f.entry,
                "tag": f.tag,
                "content": f.content,
                "question": f.question,
                "answer": f.answer,
                "user_label": f"{f.resident.house.building.name}住户",
                "created_at": iso(f.created_at),
            }
            for f in rows
        ]
    }
