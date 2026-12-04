"""作文批改（D-135，docs/rules/kids_learning.md「作文批改」）：拍作文认字（ai.vision.ocr）或直接输入 →
模型逐段点评（优点、问题、修改建议）、错别字病句、总评和分数 → 再写一篇同题「参考范文」对比。

批改在后台做（BackgroundTasks，sync 函数跑在线程池里），页面轮询结果。不代写：太短的不批改，范文标「参考范文」「AI 生成」。
"""

import asyncio
import json
import logging
import re
from datetime import timedelta
from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, contains_eager

from ..ai import vision
from ..db import SessionLocal
from ..models.essay import EssayCorrection, EssayReview
from ..rules import children as child_rules
from ..rules import kids_learning as rules
from ..timeutil import utcnow
from .study import Complete, blocked_category, record_block

logger = logging.getLogger(__name__)
STALE = timedelta(minutes=10)  # 排队、批改中超过这么久还没好，多半是中途服务重启了，记成失败
CORRECTIONS_PAGE_SIZE = 30


class ModelError(RuntimeError):
    """模型没按格式回。"""


def parse_json(text: str) -> dict:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict):
        raise ModelError(f"模型没有按 JSON 回：{(text or '')[:200]}")
    return data


def ocr_page(http: httpx.Client, db: Session, image: Path, *, caller: str) -> str:
    """认一页作文的字。测试里整个换成假的。"""
    return vision.ocr(http, db, image, caller=caller).text.strip()


def paragraphs(text: str) -> list[str]:
    """按换行分段，空行去掉。"""
    parts = [p.strip() for p in re.split(r"\n+", text) if p.strip()]
    return parts or [text.strip()]


def text_size(text: str) -> int:
    """作文字数：去掉空白后的字符数。"""
    return len(re.sub(r"\s", "", text))


REVIEW = """你是有经验的小学、初中语文老师，在给一个{grade}学生批改作文。题目：《{title}》。
作文已经按段编号。请认真、具体、温和地批改，用孩子能看懂的话：
- 逐段点评：每段写优点（good）、问题（problem，没有就写空字符串）、修改建议（suggest，具体到怎么改，可以给一句改好的示范句）。
- 错别字和病句：原文里的错别字、病句（kind 写「错别字」或「病句」），wrong 照原文摘出来，right 写改正后的，why 简短说明。没有就给空列表。
- 总评（overall）：3～5 句，先说亮点，再说最该改进的一两点。
- 分数（score）：满分 100，按{grade}的要求给分。
- 不要替孩子重写整篇作文；不要问孩子的姓名、学校、住址；不出现广告、网址。
只输出一个 JSON 对象，不要别的文字：
{{"paragraphs": [{{"no": 1, "good": "", "problem": "", "suggest": ""}}],
  "typos": [{{"kind": "错别字", "wrong": "", "right": "", "why": ""}}],
  "overall": "", "score": 0}}"""

MODEL = """你是小学、初中语文老师。给{grade}学生写一篇题目为《{title}》的参考范文，供学生和自己的作文对照学习。
要求：符合{grade}的水平，真实自然，有具体的细节；{size}字左右，不超过 800 字；分段，段与段之间空一行；
只输出正文，不要标题、不要任何说明。不出现真实的人名、学校名、地址、广告、网址。"""


async def review(complete: Complete, row: EssayReview) -> dict:
    """批改：逐段点评、错别字病句、总评、分数。返回要写回 row 的字段。"""
    parts = paragraphs(row.text)
    numbered = "\n".join(f"【第{i}段】{p}" for i, p in enumerate(parts, 1))
    messages = [
        {"role": "system", "content": REVIEW.format(grade=row.grade, title=row.title)},
        {"role": "user", "content": numbered},
    ]
    data = parse_json((await complete(messages, [])).get("content") or "")
    notes = {}
    for item in data.get("paragraphs") or []:
        if isinstance(item, dict):
            try:
                notes[int(item.get("no"))] = item
            except (TypeError, ValueError):
                continue
    out_paras = [
        {
            "text": p,
            "good": str(notes.get(i, {}).get("good") or "").strip(),
            "problem": str(notes.get(i, {}).get("problem") or "").strip(),
            "suggest": str(notes.get(i, {}).get("suggest") or "").strip(),
        }
        for i, p in enumerate(parts, 1)
    ]
    typos = [
        {
            "kind": "病句" if str(t.get("kind")) == "病句" else "错别字",
            "wrong": str(t.get("wrong") or "")[:100],
            "right": str(t.get("right") or "")[:100],
            "why": str(t.get("why") or "")[:100],
        }
        for t in data.get("typos") or []
        if isinstance(t, dict) and t.get("wrong")
    ][:20]
    try:
        score = max(0, min(100, int(data.get("score"))))
    except (TypeError, ValueError) as e:
        raise ModelError(f"批改没有给分数：{data}") from e
    overall = str(data.get("overall") or "").strip()
    if not overall:
        raise ModelError("批改没有总评")
    return {
        "paragraphs": out_paras,
        "typos": typos,
        "overall": overall,
        "score": score,
        "band": rules.band_of(score, rules.ESSAY_BANDS),
    }


