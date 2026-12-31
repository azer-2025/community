"""成长伙伴（B，docs/rules/children.md）：家长建儿童档案、在这台手机上开启儿童模式（B2-52，D-207）；
儿童模式下拍题识别（B2-53）。家长的接口用居民令牌，孩子的接口（/api/study/kids/*）用儿童令牌。
孩子：讲题对话（B3-49）、时长（B3-52）、错题本（B4-42）、举一反三（B4-43）、知识点讲解（B5-46）；
家长：查看页（B4-44）、家长控制（B4-45）、周报（B5-45）（D-232）。
"""

import hmac
import logging
import tempfile
from datetime import timedelta
from pathlib import Path

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..ai import client as ai
from ..ai import vision
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.phone_code import PhoneCode
from ..models.storage import StoredFile
from ..models.study import (
    ChildGuardian,
    ChildProfile,
    KidsSession,
    StudyExplain,
    StudyQuestion,
    StudyReport,
    StudyTurn,
)
from ..rules.children import (
    BLOCK_REPLY,
    DAILY_LIMIT_DEFAULT,
    DAILY_LIMIT_MAX,
    DAILY_LIMIT_MIN,
    DAILY_LIMIT_STEP,
    EXTRA_CHOICES,
    EXTRA_MAX,
    GRADES,
    MESSAGE_MAX,
    NICKNAME_MAX,
    PHOTO_MAX_MB,
    QUESTION_TEXT_MAX,
    QUIET_END,
    QUIET_START,
    TURNS_MAX,
    WINDOW_STEP,
)
from ..serial.study import child_out, explain_out, question_out, report_out, turn_out
from ..services import education_demo, notify, phone_code, study
from ..services.storage import finish_upload, start_upload
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_date, iso, utcnow

router = APIRouter(prefix="/api/study", tags=["成长伙伴"])
logger = logging.getLogger(__name__)


