"""成长伙伴（B，docs/rules/children.md）：家长建儿童档案、在这台手机上开启儿童模式（B2-52，D-207）；
儿童模式下拍题识别（B2-53）。家长的接口用居民令牌，孩子的接口（/api/study/kids/*）用儿童令牌。
"""

import tempfile
from datetime import timedelta
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..ai import client as ai
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.study import ChildGuardian, ChildProfile, KidsSession, StudyQuestion
from ..rules.children import (
    DAILY_LIMIT_DEFAULT,
    DAILY_LIMIT_MAX,
    DAILY_LIMIT_MIN,
    DAILY_LIMIT_STEP,
    GRADES,
    NICKNAME_MAX,
    PHOTO_MAX_MB,
)
from ..services import phone_code, study
from ..services.storage import finish_upload, start_upload
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow

router = APIRouter(prefix="/api/study", tags=["成长伙伴"])


def _minutes(d: timedelta) -> int:
    return int(d.total_seconds() // 60)


def _child_out(c: ChildProfile) -> dict:
    return {"id": c.id, "nickname": c.nickname, "grade": c.grade, "daily_minutes": c.daily_minutes}


# ---- 家长（居民令牌） ----


@router.get("/children")
def my_children(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我登记为家长的儿童档案，以及建档要用的取值。"""
    children = db.scalars(
        select(ChildProfile)
        .join(ChildGuardian)
        .where(ChildGuardian.resident_id == me.id, ChildProfile.house_id == me.house_id)
        .order_by(ChildProfile.id)
    ).all()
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


@router.post("/children/{child_id}/kids-mode")
def start_kids_mode(child_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """在这台手机上开启儿童模式：返回儿童令牌，页面用它换掉手机上的居民令牌。"""
    child = study.child_of(db, me, child_id)
    token = study.start_kids_mode(db, child, me)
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
    code: str = Field(description="家长手机收到的验证码")


@router.post("/kids/exit")
def exit_kids_mode(body: ExitIn, session: KidsSession = Depends(study.current_kids), db: Session = Depends(get_db)):
    """退出儿童模式第二步：验证码对了，儿童令牌作废（docs/rules/children.md「开启与退出」）。"""
    row = phone_code.check(db, _parent_phone(db, session), EXIT_PURPOSE, body.code)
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
    if not config.DASHSCOPE_API_KEY:
        raise HTTPException(503, "认题功能暂时不能用，请稍后再试")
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
    q = StudyQuestion(child_id=session.child_id, photo_file_id=photo.id, question=got.question, figure=got.figure)
    db.add(q)
    db.commit()
    return {
        "id": q.id,
        "question": q.question,
        "figure": q.figure,
        "message": got.message(),
        "photo_max_mb": PHOTO_MAX_MB,
    }
