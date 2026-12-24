"""商家活动（B）：商户端后台「活动管理」。店长 / 店员拟稿，店长发布、取消。

规则见 docs/rules/shop_activity.md；活动按门店隔离，商户取自令牌，不接受请求参数里的商户编号。
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import AwareDatetime, BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.merchant import MerchantStore, MerchantUser
from ..models.shop_activity import ShopActivity
from ..rules import shop_activity as rules
from ..serial import shop_activity as out
from ..services import merchant_log as log
from ..services import photos, shop_media
from ..services import shop_activity as activity_feed
from ..services.merchant import require_merchant
from ..timeutil import utcnow

router = APIRouter(prefix="/api/merchant/activities", tags=["商家活动"])
anyone = require_merchant("owner", "clerk")
owner = require_merchant("owner")


def _stores(user: MerchantUser) -> list[MerchantStore]:
    """这个账号能管的门店：店长全部，店员只有自己那家。"""
    return [user.store] if user.store_id else list(user.merchant.stores)


def _store(user: MerchantUser, store_id: int) -> MerchantStore:
    store = next((s for s in _stores(user) if s.id == store_id), None)
    if store is None:
        raise HTTPException(404, "没有这家门店")
    return store


def _get(db: Session, user: MerchantUser, activity_id: int) -> ShopActivity:
    row = db.get(ShopActivity, activity_id)
    if row is None or row.merchant_id != user.merchant_id or row.store_id not in {s.id for s in _stores(user)}:
        raise HTTPException(404, "活动不存在")
    return row


def _naive_utc(value: datetime) -> datetime:
    return value.astimezone(UTC).replace(tzinfo=None)


class ActivityIn(BaseModel):
    store_id: int
    title: str = Field(min_length=1, max_length=rules.TITLE_MAX)
    body: str = Field("", max_length=rules.BODY_MAX)
    place: str = Field(min_length=1, max_length=rules.PLACE_MAX)
    join_mode: str = Field("signup")
    fee_fen: int = Field(0, ge=0, le=rules.FEE_MAX_FEN)
    capacity: int = Field(20, ge=rules.CAPACITY_MIN, le=rules.CAPACITY_MAX)
    cancel_rule: str = Field("", max_length=rules.CANCEL_RULE_MAX)
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    signup_deadline: AwareDatetime | None = None
    poster_id: int | None = None
    poster_thumb_id: int | None = None

    @field_validator("title", "body", "place", "cancel_rule", mode="before")
    @classmethod
    def strip(cls, v: str) -> str:
        return v.strip() if isinstance(v, str) else v

    @field_validator("join_mode")
    @classmethod
    def join_mode_known(cls, v: str) -> str:
        if v not in rules.EVENT_JOIN_MODES:
            raise ValueError("参与方式只能是报名、预约或领券")
        return v


class CancelIn(BaseModel):
    reason: str = Field(min_length=1, max_length=rules.REASON_MAX)

    @field_validator("reason", mode="before")
    @classmethod
    def strip(cls, v: str) -> str:
        return v.strip() if isinstance(v, str) else v


def _values(db: Session, user: MerchantUser, body: ActivityIn) -> dict:
    store = _store(user, body.store_id)
    starts_at, ends_at = _naive_utc(body.starts_at), _naive_utc(body.ends_at)
    if ends_at <= starts_at:
        raise HTTPException(400, "结束时间要晚于开始时间")
    deadline = _naive_utc(body.signup_deadline) if body.signup_deadline else None
    if deadline and deadline > starts_at:
        raise HTTPException(400, "报名截止时间不能晚于活动开始时间")
    if bool(body.poster_id) != bool(body.poster_thumb_id):
        raise HTTPException(400, "海报要重新上传")
    if body.poster_id and body.poster_thumb_id:
        shop_media.own_photo(db, user, body.poster_id, body.poster_thumb_id)
    return {
        "store_id": store.id,
        "title": body.title,
        "body": body.body,
        "place": body.place,
        "join_mode": body.join_mode,
        "fee_fen": body.fee_fen,
        "capacity": body.capacity,
        "cancel_rule": body.cancel_rule,
        "starts_at": starts_at,
        "ends_at": ends_at,
        "signup_deadline": deadline,
        "poster_file_id": body.poster_id,
        "poster_thumb_file_id": body.poster_thumb_id,
    }


def _links(db: Session, rows: list[ShopActivity]) -> dict[int, str]:
    return photos.link_map(db, shop_media.SERVICE, out.photo_ids(rows))


@router.get("")
def list_activities(
    status: str = "",
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    if status and status not in rules.EVENT_STATUS:
        raise HTTPException(400, "没有这个状态")
    q = select(ShopActivity).where(
        ShopActivity.merchant_id == user.merchant_id,
        ShopActivity.store_id.in_([s.id for s in _stores(user)]),
    )
    if status:
        q = q.where(ShopActivity.status == status)
    rows = list(db.scalars(q.order_by(ShopActivity.id.desc())))
    links = _links(db, rows)
    return {
        "items": [out.out(a, links) for a in rows],
        "join_modes": [{"key": k, "name": v} for k, v in rules.EVENT_JOIN_MODES.items()],
        "limits": {
            "title": rules.TITLE_MAX,
            "body": rules.BODY_MAX,
            "place": rules.PLACE_MAX,
            "cancel_rule": rules.CANCEL_RULE_MAX,
            "capacity_min": rules.CAPACITY_MIN,
            "capacity_max": rules.CAPACITY_MAX,
            "fee_max_fen": rules.FEE_MAX_FEN,
            "reason": rules.REASON_MAX,
        },
    }


@router.get("/{activity_id}")
def get_activity(activity_id: int, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    row = _get(db, user, activity_id)
    return out.out(row, _links(db, [row]))


@router.post("", status_code=201)
def add_activity(body: ActivityIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    values = _values(db, user, body)
    row = ShopActivity(merchant_id=user.merchant_id, created_by=user.id, **values)
    db.add(row)
    db.flush()
    log.add(
        db,
        user,
        "activity_add",
        row.title,
        f"{row.store.name} · {rules.EVENT_JOIN_MODES[row.join_mode]} · {row.capacity} 个名额",
        row.store_id,
    )
    db.commit()
    db.refresh(row)
    return out.out(row, _links(db, [row]))


@router.put("/{activity_id}")
def edit_activity(
    activity_id: int, body: ActivityIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)
):
    row = _get(db, user, activity_id)
    if row.status == "cancelled":
        raise HTTPException(400, "活动已经取消，不能再改")
    if row.status != "draft" and user.role != "owner":
        raise HTTPException(403, "已发布的活动只有店长能改")
    values = _values(db, user, body)
    if row.status == "published" and values["ends_at"] <= utcnow():
        raise HTTPException(400, "活动已经结束了，不能再改")
    if not body.poster_id:
        values.pop("poster_file_id")
        values.pop("poster_thumb_file_id")
    for key, value in values.items():
        setattr(row, key, value)
    if row.status == "published":
        activity_feed.sync_notice(db, row)
    log.add(db, user, "activity_edit", row.title, "改了活动内容", row.store_id)
    db.commit()
    db.refresh(row)
    return out.out(row, _links(db, [row]))


@router.post("/{activity_id}/publish")
def publish_activity(activity_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    row = _get(db, user, activity_id)
    if row.status == "published":
        raise HTTPException(400, "活动已经发布了")
    if row.status == "cancelled":
        raise HTTPException(400, "活动已经取消，不能发布")
    if not row.poster_file_id:
        raise HTTPException(400, "先上传活动海报，再发布")
    if row.ends_at <= utcnow():
        raise HTTPException(400, "活动结束时间已经过了，改好时间再发布")
    if not row.title or not row.place:
        raise HTTPException(400, "活动主题和地址都要填")
    row.status = "published"
    row.published_at = utcnow()
    activity_feed.sync_notice(db, row)
    log.add(
        db,
        user,
        "activity_publish",
        row.title,
        f"{row.store.name} · {rules.EVENT_JOIN_MODES[row.join_mode]}",
        row.store_id,
    )
    db.commit()
    db.refresh(row)
    return out.out(row, _links(db, [row]))


@router.post("/{activity_id}/cancel")
def cancel_activity(
    activity_id: int, body: CancelIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)
):
    row = _get(db, user, activity_id)
    if row.status == "cancelled":
        raise HTTPException(400, "活动已经取消了")
    row.status = "cancelled"
    row.cancel_reason = body.reason
    row.cancelled_at = utcnow()
    activity_feed.sync_notice(db, row)
    log.add(db, user, "activity_cancel", row.title, f"原因：{body.reason}", row.store_id)
    db.commit()
    db.refresh(row)
    return out.out(row, _links(db, [row]))


@router.post("/poster", status_code=201)
def upload_poster(
    file: UploadFile = File(...),
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    """活动海报：调 AI 店长同一套压缩（大图 + 缩略图）存进 hys-shop 桶，返回编号和临时链接。"""
    shot = shop_media.save_photo(db, user, file.file.read(), file.filename or "")
    db.commit()
    links = photos.link_map(db, shop_media.SERVICE, [shot.large.id, shot.thumb.id])
    return {
        "poster_id": shot.large.id,
        "thumb_id": shot.thumb.id,
        "poster": links[shot.large.id],
        "thumb": links[shot.thumb.id],
        "width": shot.width,
        "height": shot.height,
    }
