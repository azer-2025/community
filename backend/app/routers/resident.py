"""居民端：手机号验证码、选房、绑定房屋（A3-10～A3-16，D-128）；身份 MCP 用的内部接口（A3-17～A3-19）；
报修、对话发图用的照片上传（A3-20、A3-21，D-129）。

接口约定见 docs/resident-api.md，规则见 docs/rules/resident.md、docs/rules/phone_code.md。
公众号授权（A3-03）做好之前，首次绑定只靠手机号验证码：核对上了直接发居民令牌；授权接好后在这里补上 openid。
"""

import re
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config, errors
from ..db import get_db
from ..deps import current_resident
from ..models.album import Album, AlbumPhoto
from ..models.houses import House, Resident
from ..models.notices import Notice
from ..models.parcels import Parcel
from ..models.tickets import Ticket
from ..rules import phone_code as code_rules
from ..rules import resident as rules
from ..rules.family_care import DEMO_TICKET_SOURCE
from ..rules.tickets import OPEN_STATUSES
from ..security import create_resident_token, hash_password, verify_password
from ..serial.album import photo_out
from ..services import household, phone_code, ticket_photos
from ..services import resident as svc
from ..services.album import space_of
from ..services.storage import start_upload
from ..storage.buckets import BUCKETS
from ..timeutil import cn_iso, utcnow

router = APIRouter(prefix="/api/resident", tags=["居民端：绑定房屋"])
PHONE = re.compile(r"1\d{10}")
PURPOSE = "resident_bind"
LOGIN_PURPOSE = "resident_login"
NOTICES_ON_HOME = 3
RECENT_PHOTOS = 6


def phone_ok(phone: str) -> str:
    if not PHONE.fullmatch(phone):
        raise HTTPException(400, "手机号要填 11 位、1 开头的数字")
    return phone


class CodeIn(BaseModel):
    phone: str = Field(max_length=20, description="要绑定的手机号，11 位")


@router.post("/auth/phone-code")
@router.post("/phone-code")
def send_code(body: CodeIn, db: Session = Depends(get_db)):
    """给要绑定的手机号发 6 位验证码：5 分钟有效、60 秒后才能重发（A3-10）。开发模式下验证码直接返回（dev_code，D-114）。"""
    phone = phone_ok(body.phone)
    svc.check_fail_limit(db, phone)
    return _send_code(db, phone, PURPOSE)


def _send_code(db: Session, phone: str, purpose: str) -> dict:
    code = phone_code.send(db, phone, purpose)
    out = {"cooldown_seconds": code_rules.RESEND_SECONDS, "expires_in_seconds": code_rules.VALID_MINUTES * 60}
    if config.DEV_MODE and not phone_code.real_sms_enabled(purpose):
        out["dev_code"] = code
    return out


def login_phone(phone: str) -> str:
    phone = phone_ok(phone)
    if (
        config.DEV_MODE
        and not phone_code.real_sms_enabled(LOGIN_PURPOSE)
        and phone not in config.RESIDENT_LOGIN_DEMO_PHONES
    ):
        raise HTTPException(503, "当前环境仅支持已配置的演示号码登录")
    return phone


@router.post("/auth/login-code")
@router.post("/login-code")
def send_login_code(body: CodeIn, db: Session = Depends(get_db)):
    return _send_code(db, login_phone(body.phone), LOGIN_PURPOSE)


class LoginIn(CodeIn):
    code: str = Field(min_length=6, max_length=6)


class PasswordLoginIn(CodeIn):
    password: str = Field(min_length=1, max_length=64)


class SetPasswordIn(BaseModel):
    password: str = Field(min_length=6, max_length=20)


class ResetPasswordIn(CodeIn):
    code: str = Field(min_length=6, max_length=6)
    password: str = Field(min_length=6, max_length=20)


def _check_password_format(password: str) -> str:
    pw = password.strip()
    if len(pw) < 6 or len(pw) > 20:
        raise HTTPException(400, "密码长度需为 6～20 位")
    return pw


def _get_or_register_resident(db: Session, phone: str) -> tuple[Resident, bool]:
    """按手机号查找住户；若尚未登记则自动注册开通，方便首次手机号验证码直接进入并设置密码。"""
    rows = db.scalars(select(Resident).where(Resident.phone == phone, Resident.activated).order_by(Resident.id)).all()
    if rows:
        return rows[0], False
    inactive = db.scalars(select(Resident).where(Resident.phone == phone).order_by(Resident.id)).first()
    if inactive is not None:
        inactive.activated = True
        db.flush()
        return inactive, True
    house = db.scalar(select(House).order_by(House.id))
    if house is None:
        raise HTTPException(503, "社区基础房屋尚未初始化，请联系物业")
    resident = Resident(
        house_id=house.id,
        name=f"住户{phone[-4:]}",
        phone=phone,
        relation="业主",
        activated=True,
        password_hash="",
    )
    db.add(resident)
    db.flush()
    return resident, True


