"""AI 绘画（B2-43～B2-47）：居民端接口，用居民会话令牌（deps.current_resident）。卡通头像、节日贺卡，排队生成、查进度，
同户每月免费次数。

生成一件作品三步（和相册一样直传，A 的 services/storage.py）：`POST /api/drawing/uploads` 申请直传表单（查格式、大小、
还有没有次数）→ 浏览器把照片直传对象存储 → `POST /api/drawing/works` 选风格或模板，建一件排队中的作品，马上返回。
画好没有用 `GET /api/drawing/works/{id}` 查。
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import DASHSCOPE_API_KEY
from ..db import get_db
from ..deps import current_resident
from ..models.drawing import DrawingWork
from ..models.houses import Resident
from ..models.storage import StoredFile
from ..rules.drawing import GREETING_MAX, KINDS, MONTHLY_FREE, PHOTO_MAX_MB
from ..serial.drawing import work_out
from ..services import drawing
from ..services.storage import finish_upload, start_upload

router = APIRouter(prefix="/api/drawing", tags=["AI 绘画"])
OPEN_KINDS = ("avatar", "card")  # 画作变动画在 B3-32


def _names() -> dict[str, str]:
    styles = {k: s.name for k, s in drawing.load_styles().items()}
    return {**styles, **{k: t.name for k, t in drawing.load_templates().items()}}


def _files(db: Session, works: list[DrawingWork]) -> dict[int, StoredFile]:
    ids = {i for w in works for i in [w.source_file_id, *w.result_file_ids, *w.thumb_file_ids] if i}
    return {f.id: f for f in db.scalars(select(StoredFile).where(StoredFile.id.in_(ids)))} if ids else {}


def _quota_out(db: Session, me: Resident) -> dict:
    q = drawing.quota(db, me)
    return {"used": q.used, "limit": q.limit, "left": q.left, "resets_on": q.resets_on.isoformat()}


def _check_quota(db: Session, me: Resident, kind: str) -> None:
    q = drawing.quota(db, me)
    if q.left < KINDS[kind][1]:
        raise HTTPException(
            403, f"本月 {MONTHLY_FREE} 次免费次数用完了，{q.resets_on.month} 月 {q.resets_on.day} 日恢复"
        )


def _one(db: Session, work: DrawingWork) -> dict:
    if work.status == "queued":
        drawing.kick()  # 服务重启后没人叫醒线程时，居民一来查就接着画
    return work_out(work, _files(db, [work]), _names(), drawing.ahead_of(db, work))


@router.get("/meta")
def meta(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """绘画首页、头像页、贺卡页要用的：风格、贺卡模板、各类作品扣几次、本户本月次数。"""
    return {
        "styles": [{"key": s.key, "name": s.name} for s in drawing.load_styles().values()],
        "templates": [
            {"key": t.key, "name": t.name, "title": t.title, "paper": t.paper, "ink": t.ink, "greetings": t.greetings}
            for t in drawing.load_templates().values()
        ],
        "kinds": {k: {"name": name, "cost": cost, "open": k in OPEN_KINDS} for k, (name, cost) in KINDS.items()},
        "quota": _quota_out(db, me),
        "photo_max_mb": PHOTO_MAX_MB,
        "greeting_max": GREETING_MAX,
    }


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int = Field(description="文件字节数，浏览器 File.size")


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张照片。格式不对、超过大小、本月次数用完了都在这一步拒绝，不白传。"""
    _check_quota(db, me, "avatar")
    return start_upload(db, "drawing", body.filename, body.content_type, body.size, drawing.uploader_of(me))


class WorkIn(BaseModel):
    kind: str = Field(description="avatar 卡通头像 / card 节日贺卡")
    style: str = Field(description="头像：风格编号（avatar-styles.toml）；贺卡：模板编号（card-templates.toml）")
    file_id: int = Field(description="POST /api/drawing/uploads 返回的 id，浏览器直传完成后提交")
    text: str = Field("", description="贺卡祝福语，不填用模板的第一句")


@router.post("/works")
def create_work(body: WorkIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """选好风格或模板，建一件排队中的作品，马上返回。"""
    kind, style, text = body.kind, body.style, body.text.strip()
    if kind not in OPEN_KINDS:
        raise HTTPException(400, f"「{KINDS[kind][0]}」还没开放" if kind in KINDS else "不认识的作品类型")
    if kind == "avatar":
        if style not in drawing.load_styles():
            raise HTTPException(400, "没有这种风格，请重新选")
        text = ""
    else:
        template = drawing.load_templates().get(style)
        if template is None:
            raise HTTPException(400, "没有这套贺卡模板，请重新选")
        text = text or template.greetings[0]
        if len(text) > GREETING_MAX:
            raise HTTPException(400, f"祝福语不能超过 {GREETING_MAX} 个字")
    _check_quota(db, me, kind)
    if not DASHSCOPE_API_KEY:
        raise HTTPException(503, "AI 绘画暂时不能用，请稍后再试")
    photo = finish_upload(db, body.file_id, drawing.uploader_of(me), "drawing")
    work = drawing.submit(db, me, kind, style, photo, text)
    return {**_one(db, work), "quota": _quota_out(db, me)}


@router.get("/works")
def list_works(
    kind: str = "",
    page: int = Query(1, ge=1),
    size: int = Query(30, ge=1, le=60),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """我的作品，新的在前；counts 是各类作品数（不受 kind 筛选影响）。"""
    mine = select(DrawingWork).where(DrawingWork.resident_id == me.id)
    counts = dict(
        db.execute(
            select(DrawingWork.kind, func.count()).where(DrawingWork.resident_id == me.id).group_by(DrawingWork.kind)
        ).all()
    )
    if kind:
        mine = mine.where(DrawingWork.kind == kind)
    total = db.scalar(select(func.count()).select_from(mine.subquery()))
    works = db.scalars(mine.order_by(DrawingWork.id.desc()).offset((page - 1) * size).limit(size)).all()
    files, names = _files(db, works), _names()
    if any(w.status == "queued" for w in works):
        drawing.kick()
    return {
        "total": total,
        "counts": {k: counts.get(k, 0) for k in KINDS},
        "page": page,
        "size": size,
        "items": [work_out(w, files, names, drawing.ahead_of(db, w)) for w in works],
    }


@router.get("/works/{work_id}")
def get_work(work_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一件作品：排队中、生成中时带前面还有几件、大约等多久；完成时带图片临时链接。只能看自己的。"""
    work = db.get(DrawingWork, work_id)
    if not work or work.resident_id != me.id:
        raise HTTPException(404, "没有这件作品")
    return _one(db, work)
