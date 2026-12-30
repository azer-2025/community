"""AI 绘画（B2-43～B2-47、B3-31～B3-37）：居民端接口用居民会话令牌（deps.current_resident）。卡通头像、节日贺卡、
画作变动画，排队生成、查进度，同户每月免费次数；作品分享（不用登录的分享页）；冲印下单（付款走 services/payments.py）。
后台的冲印订单接口（`/api/drawing/admin/prints`）给冲印商、驿站员用（B3-36）。

生成一件作品三步（和相册一样直传，A 的 services/storage.py）：`POST /api/drawing/uploads` 申请直传表单（查格式、大小、
还有没有次数）→ 浏览器把照片直传对象存储 → `POST /api/drawing/works` 选风格或模板，建一件排队中的作品，马上返回。
画好没有用 `GET /api/drawing/works/{id}` 查。
"""

from html import escape
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import DASHSCOPE_API_KEY
from ..db import get_db
from ..deps import current_resident, require
from ..models.drawing import DrawingWork, PrintOrder
from ..models.houses import House, Resident
from ..models.staff import Staff
from ..models.storage import StoredFile
from ..rules.drawing import GREETING_MAX, KINDS, MONTHLY_FREE, PHOTO_MAX_MB, PRINT_QTY_MAX, PRINT_SIZES, PRINT_STATUS
from ..serial.drawing import print_out, work_out
from ..serial.payments import order_out
from ..services import drawing, payments
from ..services.resident_points import reserve_in_db
from ..services.storage import finish_upload, start_upload

router = APIRouter(prefix="/api/drawing", tags=["AI 绘画"])
OPEN_KINDS = ("avatar", "card", "animate")
SHARE_PAGE = Path(__file__).resolve().parents[1] / "serial" / "drawing_share.html"


def _names() -> dict[str, str]:
    return drawing.style_names()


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
        "motions": [{"key": m.key, "name": m.name, "hint": m.hint} for m in drawing.load_motions().values()],
        "print_sizes": [{"key": k, "name": name, "unit_fen": fen} for k, (name, fen) in PRINT_SIZES.items()],
        "print_qty_max": PRINT_QTY_MAX,
        "kinds": {
            k: {"name": name, "cost": cost, "open": k in OPEN_KINDS, "ready": bool(DASHSCOPE_API_KEY)}
            for k, (name, cost) in KINDS.items()
        },
        "quota": _quota_out(db, me),
        "photo_max_mb": PHOTO_MAX_MB,
        "greeting_max": GREETING_MAX,
    }


