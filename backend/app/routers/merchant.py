"""商户端账号（B，docs/merchant.md 第 2 节，D-201）：手机号验证码登录（B2-33）、申请入驻、待审核和被驳回时改资料、
上传营业执照；店长管门店和店员（D-218）。商户令牌由 A 的 security.create_merchant_token 签发；验证码用 A 的 phone_code（D-114）。

登录只给已入驻的手机号发验证码；申请入驻只给还没入驻的手机号发，提交后这个手机号成为店长，商户是「待审核」。
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..models.merchant import Merchant, MerchantStore, MerchantUser
from ..models.storage import StoredFile
from ..rules import phone_code as code_rules
from ..rules.merchant import (
    CATEGORIES,
    CLERKS_MAX,
    LOG_ACTIONS,
    LOG_DAYS,
    LOG_GROUPS,
    NAME_MAX,
    ROLES,
    SKILLS,
    STATUS,
    credit_code_ok,
)
from ..security import create_merchant_token
from ..serial.merchant import me_out
from ..services import merchant_log as log
from ..services import phone_code
from ..services.merchant import current_merchant_user, require_merchant, set_notify, set_skills
from ..services.shop import HOURS
from ..services.storage import finish_upload, start_upload
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/merchant", tags=["商户端"])
PHONE = r"^1\d{10}$"
PURPOSES = {"login": "merchant_login", "apply": "merchant_apply"}
EDITABLE = ("pending", "rejected")  # 这两种状态下店长能改资料、换营业执照
owner_any_status = require_merchant("owner", usable=False)


def _user_by_phone(db: Session, phone: str) -> MerchantUser | None:
    return db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))


def _me(db: Session, user: MerchantUser) -> dict:
    photo = db.get(StoredFile, user.merchant.license_file_id) if user.merchant.license_file_id else None
    return me_out(user, storage.temp_link(BUCKETS["merchant"], photo.key) if photo else None)


class CodeIn(BaseModel):
    phone: str = Field(pattern=PHONE)
    purpose: str = Field("login", description="login 登录 / apply 申请入驻")


@router.post("/auth/code")
def send_code(body: CodeIn, db: Session = Depends(get_db)):
    """获取验证码。开发模式下验证码直接返回（dev_code），短信通道接好前只能这样拿（D-114）。"""
    if body.purpose not in PURPOSES:
        raise HTTPException(400, "不认识的验证码用途")
    user = _user_by_phone(db, body.phone)
    if body.purpose == "login":
        if not user:
            raise HTTPException(400, "这个手机号还没有入驻，可以先申请入驻")
        if not user.active or not STATUS[user.merchant.status][1]:
            raise HTTPException(400, "这个账号已停用，请联系店长或物业")
    elif user:
        raise HTTPException(400, "这个手机号已经入驻了，直接登录就行")
    code = phone_code.send(db, body.phone, PURPOSES[body.purpose])
    out = {"resend_seconds": code_rules.RESEND_SECONDS}
    if config.DEV_MODE:
        out["dev_code"] = code
    return out


class LoginIn(BaseModel):
    phone: str = Field(pattern=PHONE)
    code: str = Field(min_length=1, max_length=10)


@router.post("/auth/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    row = phone_code.check(db, body.phone, PURPOSES["login"], body.code)
    user = _user_by_phone(db, body.phone)
    if not user or not user.active or not STATUS[user.merchant.status][1]:
        raise HTTPException(400, "这个账号已停用，请联系店长或物业")
    phone_code.use(db, row)
    user.last_login_at = utcnow()
    db.commit()
    return {"token": create_merchant_token(user.id), "me": _me(db, user)}


class ApplicationIn(BaseModel):
    """入驻资料：商户和第一家门店。"""

    name: str = Field(min_length=1, max_length=60, description="营业执照上的名称")
    credit_code: str
    contact_name: str = Field(min_length=1, max_length=40)
    category: str
    store_name: str = Field(min_length=1, max_length=60)
    store_address: str = Field(min_length=1, max_length=120)
    store_hours: str = Field("", max_length=60)

    @field_validator("name", "contact_name", "store_name", "store_address", "store_hours", mode="before")
    @classmethod
    def strip(cls, v: str) -> str:
        return v.strip() if isinstance(v, str) else v

    @field_validator("credit_code")
    @classmethod
    def check_credit_code(cls, v: str) -> str:
        v = v.strip().upper()
        if not credit_code_ok(v):
            raise ValueError("统一社会信用代码不对：18 位，看营业执照左上角，最后一位是校验码")
        return v

    @field_validator("category")
    @classmethod
    def check_category(cls, v: str) -> str:
        if v not in CATEGORIES:
            raise ValueError("请选择经营类别")
        return v


def _credit_code_taken(db: Session, code: str, merchant_id: int | None = None) -> None:
    other = db.scalar(select(Merchant).where(Merchant.credit_code == code))
    if other and other.id != merchant_id:
        raise HTTPException(400, "这个统一社会信用代码已经入驻过了，请联系物业")


class ApplyIn(ApplicationIn):
    phone: str = Field(pattern=PHONE)
    code: str = Field(min_length=1, max_length=10)


@router.post("/auth/apply")
def apply(body: ApplyIn, db: Session = Depends(get_db)):
    """申请入驻：验证码对了就建一个「待审核」的商户和第一家门店，这个手机号成为店长，直接登录。"""
    row = phone_code.check(db, body.phone, PURPOSES["apply"], body.code)
    if _user_by_phone(db, body.phone):
        raise HTTPException(400, "这个手机号已经入驻了，直接登录就行")
    _credit_code_taken(db, body.credit_code)
    m = Merchant(
        name=body.name,
        credit_code=body.credit_code,
        contact_name=body.contact_name,
        contact_phone=body.phone,
        category=body.category,
        status="pending",
        stores=[
            MerchantStore(name=body.store_name, address=body.store_address, phone=body.phone, hours=body.store_hours)
        ],
    )
    db.add(m)
    db.flush()
    user = MerchantUser(
        merchant_id=m.id, phone=body.phone, name=body.contact_name, role="owner", last_login_at=utcnow()
    )
    db.add(user)
    phone_code.use(db, row)
    db.commit()
    return {"token": create_merchant_token(user.id), "me": _me(db, user)}


@router.get("/me")
def me(user: MerchantUser = Depends(current_merchant_user), db: Session = Depends(get_db)):
    return _me(db, user)


@router.put("/application")
def update_application(
    body: ApplicationIn, user: MerchantUser = Depends(owner_any_status), db: Session = Depends(get_db)
):
    """待审核时改资料；被驳回后改好重新提交，回到「待审核」。"""
    m = user.merchant
    if m.status not in EDITABLE:
        raise HTTPException(400, f"商户现在是「{STATUS[m.status][0]}」，资料不能在这里改，请联系物业")
    _credit_code_taken(db, body.credit_code, m.id)
    m.name, m.credit_code, m.contact_name, m.category = body.name, body.credit_code, body.contact_name, body.category
    store = m.stores[0]
    store.name, store.address, store.hours = body.store_name, body.store_address, body.store_hours
    if m.status == "rejected":
        m.status = "pending"  # 重新提交，等物业再审
    db.commit()
    return _me(db, user)


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


def _uploader(user: MerchantUser) -> str:
    return f"merchant:{user.merchant_id}"


def _editable(user: MerchantUser) -> None:
    if user.merchant.status not in EDITABLE:
        raise HTTPException(400, f"商户现在是「{STATUS[user.merchant.status][0]}」，营业执照不能在这里换，请联系物业")


@router.post("/license/uploads")
def license_upload(body: UploadIn, user: MerchantUser = Depends(owner_any_status), db: Session = Depends(get_db)):
    """申请直传营业执照照片（10 MB 以内的图片）。"""
    _editable(user)
    return start_upload(db, "merchant", body.filename, body.content_type, body.size, _uploader(user))


class LicenseIn(BaseModel):
    file_id: int


@router.post("/license")
def set_license(body: LicenseIn, user: MerchantUser = Depends(owner_any_status), db: Session = Depends(get_db)):
    """直传完成后提交：营业执照换成这张。"""
    _editable(user)
    photo = finish_upload(db, body.file_id, _uploader(user), "merchant")
    user.merchant.license_file_id = photo.id
    db.commit()
    return _me(db, user)


# ---------- 门店与店员（D-218，docs/rules/merchant.md「门店与店员」）：店长管 ----------

owner = require_merchant("owner")


def _store_out(s: MerchantStore) -> dict:
    return {"id": s.id, "name": s.name, "address": s.address, "phone": s.phone, "hours": s.hours, "is_open": s.is_open}


def _staff_out(u: MerchantUser) -> dict:
    return {
        "id": u.id,
        "name": u.name,
        "phone": u.phone,
        "role": u.role,
        "role_name": ROLES[u.role],
        "store_id": u.store_id,
        "store": u.store.name if u.store else "全部门店",
        "active": u.active,
        "last_login_at": iso(u.last_login_at),
    }


@router.get("/staff")
def staff(user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """本商户的门店和全部账号（店长在前，停用的排后面）。"""
    users = db.scalars(select(MerchantUser).where(MerchantUser.merchant_id == user.merchant_id)).all()
    users = sorted(users, key=lambda u: (u.role != "owner", not u.active, u.id))
    return {"stores": [_store_out(s) for s in user.merchant.stores], "users": [_staff_out(u) for u in users]}


def _my_store(user: MerchantUser, store_id: int) -> MerchantStore:
    store = next((s for s in user.merchant.stores if s.id == store_id), None)
    if not store:
        raise HTTPException(404, "没有这家门店")
    return store


def _name(name: str) -> str:
    name = name.strip()
    if not name or len(name) > NAME_MAX:
        raise HTTPException(400, f"名字要填，{NAME_MAX} 个字以内")
    return name


def _active_clerks(db: Session, merchant_id: int) -> int:
    return db.scalar(
        select(func.count()).where(
            MerchantUser.merchant_id == merchant_id, MerchantUser.role == "clerk", MerchantUser.active
        )
    )


class ClerkIn(BaseModel):
    name: str
    phone: str = Field(pattern=PHONE)
    store_id: int


@router.post("/staff", status_code=201)
def add_clerk(body: ClerkIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    store = _my_store(user, body.store_id)
    if _user_by_phone(db, body.phone):
        raise HTTPException(409, "这个手机号已经是商户账号了，一个手机号只能属于一个商户")
    if _active_clerks(db, user.merchant_id) >= CLERKS_MAX:
        raise HTTPException(409, f"最多 {CLERKS_MAX} 个在用的店员账号，先停用不用的")
    clerk = MerchantUser(
        merchant_id=user.merchant_id, phone=body.phone, name=_name(body.name), role="clerk", store_id=store.id
    )
    db.add(clerk)
    log.add(db, user, "staff_add", clerk.name, f"{store.name}，手机尾号 {body.phone[-4:]}", store.id)
    db.commit()
    return _staff_out(clerk)


class ClerkEdit(BaseModel):
    name: str | None = None
    store_id: int | None = None
    active: bool | None = None


@router.put("/staff/{user_id}")
def edit_clerk(user_id: int, body: ClerkEdit, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """改店员的名字、门店，停用（马上退出登录）或重新启用。店长的账号不在这里改。"""
    clerk = db.get(MerchantUser, user_id)
    if not clerk or clerk.merchant_id != user.merchant_id:
        raise HTTPException(404, "没有这个账号")
    if clerk.role != "clerk":
        raise HTTPException(400, "店长的账号不能在这里改")
    before = (clerk.name, clerk.store.name if clerk.store else "", clerk.active)
    if body.name is not None:
        clerk.name = _name(body.name)
    if body.store_id is not None:
        clerk.store_id = _my_store(user, body.store_id).id
    if body.active is not None and body.active != clerk.active:
        if body.active and _active_clerks(db, user.merchant_id) >= CLERKS_MAX:
            raise HTTPException(409, f"最多 {CLERKS_MAX} 个在用的店员账号，先停用不用的")
        clerk.active = body.active
    db.flush()
    db.refresh(clerk, ["store"])
    changed = [
        f"{label} {old} → {new}"
        for label, old, new in (("名字", before[0], clerk.name), ("门店", before[1], clerk.store.name))
        if old != new
    ]
    if before[2] != clerk.active:
        changed.append("重新启用" if clerk.active else "停用")
    if changed:
        log.add(db, user, "staff_edit", clerk.name, "，".join(changed), clerk.store_id)
    db.commit()
    return _staff_out(clerk)


class StoreEdit(BaseModel):
    hours: str | None = Field(None, max_length=60)
    phone: str | None = Field(None, max_length=20)
    is_open: bool | None = None


@router.put("/stores/{store_id}")
def edit_store(store_id: int, body: StoreEdit, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """改营业时间、电话，暂停或恢复营业（暂停后居民下不了单，已经下的单照常处理）。"""
    store = _my_store(user, store_id)
    before = (store.hours, store.phone, store.is_open)
    if body.hours is not None:
        m = HOURS.fullmatch(body.hours.strip())
        if not m or not all(int(m[i]) < 24 and int(m[i + 1]) < 60 for i in (1, 3)):
            raise HTTPException(400, "营业时间写成 07:00–21:00 这样")
        store.hours = f"{int(m[1]):02d}:{m[2]}–{int(m[3]):02d}:{m[4]}"
    if body.phone is not None:
        store.phone = body.phone.strip()
    if body.is_open is not None:
        store.is_open = body.is_open
    changed = [
        f"{label} {old or '没填'} → {new or '没填'}"
        for label, old, new in (("营业时间", before[0], store.hours), ("电话", before[1], store.phone))
        if old != new
    ]
    if before[2] != store.is_open:
        changed.append("恢复营业" if store.is_open else "暂停营业")
    if changed:
        log.add(db, user, "store_edit", store.name, "，".join(changed), store.id)
    db.commit()
    return _store_out(store)


# ---------- 操作日志（D-221，docs/rules/merchant.md「操作日志」）：店长看 ----------


@router.get("/logs")
def logs(
    group: str = Query("", description="按分组筛：订单、商品与券、经营数据、门店与店员、内容与社区"),
    user_id: int | None = Query(None, description="按人筛"),
    before: int | None = Query(None, description="上一页最后一条的编号"),
    user: MerchantUser = Depends(owner),
    db: Session = Depends(get_db),
):
    """最近 LOG_DAYS 天的操作日志，新的在前，一页 50 条；groups、people 给页面上的筛选用。"""
    rows = log.page(db, user, group, user_id, before)
    people = db.scalars(
        select(MerchantUser).where(MerchantUser.merchant_id == user.merchant_id).order_by(MerchantUser.id)
    )
    return {
        "items": [
            {
                "id": r.id,
                "who": r.user.name or ROLES[r.user.role],
                "role": ROLES[r.user.role],
                "action": r.action,
                "action_name": LOG_ACTIONS[r.action][0],
                "group": LOG_ACTIONS[r.action][1],
                "target": r.target,
                "detail": r.detail,
                "store": r.store.name if r.store else "",
                "created_at": iso(r.created_at),
            }
            for r in rows
        ],
        "next": rows[-1].id if len(rows) == log.PAGE else None,
        "groups": LOG_GROUPS,
        "people": [{"id": u.id, "name": u.name or ROLES[u.role], "role": ROLES[u.role]} for u in people],
        "days": LOG_DAYS,
    }


# ---------- 技能、通知开关（docs/rules/merchant.md「技能」「通知」） ----------


@router.put("/skills")
def put_skills(body: dict[str, bool], user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """店长开关技能（只传改的那几个）。返回全部技能的开关。"""
    before = dict(user.merchant.skills)
    skills = set_skills(user.merchant, body)
    changed = [f"{SKILLS[k][0]}{'开' if v else '关'}" for k, v in body.items() if before.get(k) != v]
    if changed:
        log.add(db, user, "skill_edit", "技能", "、".join(changed))
    db.commit()
    return skills


@router.put("/notify")
def put_notify(
    body: dict[str, bool], user: MerchantUser = Depends(current_merchant_user), db: Session = Depends(get_db)
):
    """自己的通知开关（店长、店员都能改自己的）。"""
    out = set_notify(user, body)
    db.commit()
    return out
