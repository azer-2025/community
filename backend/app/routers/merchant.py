"""商户端账号（B，docs/merchant.md 第 2 节，D-201）：手机号验证码登录（B2-33）、申请入驻、待审核和被驳回时改资料、
上传营业执照。商户令牌由 A 的 security.create_merchant_token 签发；验证码用 A 的 phone_code（D-114）。

登录只给已入驻的手机号发验证码；申请入驻只给还没入驻的手机号发，提交后这个手机号成为店长，商户是「待审核」。
"""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..models.merchant import Merchant, MerchantStore, MerchantUser
from ..models.storage import StoredFile
from ..rules import phone_code as code_rules
from ..rules.merchant import CATEGORIES, STATUS, credit_code_ok
from ..security import create_merchant_token
from ..serial.merchant import me_out
from ..services import phone_code
from ..services.merchant import current_merchant_user, require_merchant
from ..services.storage import finish_upload, start_upload
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow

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