async def model_essay(complete: Complete, row: EssayReview) -> str:
    size = max(200, min(800, text_size(row.text)))
    messages = [
        {"role": "system", "content": MODEL.format(grade=row.grade, title=row.title, size=size)},
        {"role": "user", "content": f"请写《{row.title}》的参考范文。"},
    ]
    text = ((await complete(messages, [])).get("content") or "").strip()
    if not text:
        raise ModelError("参考范文是空的")
    return text


def run(review_id: int, complete: Complete) -> None:
    """后台批改一篇（BackgroundTasks 调，在线程池里跑，自己开数据库会话）。模型出错记成失败，页面上能重新批改。"""
    with SessionLocal() as db:
        row = db.get(EssayReview, review_id)
        if row is None or row.status not in ("queued", "running"):
            return
        row.status = "running"
        db.commit()
        try:
            got = asyncio.run(review(complete, row))
            essay = asyncio.run(model_essay(complete, row))
        except (httpx.HTTPError, ModelError) as e:
            logger.error("作文批改失败：%s %s", type(e).__name__, str(e)[:300])
            row.status, row.error, row.done_at = "failed", "批改的老师开了个小差，点「重新批改」再试一次", utcnow()
            db.commit()
            return
        shown = json.dumps(got, ensure_ascii=False)
        if category := blocked_category(shown):
            record_block(db, row.child_id, "out", category)
            row.status, row.error, row.done_at = "failed", child_rules.BLOCK_REPLY, utcnow()
            db.commit()
            return
        if category := blocked_category(essay):
            record_block(db, row.child_id, "out", category)
            essay = ""
        row.paragraphs, row.typos, row.overall = got["paragraphs"], got["typos"], got["overall"]
        row.score, row.band, row.model_essay = got["score"], got["band"], essay
        row.status, row.error, row.done_at = "done", "", utcnow()
        db.commit()


def expire_stale(db: Session, rows: list[EssayReview]) -> None:
    """排队、批改中太久的（服务重启留下的）记成失败，页面上能重新批改。"""
    cutoff = utcnow() - STALE
    changed = False
    for r in rows:
        if r.status in ("queued", "running") and r.created_at < cutoff:
            r.status, r.error, r.done_at = "failed", "批改中途断了，点「重新批改」再试一次", utcnow()
            changed = True
    if changed:
        db.commit()


def save_correction(db: Session, essay: EssayReview, index: int) -> EssayCorrection:
    lookup = select(EssayCorrection).where(EssayCorrection.review_id == essay.id, EssayCorrection.typo_index == index)
    if existing := db.scalar(lookup):
        return existing
    if essay.status != "done":
        raise HTTPException(409, "等待作文批改完成后再保存")
    if index < 0 or index >= len(essay.typos):
        raise HTTPException(404, "没有这条批改")
    typo = essay.typos[index]
    wrong = typo["wrong"].strip()
    right = typo["right"].strip()
    if not wrong or not right:
        raise HTTPException(400, "这条批改缺少原文或修改建议")
    correction = EssayCorrection(
        review_id=essay.id,
        typo_index=index,
        kind=typo["kind"],
        wrong=wrong,
        right=right,
        why=typo["why"],
    )
    db.add(correction)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        if existing := db.scalar(lookup):
            return existing
        raise
    return correction


def _child_corrections(child_id: int):
    return (
        select(EssayCorrection)
        .join(EssayCorrection.review)
        .options(contains_eager(EssayCorrection.review))
        .where(EssayReview.child_id == child_id)
    )


def corrections_page(db: Session, child_id: int, before: int | None) -> tuple[list[EssayCorrection], int | None]:
    stmt = _child_corrections(child_id)
    if before is not None:
        stmt = stmt.where(EssayCorrection.id < before)
    rows = list(db.scalars(stmt.order_by(EssayCorrection.id.desc()).limit(CORRECTIONS_PAGE_SIZE + 1)))
    page = rows[:CORRECTIONS_PAGE_SIZE]
    return page, page[-1].id if len(rows) > CORRECTIONS_PAGE_SIZE else None


def review_correction(db: Session, child_id: int, correction_id: int) -> EssayCorrection:
    correction = db.scalar(_child_corrections(child_id).where(EssayCorrection.id == correction_id))
    if correction is None:
        raise HTTPException(404, "没有这条作文错题")
    if correction.reviewed_at is None:
        db.execute(
            update(EssayCorrection)
            .where(EssayCorrection.id == correction.id, EssayCorrection.reviewed_at.is_(None))
            .values(reviewed_at=utcnow())
        )
        db.commit()
        db.refresh(correction)
    return correction
