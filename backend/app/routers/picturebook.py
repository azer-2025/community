"""绘本伴读（D-135，docs/rules/kids_learning.md「绘本伴读」）。

孩子（儿童令牌，/api/picturebook/kids/*）：选主题、主角、年龄生成一本（后台写故事、画插图，页面轮询）→ 翻页阅读（浏览器朗读）→
读完答 3 个问题；我的书架；插图没画出来的页可以补画。儿童模式、时长锁定、内容安全照成长伙伴（services/study.py）。
家长（居民令牌，/api/picturebook/children/*）：儿童档案里登记的家长看孩子的书架和每本书。
"""

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.picturebook import Picturebook
from ..models.study import KidsSession
from ..rules.kids_learning import (
    BOOK_AGE_MAX,
    BOOK_AGE_MIN,
    BOOK_HERO_MAX,
    BOOK_QUESTIONS,
    BOOK_SHELF_MAX,
)
from ..serial.picturebook import book_out
from ..services import picturebook, study
from ..timeutil import utcnow

router = APIRouter(prefix="/api/picturebook", tags=["绘本伴读"])
LLM_TIMEOUT = 120
HEROES = ("小兔子", "小恐龙", "小熊猫", "小宇航员", "小狐狸", "小企鹅")


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _books(db: Session, child_id: int, limit: int = BOOK_SHELF_MAX) -> list[Picturebook]:
    rows = list(
        db.scalars(
            select(Picturebook).where(Picturebook.child_id == child_id).order_by(Picturebook.id.desc()).limit(limit)
        )
    )
    picturebook.expire_stale(db, rows)
    return rows


def _age_of(grade: str) -> int:
    """按年级估一个默认年龄：一年级 7 岁，往上一年加一岁。"""
    from ..rules.children import GRADES

    return min(BOOK_AGE_MAX, 7 + GRADES.index(grade)) if grade in GRADES else 8


# ---- 孩子（儿童令牌） ----


@router.get("/kids/home")
def kids_home(session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    child = session.child
    return {
        "nickname": child.nickname,
        "themes": picturebook.THEMES,
        "heroes": HEROES,
        "age": _age_of(child.grade),
        "ages": [BOOK_AGE_MIN, BOOK_AGE_MAX],
        "hero_max": BOOK_HERO_MAX,
        "shelf_max": BOOK_SHELF_MAX,
        "books": [book_out(db, b) for b in _books(db, child.id)],
    }


class BookIn(BaseModel):
    theme: str
    hero: str
    age: int


@router.post("/kids/books")
def create_book(
    body: BookIn,
    tasks: BackgroundTasks,
    session: KidsSession = Depends(study.current_kids),
    db: Session = Depends(get_db),
):
    """生成一本绘本：后台写故事、画插图，页面轮询 GET /kids/books/{id}。故事一般十几秒，插图每页十几秒。"""
    theme, hero = body.theme.strip(), study.mask(body.hero.strip())
    if not 1 <= len(theme) <= 20:
        raise HTTPException(400, "选一个主题吧")
    if not 1 <= len(hero) <= BOOK_HERO_MAX:
        raise HTTPException(400, f"主角写 1～{BOOK_HERO_MAX} 个字")
    if not BOOK_AGE_MIN <= body.age <= BOOK_AGE_MAX:
        raise HTTPException(400, f"年龄选 {BOOK_AGE_MIN}～{BOOK_AGE_MAX} 岁")
    study.require_open(db, session.child, study.clock())
    study.check_input(db, session.child_id, f"{theme} {hero}")
    count = db.scalar(select(func.count()).select_from(Picturebook).where(Picturebook.child_id == session.child_id))
    if count >= BOOK_SHELF_MAX:
        raise HTTPException(400, f"书架上已经有 {BOOK_SHELF_MAX} 本啦，先删掉几本不看的吧")
    if not config.DEEPSEEK_API_KEY or not (config.AI_API_KEY or config.DASHSCOPE_API_KEY):
        raise HTTPException(503, "绘本伴读暂时不能用，请稍后再试")
    book = Picturebook(child_id=session.child_id, theme=theme, hero=hero, age=body.age)
    db.add(book)
    db.commit()
    tasks.add_task(picturebook.run, book.id, _complete)
    return book_out(db, book, full=True)


def _mine(db: Session, session: KidsSession, book_id: int) -> Picturebook:
    b = db.get(Picturebook, book_id)
    if not b or b.child_id != session.child_id:
        raise HTTPException(404, "没有这本绘本")
    return b


@router.get("/kids/books/{book_id}")
def kids_book(book_id: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    b = _mine(db, session, book_id)
    picturebook.expire_stale(db, [b])
    return book_out(db, b, full=True)


@router.post("/kids/books/{book_id}/redraw")
def redraw(
    book_id: int,
    tasks: BackgroundTasks,
    session: KidsSession = Depends(study.current_kids),
    db: Session = Depends(get_db),
):
    """插图没画出来的页重新画。"""
    b = _mine(db, session, book_id)
    failed = [p for p in b.pages if p.status == "failed"]
    if b.status != "done" or not failed:
        raise HTTPException(400, "这本书的插图都好好的")
    study.require_open(db, session.child, study.clock())
    if not (config.AI_API_KEY or config.DASHSCOPE_API_KEY):
        raise HTTPException(503, "画插图的服务暂时不能用，请稍后再试")
    for p in failed:
        p.status = "queued"
    b.status = "drawing"
    db.commit()
    tasks.add_task(picturebook.run, b.id, _complete)
    return book_out(db, b, full=True)


class AnswersIn(BaseModel):
    answers: list[int]


@router.post("/kids/books/{book_id}/answers")
def answer(
    book_id: int, body: AnswersIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)
):
    """读完答题：记下孩子选的，返回每题对不对和解释。"""
    b = _mine(db, session, book_id)
    if b.status != "done":
        raise HTTPException(400, "这本书还没做好")
    if len(body.answers) != BOOK_QUESTIONS or not all(0 <= a < 3 for a in body.answers):
        raise HTTPException(400, f"{BOOK_QUESTIONS} 道题都选一个答案吧")
    b.answers = body.answers
    b.read_at = utcnow()
    db.commit()
    right = sum(a == q["answer"] for a, q in zip(body.answers, b.questions, strict=False))
    return {**book_out(db, b, full=True, reveal=True), "right": right}


@router.delete("/kids/books/{book_id}")
def delete_book(book_id: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """从书架上删掉一本（插图文件一起删）。"""
    b = _mine(db, session, book_id)
    if b.status in ("writing", "drawing"):
        raise HTTPException(400, "这本书还在做，做好了再删吧")
    picturebook.delete_book(db, b)
    db.commit()
    return {"ok": True}


# ---- 家长（居民令牌） ----


@router.get("/children/{child_id}/books")
def parent_books(child_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    child = study.child_of(db, me, child_id)
    return {
        "child": {"id": child.id, "nickname": child.nickname, "grade": child.grade},
        "books": [book_out(db, b) for b in _books(db, child.id)],
    }


@router.get("/children/{child_id}/books/{book_id}")
def parent_book(child_id: int, book_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    child = study.child_of(db, me, child_id)
    b = db.get(Picturebook, book_id)
    if not b or b.child_id != child.id:
        raise HTTPException(404, "没有这本绘本")
    return book_out(db, b, full=True, reveal=True)