def _minutes(d: timedelta) -> int:
    return int(d.total_seconds() // 60)


_child_out = child_out


# ---- 家长（居民令牌） ----


@router.get("/children")
def my_children(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我登记为家长的儿童档案，以及建档要用的取值。"""
    children = education_demo.ensure_education_demo(db, me)
    return {
        "children": [_child_out(c) for c in children],
        "grades": GRADES,
        "nickname_max": NICKNAME_MAX,
        "minutes": {
            "default": _minutes(DAILY_LIMIT_DEFAULT),
            "min": _minutes(DAILY_LIMIT_MIN),
            "max": _minutes(DAILY_LIMIT_MAX),
            "step": _minutes(DAILY_LIMIT_STEP),
        },
    }


class ChildIn(BaseModel):
    nickname: str = Field(description="称呼，填小名")
    grade: str
    daily_minutes: int
    consent: bool = Field(description="家长单独同意儿童个人信息处理规则")


@router.post("/children")
def create_child(body: ChildIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    nickname = body.nickname.strip()
    if not 1 <= len(nickname) <= NICKNAME_MAX:
        raise HTTPException(400, f"称呼要 1～{NICKNAME_MAX} 个字")
    if body.grade not in GRADES:
        raise HTTPException(400, "请选择年级")
    low, high, step = _minutes(DAILY_LIMIT_MIN), _minutes(DAILY_LIMIT_MAX), _minutes(DAILY_LIMIT_STEP)
    if not low <= body.daily_minutes <= high or body.daily_minutes % step:
        raise HTTPException(400, f"每天时长要在 {low}～{high} 分钟之间，按 {step} 分钟一档")
    if not body.consent:
        raise HTTPException(400, "要先阅读并同意儿童个人信息处理规则")
    child = ChildProfile(
        house_id=me.house_id,
        nickname=nickname,
        grade=body.grade,
        daily_minutes=body.daily_minutes,
        consent_at=utcnow(),
        guardians=[ChildGuardian(resident_id=me.id)],
    )
    db.add(child)
    db.commit()
    return _child_out(child)


class StartKidsIn(BaseModel):
    pin: str = Field(default="", max_length=6, description="家长设置的 4–6 位退出临时密码")


@router.post("/children/{child_id}/kids-mode")
def start_kids_mode(
    child_id: int,
    body: StartKidsIn | None = Body(default=None),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """在这台手机上开启儿童模式：家长可设置 4–6 位退出临时密码，返回儿童令牌。"""
    child = study.child_of(db, me, child_id)
    pin = (body.pin if body else "").strip()
    if pin and (not pin.isdigit() or not (4 <= len(pin) <= 6)):
        raise HTTPException(400, "临时密码请填写 4–6 位数字")
    token = study.start_kids_mode(db, child, me)
    db.flush()
    if pin:
        ks = db.scalars(
            select(KidsSession)
            .where(KidsSession.child_id == child.id, KidsSession.ended_at.is_(None))
            .order_by(KidsSession.id.desc())
            .limit(1)
        ).first()
        if ks is not None:
            pin_key = f"kids:{ks.id}"
            db.add(
                PhoneCode(
                    phone=pin_key,
                    purpose="kids_pin",
                    digest=phone_code._digest(pin_key, "kids_pin", pin),
                    expires_at=utcnow() + timedelta(days=30),
                )
            )
    db.commit()
    return {"token": token, "child": _child_out(child)}


# ---- 孩子（儿童令牌） ----


@router.get("/kids/me")
def kids_me(session: KidsSession = Depends(study.current_kids)):
    """儿童模式下的首页要用：孩子的称呼、年级，拍题照片的大小上限。"""
    return {**_child_out(session.child), "photo_max_mb": PHOTO_MAX_MB}


EXIT_PURPOSE = "kids_exit"


def _parent_phone(db: Session, session: KidsSession) -> str:
    """退出验证码发给在这台手机上开启儿童模式的家长。"""
    parent = db.get(Resident, session.started_by)
    if not parent or not parent.phone:
        raise HTTPException(400, "开启儿童模式的家长没有登记手机号，请联系物业")
    return parent.phone


@router.post("/kids/exit-code")
def exit_code(session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """退出儿童模式第一步：给家长手机发验证码（D-114）。开发模式下验证码在 dev_code 里，页面上直接显示。"""
    phone = _parent_phone(db, session)
    code = phone_code.send(db, phone, EXIT_PURPOSE)
    out = {"phone": f"{phone[:3]}****{phone[-4:]}"}
    if config.DEV_MODE:
        out["dev_code"] = code
    return out


class ExitIn(BaseModel):
    code: str = Field(default="", description="家长设置的临时密码或手机验证码")
    pin: str = Field(default="", description="家长设置的 4–6 位临时密码")


@router.post("/kids/exit")
def exit_kids_mode(body: ExitIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """退出儿童模式：优先校验开启时家长设置的临时密码；兼容旧会话的手机验证码退出。"""
    submitted = (body.pin or body.code).strip()
    if not submitted:
        raise HTTPException(400, "请输入退出临时密码")
    pin_key = f"kids:{session.id}"
    pin_row = db.scalars(
        select(PhoneCode)
        .where(PhoneCode.phone == pin_key, PhoneCode.purpose == "kids_pin", PhoneCode.used_at.is_(None))
        .order_by(PhoneCode.id.desc())
        .limit(1)
    ).first()
    if pin_row is not None:
        expected = phone_code._digest(pin_key, "kids_pin", submitted)
        if not hmac.compare_digest(pin_row.digest, expected):
            pin_row.wrong += 1
            db.commit()
            raise HTTPException(400, "临时密码不对，请重新输入")
        pin_row.used_at = utcnow()
    else:
        row = phone_code.check(db, _parent_phone(db, session), EXIT_PURPOSE, submitted)
        phone_code.use(db, row)
    study.end_kids_mode(session)
    db.commit()
    return {"ok": True}


def _uploader(session: KidsSession) -> str:
    return f"child:{session.child_id}"


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/kids/uploads")
def create_upload(body: UploadIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """申请直传一张拍题照片（10 MB 以内的图片）。"""
    return start_upload(db, "study", body.filename, body.content_type, body.size, _uploader(session))


class QuestionIn(BaseModel):
    file_id: int = Field(description="POST /api/study/kids/uploads 返回的 id，直传完成后提交")


@router.post("/kids/questions")
def recognize_question(
    body: QuestionIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)
):
    """认出照片里的题目（B2-53），记一道题。要等几秒到十几秒。"""
    if not vision.available():
        raise HTTPException(503, "认题功能暂时不能用，请稍后再试")
    study.require_open(db, session.child, study.clock())
    photo = finish_upload(db, body.file_id, _uploader(session), "study")
    data = storage.read(BUCKETS["study"], photo.key)
    with tempfile.TemporaryDirectory() as tmp, ai.new_http() as http:
        path = Path(tmp) / f"photo{Path(photo.filename).suffix or '.jpg'}"
        path.write_bytes(data)
        try:
            got = study.recognize(http, db, path, caller=f"study:{session.child_id}")
        except study.RecognizeError as e:
            raise HTTPException(422, "没看清这道题，换个角度、拍清楚一点再试试") from e
        except (ai.AiError, httpx.HTTPError) as e:
            raise HTTPException(502, "认题的服务暂时连不上，请稍后再试") from e
    q = StudyQuestion(
        child_id=session.child_id,
        photo_file_id=photo.id,
        question=got.question,
        figure=got.figure,
        created_at=study.clock(),
    )
    db.add(q)
    db.commit()
    return {
        "id": q.id,
        "question": q.question,
        "figure": q.figure,
        "message": got.message(),
        "photo_max_mb": PHOTO_MAX_MB,
    }


# ---- 孩子：时长（B3-52）----


@router.get("/kids/status")
def kids_status(session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """今天用了多久、还剩多久、锁没锁（不计时）。"""
    now = study.clock()
    usage = study.usage_of(db, session.child_id, now)
    db.commit()
    return study.status(session.child, usage, now)


@router.post("/kids/beat")
def kids_beat(session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """页面在前台时每 30 秒报一次，计进今天的时长；返回同 /kids/status，rest=true 时提醒休息。"""
    return study.beat(db, session.child, study.clock())


# ---- 孩子：讲题（B3-49、B3-50）----


def _llm() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=LLM_TIMEOUT)


LLM_TIMEOUT = 60


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with _llm() as http:
        return await llm.complete(http, messages, tools)


def _need_llm() -> None:
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "成长伙伴暂时不能用，请稍后再试")


def _kid_question(db: Session, session: KidsSession, question_id: int) -> StudyQuestion:
    q = db.get(StudyQuestion, question_id)
    if not q or q.child_id != session.child_id:
        raise HTTPException(404, "没有这道题")
    return q


@router.get("/kids/questions")
def kids_questions(session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """最近问过的题，「接着讲」用。"""
    rows = db.scalars(
        select(StudyQuestion)
        .where(StudyQuestion.child_id == session.child_id)
        .order_by(StudyQuestion.id.desc())
        .limit(20)
    )
    return [question_out(q) for q in rows]


class TextQuestionIn(BaseModel):
    question: str = Field(description="打字问的一道题")


@router.post("/kids/questions/text")
def text_question(
    body: TextQuestionIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)
):
    """不拍照，打字问一道题。"""
    study.require_open(db, session.child, study.clock())
    text = study.mask(body.question.strip())
    if not text:
        raise HTTPException(400, "先把题目写上吧")
    if len(text) > QUESTION_TEXT_MAX:
        raise HTTPException(400, f"题目最多 {QUESTION_TEXT_MAX} 个字，太长的拍照吧")
    study.check_input(db, session.child_id, text)
    q = StudyQuestion(child_id=session.child_id, question=text, source="text", created_at=study.clock())
    db.add(q)
    db.commit()
    return question_out(q, turns=True)


@router.get("/kids/questions/{question_id}")
def kids_question(question_id: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    return question_out(_kid_question(db, session, question_id), turns=True)


class ChatIn(BaseModel):
    text: str = Field("", description="孩子说的话；空 = 开始讲这道题（成长伙伴先开口）")


def _history(q: StudyQuestion) -> list[tuple[str, str]]:
    first = f"（图：{q.figure}）{q.question}" if q.figure else q.question
    return [("child", first), *((t.role, t.content) for t in q.turns if t.guard != "blocked")]


@router.post("/kids/questions/{question_id}/chat")
async def chat(
    question_id: int, body: ChatIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)
):
    """讲题对话的一句：孩子说一句 → 成长伙伴回一句（讲思路不给答案，过输出检查和内容安全）。要几秒。
    返回这一轮新加的几句、这道题讲会了没有。孩子说的话里有不当内容，不交给模型，回「这个问题我们换一个吧」。"""
    q = _kid_question(db, session, question_id)
    child = session.child
    now = study.clock()
    study.require_open(db, child, now)
    text = study.mask(body.text.strip())
    if len(text) > MESSAGE_MAX:
        raise HTTPException(400, f"一次最多说 {MESSAGE_MAX} 个字")
    if not text and q.turns:
        raise HTTPException(400, "说点什么吧")
    if sum(t.role == "child" for t in q.turns) >= TURNS_MAX:
        raise HTTPException(400, "这道题我们聊了很久啦，休息一下，或者换一道题吧")
    _need_llm()
    added: list[StudyTurn] = []
    if text:
        if category := study.blocked_category(text):
            study.record_block(db, child.id, "in", category)
            added += [
                StudyTurn(role="child", content="（这句话没有发出去）", guard="blocked"),
                StudyTurn(role="buddy", content=BLOCK_REPLY, guard="blocked"),
            ]
            q.turns.extend(added)
            q.updated_at = now
            db.commit()
            return {"turns": [turn_out(t) for t in added], "solved": q.solved}
        turn = StudyTurn(role="child", content=text)
        if study.needs_help(text) and not any(t.guard == "help" for t in q.turns):
            turn.guard = "help"
            for g in child.guardians:
                notify.send(
                    db,
                    biz="study",
                    title=f"{child.nickname}在成长伙伴里说了让人担心的话",
                    body="孩子说到了被欺负、受伤或者不想活这类话。可以在成长伙伴的学习记录里看看，找机会和孩子好好聊聊；有危险请打 110，受伤打 120。",
                    link=f"/s/study/child/{child.id}",
                    resident=db.get(Resident, g.resident_id),
                )
        added.append(turn)
    try:
        if not q.subject:  # 第一次讲：先让模型把题解出来，归科目和知识点，最终结果留给输出检查
            found = await study.analyze(_complete, _history(q)[0][1], child.grade)
            q.subject, q.knowledge, q.answer, q.hint = found.subject, found.knowledge, found.answer, found.hint
        history = _history(q) + [(t.role, t.content) for t in added]
        out = await study.tutor(_complete, child.grade, history, q.answer)
    except (httpx.HTTPError, study.ModelError) as e:
        logger.error("成长伙伴讲题失败：%s %s", type(e).__name__, str(e)[:300])
        raise HTTPException(502, "成长伙伴开了个小差，再说一次试试") from e
    if out.guard == "blocked":
        study.record_block(db, child.id, "out", out.reason)
    added.append(StudyTurn(role="buddy", content=out.text, guard=out.guard))
    q.turns.extend(added)
    if not q.solved and study.solved_by_child(history, q.answer):
        q.solved = True
    q.updated_at = now
    db.commit()
    return {"turns": [turn_out(t) for t in added], "solved": q.solved}


@router.post("/kids/questions/{question_id}/mastered")
def mastered(question_id: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """孩子点「我会了」：错题本里记成讲会了。"""
    q = _kid_question(db, session, question_id)
    q.solved = True
    db.commit()
    return question_out(q)


@router.post("/kids/questions/{question_id}/similar")
async def similar(question_id: int, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """举一反三（B4-43）：照着这道题出 3 道同类题，记成新题，孩子挑一道接着练。"""
    q = _kid_question(db, session, question_id)
    study.require_open(db, session.child, study.clock())
    _need_llm()
    base = f"（图：{q.figure}）{q.question}" if q.figure else q.question
    try:
        got = await study.similar(_complete, base, q.knowledge, session.child.grade)
    except (httpx.HTTPError, study.ModelError) as e:
        logger.error("举一反三失败：%s %s", type(e).__name__, str(e)[:300])
        raise HTTPException(502, "同类题没出来，再试一次吧") from e
    now = study.clock()
    rows = [
        StudyQuestion(
            child_id=session.child_id,
            question=text,
            source="similar",
            from_id=q.id,
            knowledge=q.knowledge,
            created_at=now,
        )
        for text in got
    ]
    db.add_all(rows)
    db.commit()
    return [question_out(r) for r in rows]


# ---- 孩子：错题本（B4-42）、知识点讲解（B5-46）----


def _wrong_book(questions: list[StudyQuestion]) -> list[dict]:
    """拍过来问、打字问的题按知识点归类；举一反三出的练习题不算。没讲完的在前。"""
    groups: dict[str, list[StudyQuestion]] = {}
    for q in questions:
        if q.source != "similar":
            groups.setdefault(q.knowledge or "还没归类", []).append(q)
    out = [
        {
            "knowledge": k,
            "subject": items[0].subject,
            "count": len(items),
            "solved": sum(q.solved for q in items),
            "questions": [question_out(q) for q in items],
        }
        for k, items in groups.items()
    ]
    return sorted(out, key=lambda g: (g["solved"] == g["count"], -g["count"]))


@router.get("/kids/wrong")
def wrong_book(session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(StudyQuestion).where(StudyQuestion.child_id == session.child_id).order_by(StudyQuestion.id.desc())
    ).all()
    return _wrong_book(list(rows))


@router.get("/kids/explain")
def explain_page(session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """知识点讲解页：按年级推荐的知识点、错题本里的知识点、讲过的。"""
    mine = db.scalars(
        select(StudyQuestion.knowledge)
        .where(StudyQuestion.child_id == session.child_id, StudyQuestion.knowledge != "")
        .distinct()
    ).all()
    done = db.scalars(
        select(StudyExplain).where(StudyExplain.child_id == session.child_id).order_by(StudyExplain.id.desc()).limit(10)
    )
    return {
        "suggest": study.topics(session.child.grade),
        "mine": list(mine)[:8],
        "history": [explain_out(e) for e in done],
    }


class ExplainIn(BaseModel):
    topic: str


@router.post("/kids/explain")
async def explain(body: ExplainIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """按孩子的年级讲一个知识点（B5-46）。要几秒。"""
    topic = study.mask(body.topic.strip())
    if not 1 <= len(topic) <= 40:
        raise HTTPException(400, "知识点写 1～40 个字")
    study.require_open(db, session.child, study.clock())
    study.check_input(db, session.child_id, topic)
    _need_llm()
    try:
        text = await study.explain(_complete, topic, session.child.grade)
    except (httpx.HTTPError, study.ModelError) as e:
        logger.error("知识点讲解失败：%s %s", type(e).__name__, str(e)[:300])
        raise HTTPException(502, "成长伙伴开了个小差，再试一次吧") from e
    if text == BLOCK_REPLY:
        study.record_block(db, session.child_id, "out", "讲解")
    row = StudyExplain(child_id=session.child_id, topic=topic, content=text, created_at=study.clock())
    db.add(row)
    db.commit()
    return explain_out(row)


# ---- 家长：查看（B4-44）、控制（B4-45）、周报（B5-45）----

OVERVIEW_DAYS = 14  # 家长查看页显示最近几天的时长


@router.get("/children/{child_id}/overview")
def overview(child_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """家长查看页：今天的时长和锁定、最近 14 天每天用了多久、讲过的题、错题本、内容安全拦截（只有次数和时间）、周报。"""
    child = study.child_of(db, me, child_id)
    now = study.clock()
    today = cn_date(now)
    usage = study.usage_of(db, child.id, now)
    by_day = {u.day: u.seconds for u in child.usages}
    days = [today - timedelta(days=i) for i in range(OVERVIEW_DAYS - 1, -1, -1)]
    questions = sorted(child.questions, key=lambda q: q.id, reverse=True)
    blocks = sorted(child.blocks, key=lambda b: b.at, reverse=True)
    db.commit()
    return {
        "child": child_out(child),
        "today": study.status(child, usage, now),
        "extra_minutes": usage.extra_minutes,
        "days": [{"day": d.isoformat(), "minutes": round(by_day.get(d, 0) / 60)} for d in days],
        "questions": [question_out(q) for q in questions[:30]],
        "wrong": [{k: g[k] for k in ("knowledge", "subject", "count", "solved")} for g in _wrong_book(questions)],
        "blocks": {"count": len(blocks), "recent": [iso(b.at) for b in blocks[:10]]},
        "explains": [
            {"topic": e.topic, "at": iso(e.created_at)}
            for e in sorted(child.explains, key=lambda e: e.id, reverse=True)[:10]
        ],
        "reports": [report_out(r) for r in sorted(child.reports, key=lambda r: r.week_start, reverse=True)],
        "settings": {
            "minutes": {
                "min": _minutes(DAILY_LIMIT_MIN),
                "max": _minutes(DAILY_LIMIT_MAX),
                "step": _minutes(DAILY_LIMIT_STEP),
            },
            "window_step": _minutes(WINDOW_STEP),
            "quiet": [f"{QUIET_START:%H:%M}", f"{QUIET_END:%H:%M}"],
            "extra_choices": list(EXTRA_CHOICES),
            "extra_max": _minutes(EXTRA_MAX),
        },
    }


@router.get("/children/{child_id}/questions/{question_id}")
def parent_question(
    child_id: int, question_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """一道题的讲解过程；照片 7 天内还能看（临时链接）。"""
    child = study.child_of(db, me, child_id)
    q = db.get(StudyQuestion, question_id)
    if not q or q.child_id != child.id:
        raise HTTPException(404, "没有这道题")
    out = question_out(q, turns=True)
    photo = db.get(StoredFile, q.photo_file_id) if q.photo_file_id else None
    out["photo_url"] = storage.temp_link(BUCKETS["study"], photo.key) if photo else None
    return out


@router.get("/children/{child_id}/reports/{report_id}")
def parent_report(
    child_id: int, report_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    child = study.child_of(db, me, child_id)
    r = db.get(StudyReport, report_id)
    if not r or r.child_id != child.id:
        raise HTTPException(404, "没有这份周报")
    return {**report_out(r), "child": child_out(child)}


SETTINGS_PURPOSE = "kids_settings"


@router.post("/children/{child_id}/settings-code")
def settings_code(child_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """改时长、时段、当天加时、放开夜间前，先给家长自己的手机发验证码（docs/rules/children.md「开启与退出」）。"""
    study.child_of(db, me, child_id)
    if not me.phone:
        raise HTTPException(400, "您还没有登记手机号，请联系物业")
    code = phone_code.send(db, me.phone, SETTINGS_PURPOSE)
    out = {"phone": f"{me.phone[:3]}****{me.phone[-4:]}"}
    if config.DEV_MODE:
        out["dev_code"] = code
    return out


def _check_code(db: Session, me: Resident, code: str) -> None:
    row = phone_code.check(db, me.phone, SETTINGS_PURPOSE, code)
    phone_code.use(db, row)


class SettingsIn(BaseModel):
    code: str = Field(description="家长手机收到的验证码")
    daily_minutes: int
    window_start: str = Field(description="可用时段开始，HH:MM")
    window_end: str = Field(description="可用时段结束，HH:MM")


@router.put("/children/{child_id}/settings")
def update_settings(
    child_id: int, body: SettingsIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """家长控制（B4-45）：每天时长、可用时段。马上生效，孩子那边下一次报时长就按新的算。"""
    child = study.child_of(db, me, child_id)
    low, high, step = _minutes(DAILY_LIMIT_MIN), _minutes(DAILY_LIMIT_MAX), _minutes(DAILY_LIMIT_STEP)
    if not low <= body.daily_minutes <= high or body.daily_minutes % step:
        raise HTTPException(400, f"每天时长要在 {low}～{high} 分钟之间，按 {step} 分钟一档")
    study.check_window(body.window_start, body.window_end)
    _check_code(db, me, body.code)
    child.daily_minutes = body.daily_minutes
    child.window_start, child.window_end = body.window_start, body.window_end
    db.commit()
    return child_out(child)


class TodayIn(BaseModel):
    code: str = Field(description="家长手机收到的验证码")
    extra_minutes: int = Field(0, description="当天加时：10、20、30 分钟，不加填 0")
    night_open: bool = Field(False, description="当天放开一次夜间和时段限制")


@router.post("/children/{child_id}/today")
def today_open(child_id: int, body: TodayIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """当天加时、当天放开一次夜间（docs/rules/children.md「使用时长」）。只管今天，明天恢复。"""
    child = study.child_of(db, me, child_id)
    if body.extra_minutes and body.extra_minutes not in EXTRA_CHOICES:
        raise HTTPException(400, f"一次加 {'、'.join(map(str, EXTRA_CHOICES))} 分钟")
    if not body.extra_minutes and not body.night_open:
        raise HTTPException(400, "选一下加多少时间，或者放开今晚")
    now = study.clock()
    usage = study.usage_of(db, child.id, now)
    if usage.extra_minutes + body.extra_minutes > _minutes(EXTRA_MAX):
        raise HTTPException(400, f"一天最多加 {_minutes(EXTRA_MAX)} 分钟，今天已经加了 {usage.extra_minutes} 分钟")
    _check_code(db, me, body.code)
    usage.extra_minutes += body.extra_minutes
    usage.night_open = usage.night_open or body.night_open
    db.commit()
    return study.status(child, usage, now)