class UploadIn(BaseModel):
    points: bool = False
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int = Field(description="文件字节数，浏览器 File.size")
    kind: str = Field("avatar", description="要做哪种作品：按它扣的次数查够不够")


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张照片。格式不对、超过大小、本月次数用完了都在这一步拒绝，不白传。"""
    if not body.points:
        _check_quota(db, me, body.kind if body.kind in OPEN_KINDS else "avatar")
    return start_upload(db, "drawing", body.filename, body.content_type, body.size, drawing.uploader_of(me))


class WorkIn(BaseModel):
    points: bool = False
    kind: str = Field(description="avatar 卡通头像 / card 节日贺卡 / animate 画作变动画")
    style: str = Field(
        description="头像：风格编号（avatar-styles.toml）；贺卡：模板编号（card-templates.toml）；动画：动法（animate-motions.toml）"
    )
    file_id: int = Field(description="POST /api/drawing/uploads 返回的 id，浏览器直传完成后提交")
    text: str = Field("", description="贺卡祝福语，不填用模板的第一句")


@router.post("/works")
def create_work(
    request: Request, body: WorkIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """选好风格或模板，建一件排队中的作品，马上返回。"""
    kind, style, text = body.kind, body.style, body.text.strip()
    if kind not in OPEN_KINDS:
        raise HTTPException(400, f"「{KINDS[kind][0]}」还没开放" if kind in KINDS else "不认识的作品类型")
    if kind == "avatar":
        if style not in drawing.load_styles():
            raise HTTPException(400, "没有这种风格，请重新选")
        text = ""
    elif kind == "animate":
        if style not in drawing.load_motions():
            raise HTTPException(400, "没有这种动法，请重新选")
        text = ""
    else:
        template = drawing.load_templates().get(style)
        if template is None:
            raise HTTPException(400, "没有这套贺卡模板，请重新选")
        text = text or template.greetings[0]
        if len(text) > GREETING_MAX:
            raise HTTPException(400, f"祝福语不能超过 {GREETING_MAX} 个字")
        try:
            drawing.check_greeting(text)  # 内容安全（B4-65）：违禁词不让提交
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
    if not body.points:
        _check_quota(db, me, kind)
    if not DASHSCOPE_API_KEY:
        raise HTTPException(503, "AI 绘画暂时不能用，请稍后再试")
    photo = finish_upload(db, body.file_id, drawing.uploader_of(me), "drawing")
    hold = None
    if body.points and drawing.quota(db, me).left < KINDS[kind][1]:
        hold = reserve_in_db(db, request, me.id, kind)
    work = drawing.submit(db, me, kind, style, photo, text, hold)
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
    drawing.ensure_demo_data(db, me)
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


def _mine(db: Session, work_id: int, me: Resident) -> DrawingWork:
    work = db.get(DrawingWork, work_id)
    if not work or work.resident_id != me.id:
        raise HTTPException(404, "没有这件作品")
    return work


# ---- 分享（B3-33） ----


@router.post("/works/{work_id}/share")
def share_work(work_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """生成（或取回已有的）分享链接。只有画好的作品能分享。"""
    work = _mine(db, work_id, me)
    if work.status != "done":
        raise HTTPException(409, "作品还没画好，画好了才能分享")
    token = drawing.share(db, work)
    return {"token": token, "path": f"/api/drawing/share/{token}"}


@router.delete("/works/{work_id}/share")
def unshare_work(work_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """取消分享：原来的链接打不开了。"""
    drawing.unshare(db, _mine(db, work_id, me))
    return {"ok": True}


@router.get("/share/{token}", response_class=HTMLResponse, include_in_schema=False)
def share_page(token: str, db: Session = Depends(get_db)):
    """分享页：不用登录，只有这一件作品（图片或视频、贺卡祝福语）。微信里打开直接看，长按图片能保存。"""
    work = drawing.shared(db, token)
    if work is None:
        page = SHARE_PAGE.read_text(encoding="utf-8")
        body = '<p class="gone">这个分享已经取消或过期了</p>'
        return HTMLResponse(page.replace("{{title}}", "分享已失效").replace("{{body}}", body), status_code=404)
    files = _files(db, [work])
    media = drawing.link(files[work.result_file_ids[0]].key)
    cover = drawing.link(files[work.thumb_file_ids[0]].key)
    kind = KINDS[work.kind][0]
    if work.kind == "animate":
        body = (
            f'<video src="{escape(media)}" poster="{escape(cover)}" controls autoplay loop muted playsinline '
            f'webkit-playsinline x5-playsinline aria-label="{kind}"></video>'
        )
    else:
        body = f'<img src="{escape(media)}" alt="{kind}">'
        if work.kind == "card" and work.text:
            body += f'<p class="text">{escape(work.text)}</p>'
    body += f'<p class="from">{kind} · 来自汉阳澍社区 AI 绘画</p>'
    page = SHARE_PAGE.read_text(encoding="utf-8")
    return HTMLResponse(page.replace("{{title}}", f"送你一张{kind}").replace("{{body}}", body))


# ---- 冲印：居民下单、查单（B3-35） ----


class PrintIn(BaseModel):
    work_id: int
    size: str = Field(description="尺寸编号，见 GET /api/drawing/meta 的 print_sizes")
    qty: int = Field(ge=1, le=PRINT_QTY_MAX)


def _thumbs(db: Session, works: dict[int, DrawingWork]) -> dict[int, str]:
    files = _files(db, list(works.values()))
    return {wid: drawing.link(files[w.thumb_file_ids[0]].key) for wid, w in works.items() if w.thumb_file_ids}


def _prints_out(db: Session, orders: list[PrintOrder]) -> list[dict]:
    works = {w.id: w for w in db.scalars(select(DrawingWork).where(DrawingWork.id.in_({o.work_id for o in orders})))}
    thumbs = _thumbs(db, works)
    return [print_out(o, works.get(o.work_id), thumbs.get(o.work_id)) for o in orders]


@router.post("/prints")
def create_print(body: PrintIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """下冲印单：金额按规则单价在服务端算，返回冲印单和支付单（前端按 pay.prepay 去付钱）。"""
    work = _mine(db, body.work_id, me)
    try:
        order, pay = drawing.create_print(db, me, work, body.size, body.qty)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    return {"order": _prints_out(db, [order])[0], "pay": {**order_out(pay), "prepay": payments.prepay(pay)}}


def _my_print(db: Session, print_id: int, me: Resident) -> PrintOrder:
    order = db.get(PrintOrder, print_id)
    if not order or order.resident_id != me.id:
        raise HTTPException(404, "没有这张冲印单")
    pay = payments.by_no(db, order.pay_no)
    if pay is not None:
        payments.expire(db, pay)  # 过了付款期限没付的，冲印单跟着取消
        db.refresh(order)
    return order


@router.get("/prints")
def list_prints(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我的冲印单，新的在前。"""
    drawing.ensure_demo_data(db, me)
    orders = db.scalars(
        select(PrintOrder).where(PrintOrder.resident_id == me.id).order_by(PrintOrder.id.desc()).limit(50)
    ).all()
    for o in orders:
        if o.status == "unpaid":
            _my_print(db, o.id, me)
    return {"items": _prints_out(db, list(orders))}