@router.post("/auth/login")
@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    """手机号验证码登录；新手机号首次通过验证码自动注册开通并返回 needs_password 引导设置密码。"""
    phone = login_phone(body.phone)
    code = phone_code.check(db, phone, LOGIN_PURPOSE, body.code)
    resident, is_new = _get_or_register_resident(db, phone)
    phone_code.use(db, code)
    db.commit()
    return _session(resident, is_new=is_new)


@router.post("/auth/login-password")
@router.post("/login-password")
def login_with_password(body: PasswordLoginIn, db: Session = Depends(get_db)):
    """手机号 + 密码登录。"""
    phone = phone_ok(body.phone)
    rows = db.scalars(select(Resident).where(Resident.phone == phone, Resident.activated).order_by(Resident.id)).all()
    if not rows:
        raise HTTPException(400, "该手机号尚未注册，请先用验证码登录")
    hashed = next((r.password_hash for r in rows if r.password_hash), "")
    if not hashed:
        raise HTTPException(400, "该账号还未设置密码，请先用验证码登录并设置密码")
    if not verify_password(body.password.strip(), hashed):
        raise HTTPException(400, "密码不正确，请重试或改用验证码登录")
    return _session(rows[0])


@router.post("/auth/set-password")
@router.post("/set-password")
def set_password(body: SetPasswordIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """登录后首次设置或修改登录密码（同步写入同一手机号下的全部住户记录）。"""
    pw = _check_password_format(body.password)
    hashed = hash_password(pw)
    rows = db.scalars(select(Resident).where(Resident.phone == me.phone)).all()
    for r in rows:
        r.password_hash = hashed
    db.commit()
    return {"ok": True}


@router.post("/auth/reset-password")
@router.post("/reset-password")
def reset_password(body: ResetPasswordIn, db: Session = Depends(get_db)):
    """忘记密码：通过手机短信验证码重置密码并直接登录。"""
    phone = login_phone(body.phone)
    pw = _check_password_format(body.password)
    code = phone_code.check(db, phone, LOGIN_PURPOSE, body.code)
    resident, is_new = _get_or_register_resident(db, phone)
    hashed = hash_password(pw)
    rows = db.scalars(select(Resident).where(Resident.phone == phone)).all()
    for r in rows:
        r.password_hash = hashed
    phone_code.use(db, code)
    db.commit()
    return _session(resident, is_new=is_new)


@router.post("/auth/renew")
def renew_session(me: Resident = Depends(current_resident)):
    return _session(me)


@router.get("/auth/me")
@router.get("/me")
def resident_me(me: Resident = Depends(current_resident)):
    return svc.resident_out(me)


@router.get("/home")
def resident_home(response: Response, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "private, no-store"
    parcels = db.scalars(
        select(Parcel).where(Parcel.house_id == me.house_id, Parcel.status == "waiting").order_by(Parcel.in_at)
    ).all()
    notices = db.scalars(
        select(Notice).where(Notice.published).order_by(Notice.created_at.desc()).limit(NOTICES_ON_HOME)
    ).all()
    open_tickets = db.scalars(
        select(Ticket).where(
            Ticket.house_id == me.house_id, Ticket.status.in_(OPEN_STATUSES), Ticket.source != DEMO_TICKET_SOURCE
        )
    ).all()
    album = db.scalar(select(Album).where(Album.house_id == me.house_id, Album.household == household.group_of(me)))
    recent = []
    if album is not None:
        recent = db.scalars(
            select(AlbumPhoto)
            .where(AlbumPhoto.album_id == album.id, AlbumPhoto.deleted_at.is_(None))
            .order_by(AlbumPhoto.sort_at.desc(), AlbumPhoto.id.desc())
            .limit(RECENT_PHOTOS)
        ).all()
    return {
        "name": me.name,
        "phone": f"{me.phone[:3]}****{me.phone[-4:]}",
        "house": me.house.label,
        "parcels": [{"carrier": p.carrier, "pickup_code": p.pickup_code} for p in parcels],
        "notices": [{"id": n.id, "kind": n.kind, "title": n.title} for n in notices],
        "open_tickets": len(open_tickets),
        "album": {
            "photos": space_of(db, album).photos if album is not None else 0,
            "members": [r.name for r in household.members(db, me)],
            "recent": [photo_out(p) for p in recent],
        },
    }


@router.get("/houses/options")
def house_options(
    building_id: int | None = Query(None, description="不带给楼栋；带上给这栋的单元"),
    unit: str | None = Query(None, max_length=10, description="和 building_id 一起带，给这个单元的房号"),
    db: Session = Depends(get_db),
):
    """选房（A3-13）：楼栋 → 单元 → 房号逐级给，只给房号不给住户；顺带给物业电话，对不上时页面上显示。"""
    return {**svc.options(db, building_id, unit), "property_phone": rules.PROPERTY_PHONE}


class BindIn(BaseModel):
    name: str = Field(min_length=1, max_length=40, description="和物业登记的一致")
    phone: str | None = Field(None, max_length=20, description="首次绑定填；再添一套房不填，用已绑定的手机号")
    code: str | None = Field(None, min_length=4, max_length=10, description="首次绑定填验证码；再添一套房不填")
    house_id: int


@router.post("/bind")
def bind(body: BindIn, authorization: str = Header(default=""), db: Session = Depends(get_db)):
    """和台账核对（A3-14）：姓名 + 手机号 + 房屋对上了就记为已绑定、发居民令牌（当前房屋就是这套）。
    首次绑定要带手机号和验证码；已绑定的居民再添一套房不带验证码，带着居民令牌，用已绑定的手机号核对。"""
    row = None
    if body.code:
        if not body.phone:
            raise HTTPException(400, "请填手机号")
        phone = phone_ok(body.phone)
        svc.check_fail_limit(db, phone)  # 先查次数，被限住时不白白消耗验证码的输错次数
        row = phone_code.check(db, phone, PURPOSE, body.code)
    elif not authorization:
        raise HTTPException(400, "请填验证码")
    else:
        phone = current_resident(authorization, db).phone
    me = svc.match(db, body.name, phone, body.house_id)
    if row is not None:
        phone_code.use(db, row)
    me.activated = True
    db.commit()
    return _session(me)


def _session(me: Resident, *, is_new: bool = False) -> dict:
    now = utcnow()
    return {
        "token": create_resident_token(me.id, me.house_id),
        "expires_at": cn_iso(now + timedelta(hours=config.RESIDENT_TOKEN_TTL_HOURS)),
        "resident": svc.resident_out(me),
        "needs_password": not bool(me.password_hash),
        "is_new": is_new,
    }


# ---- 内部接口：给身份 MCP 用（mcp/hys_identity/，docs/mcp-tools/identity.md） ----

internal = APIRouter(prefix="/resident", tags=["内部：居民身份"])


# 会话里没有居民（还没绑定的人进来对话）时 MCP 不带 resident_id、house_id，按没绑定答


@internal.get("/me")
def internal_me(resident_id: int | None = None, house_id: int | None = None, db: Session = Depends(get_db)):
    """get_current_resident（A3-17）：会话里的居民是谁、当前房屋、绑了几套房；没绑定（或已从台账移除）给引导文案。"""
    me = svc.bound(db, resident_id, house_id)
    if me is None:
        return {"bound": False, "message": rules.NOT_BOUND_TEXT, "link": rules.BIND_PATH}
    return {
        "bound": True,
        "name": me.name,
        "phone_tail": me.phone[-4:],
        "relation": me.relation,
        "house": svc.house_out(me.house),
        "house_count": len(svc.houses_of(db, me)),
    }


@internal.get("/houses")
def internal_houses(resident_id: int | None = None, house_id: int | None = None, db: Session = Depends(get_db)):
    """list_my_houses（A3-18）：本人绑定的每套房，当前这套在前；没绑定返回 403 not_bound 和引导文案（A3-19）。"""
    me = svc.bound(db, resident_id, house_id)
    if me is None:
        raise errors.Fail(403, rules.NOT_BOUND_TEXT, code=rules.NOT_BOUND_CODE)
    return {
        "houses": [
            {**svc.house_out(r.house), "relation": r.relation, "current": r.id == me.id} for r in svc.houses_of(db, me)
        ]
    }


# ---- 照片上传（A3-20、A3-21，D-129）----

# 居民端核心接口能传的用途：报修、对话发图都进报修照片的桶。相册、社区等服务用自己的上传接口
SERVICES = (ticket_photos.SERVICE,)


class UploadIn(BaseModel):
    service: str = Field(description="上传用途，现在只有 tickets（报修、对话发图）")
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int = Field(description="文件字节数，浏览器 File.size")


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张照片：按用途查类型和大小，返回直传表单，文件不经过中台（A3-20）。"""
    if body.service not in SERVICES:
        raise HTTPException(400, f"没有「{body.service}」这个上传用途")
    form = start_upload(db, body.service, body.filename, body.content_type, body.size, svc.uploader_of(me))
    return {
        "file_id": form["id"],
        "upload": {"url": form["url"], "fields": form["fields"]},
        "max_size": BUCKETS[body.service].max_bytes,
        "expires_in": form["expires_in"],
    }


@router.post("/uploads/{file_id}/complete")
def complete_upload(file_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """传完确认：核对大小和真实类型，转正、压成大图和缩略图，返回只给本人的临时链接（A3-20、A3-21）。

    别人的上传和不存在一样返回 404；重复确认返回同一张。
    """
    photo = ticket_photos.register(db, file_id, svc.uploader_of(me))
    return {**ticket_photos.photo_out(photo), "expires_in": ticket_photos.LINK_SECONDS}