@router.get("/prints/{print_id}")
def get_print(print_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    order = _my_print(db, print_id, me)
    out = _prints_out(db, [order])[0]
    pay = payments.by_no(db, order.pay_no)
    if pay is not None and pay.status == "unpaid":
        out["pay"] = {**order_out(pay), "prepay": payments.prepay(pay)}
    elif pay is not None and pay.status == "review":
        out["pay"] = order_out(pay)
    return out


# ---- 冲印订单后台：冲印商、驿站员（B3-36） ----

print_staff = require("printer", "station")


@router.get("/admin/prints")
def admin_prints(
    status: str = "",
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    staff: Staff = Depends(print_staff),
    db: Session = Depends(get_db),
):
    """冲印单列表（不含待支付、已取消）。冲印商默认看待接单、冲印中，驿站员看送驿站中、待取件；counts 是各状态的单数。"""
    shown = [k for k in PRINT_STATUS if k not in ("unpaid", "closed")]
    if status and status not in shown:
        raise HTTPException(400, "没有这个状态")
    q = select(PrintOrder).where(PrintOrder.status.in_([status] if status else shown))
    counts = dict(
        db.execute(
            select(PrintOrder.status, func.count()).where(PrintOrder.status.in_(shown)).group_by(PrintOrder.status)
        ).all()
    )
    total = db.scalar(select(func.count()).select_from(q.subquery()))
    orders = db.scalars(q.order_by(PrintOrder.id.desc()).offset((page - 1) * size).limit(size)).all()
    items = _prints_out(db, list(orders))
    people = {r.id: r for r in db.scalars(select(Resident).where(Resident.id.in_({o.resident_id for o in orders})))}
    houses = {h.id: h for h in db.scalars(select(House).where(House.id.in_({o.house_id for o in orders})))}
    for item, o in zip(items, orders, strict=True):
        r, h = people.get(o.resident_id), houses.get(o.house_id)
        item["resident"] = {
            "name": r.name if r else "",
            "phone_tail": r.phone[-4:] if r and r.phone else "",
            "house": f"{h.building.name} {h.unit}-{h.room}" if h else "",
        }
    return {
        "total": total,
        "page": page,
        "size": size,
        "counts": {k: counts.get(k, 0) for k in shown},
        "statuses": {k: PRINT_STATUS[k] for k in shown},
        "items": items,
    }


@router.get("/admin/prints/{print_id}/file")
def admin_print_file(print_id: int, staff: Staff = Depends(print_staff), db: Session = Depends(get_db)):
    """作品原图的临时下载链接（带 AI 生成标识），冲印商拿去印。"""
    order = db.get(PrintOrder, print_id)
    if order is None or order.status in ("unpaid", "closed"):
        raise HTTPException(404, "没有这张冲印单")
    work = db.get(DrawingWork, order.work_id)
    f = db.get(StoredFile, work.result_file_ids[0])
    return {"url": drawing.link(f.key), "filename": f"冲印{order.id}-{PRINT_SIZES[order.size][0]}x{order.qty}.webp"}


@router.post("/admin/prints/{print_id}/next")
def admin_print_next(print_id: int, staff: Staff = Depends(print_staff), db: Session = Depends(get_db)):
    """冲印单往下走一步：冲印商「接单」「印好了，送驿站」，驿站员「已到驿站」（生成取件码、驿站登记包裹）、「居民已取件」。
    接单、到驿站、取件时给居民发通知（B4-64）。"""
    order = db.get(PrintOrder, print_id)
    if order is None or order.status in ("unpaid", "closed"):
        raise HTTPException(404, "没有这张冲印单")
    try:
        drawing.advance(db, order, staff)
    except PermissionError as e:
        raise HTTPException(403, str(e)) from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    return _prints_out(db, [order])[0]
