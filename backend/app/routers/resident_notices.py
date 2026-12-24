"""居民端看活动与报名（D-250）。

活动主数据用后台已有的 `notice`（物业在后台发），这里只补居民侧：列表、详情、报名、取消。
名额靠 **锁住 notice 行再数报名人数**，不新增计数器，避免两套数字对不上。
"""

from contextlib import suppress
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.merchant import Merchant
from ..models.notices import Notice, Signup
from ..models.shop_activity import ShopActivity
from ..rules import community as rules
from ..rules import shop_activity as shop_activity_rules
from ..serial.notices import notice_out
from ..services import notify, shop_media
from ..services import photos as photo_svc
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/community/notices", tags=["社区居民活动"])


def _joined(db: Session, notice_id: int) -> int:
    return (
        db.scalar(
            select(func.count()).select_from(Signup).where(Signup.notice_id == notice_id, Signup.waitlisted.is_(False))
        )
        or 0
    )


def _mine(db: Session, notice_id: int, resident_id: int) -> bool:
    return _row(db, notice_id, resident_id) is not None


def _row(db: Session, notice_id: int, resident_id: int) -> Signup | None:
    return db.scalar(select(Signup).where(Signup.notice_id == notice_id, Signup.resident_id == resident_id))


def _signup_open(notice: Notice) -> bool:
    """还能不能报名：没结束时，且距离开始还有 SIGNUP_CUTOFF_HOURS 以上（D-323）。"""
    now = utcnow()
    if notice.end_at is not None and notice.end_at < now:
        return False
    return not (notice.start_at is not None and now > notice.start_at - timedelta(hours=rules.SIGNUP_CUTOFF_HOURS))


def _ticket(signup: Signup) -> str:
    """签到码：就是报名记录的 6 位号，现场报给管家或给管家扫（D-319）。"""
    return f"{signup.id:06d}"


def _out(db: Session, notice: Notice, me: Resident) -> dict:
    data = notice_out(notice)
    joined = data["signup_count"]
    row = next((s for s in notice.signups if s.resident_id == me.id), None)
    is_merchant = notice.shop_activity_id is not None
    merchant = db.get(ShopActivity, notice.shop_activity_id) if is_merchant else None
    source = "merchant" if is_merchant else "property"
    data.update(
        {
            "source": source,
            "source_name": rules.ACTIVITY_SOURCES[source],
            "joined": joined,
            "capacity": notice.capacity,
            "full": bool(notice.capacity) and joined >= notice.capacity,
            "signed": row is not None,
            "signup_open": notice.kind == "activity" and not is_merchant and _signup_open(notice),
            "waitlisted": bool(row and row.waitlisted),
            "ticket": _ticket(row) if row and not row.waitlisted else None,
            "checked_in": bool(row.checked_in_at) if row else False,
            "kind": notice.kind,
            "kind_name": "社区活动" if notice.kind == "activity" else "物业通知",
            "starts_at": iso(notice.start_at) if notice.start_at else None,
            "ends_at": iso(notice.end_at) if notice.end_at else None,
        }
    )
    if merchant is not None:
        poster_id = merchant.poster_file_id or merchant.poster_thumb_file_id
        links = photo_svc.link_map(db, shop_media.SERVICE, [poster_id] if poster_id else [])
        data.update(
            {
                "photos": [links[poster_id]] if poster_id in links else [],
                "place": merchant.place,
                "starts_at": iso(merchant.starts_at),
                "ends_at": iso(merchant.ends_at),
                "capacity": merchant.capacity,
                "joined": merchant.joined,
                "full": bool(merchant.capacity) and merchant.joined >= merchant.capacity,
                "store_id": merchant.store_id,
                "store_name": merchant.store.name if merchant.store is not None else "",
                "join_mode": merchant.join_mode,
                "join_mode_name": shop_activity_rules.EVENT_JOIN_MODES.get(merchant.join_mode, merchant.join_mode),
                "fee_fen": merchant.fee_fen,
                "cancel_rule": merchant.cancel_rule,
                "signed": False,
                "signup_open": False,
                "waitlisted": False,
                "ticket": None,
                "checked_in": False,
            }
        )
    return data


def _published(db: Session, notice_id: int) -> Notice:
    notice = db.get(Notice, notice_id)
    if notice is None or not notice.published:
        raise HTTPException(404, "活动不存在或还没发布")
    if notice.shop_activity_id is not None:
        activity = db.get(ShopActivity, notice.shop_activity_id)
        merchant = db.get(Merchant, activity.merchant_id) if activity is not None else None
        if activity is None or activity.status != "published" or merchant is None or merchant.status != "approved":
            raise HTTPException(404, "活动不存在或还没发布")
    return notice


@router.get("")
def list_activities(
    kind: str = "activity",
    latest: bool = False,
    q: str = Query(default="", max_length=120),
    mine: bool = False,
    cursor: int | None = Query(default=None, description="上一页最后一条的 id，向后翻"),
    limit: int = Query(default=0, ge=0, le=100, description="0 = 不分页，全给（老前端）"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """居民能看到的活动（只列已发布，按开始时间排；可选游标分页，D-319）。"""
    active_shop_ids = (
        select(ShopActivity.id)
        .join(Merchant, Merchant.id == ShopActivity.merchant_id)
        .where(ShopActivity.status == "published", Merchant.status == "approved")
    )
    stmt = (
        select(Notice)
        .where(
            Notice.published.is_(True),
            or_(Notice.shop_activity_id.is_(None), Notice.shop_activity_id.in_(active_shop_ids)),
        )
        .options(selectinload(Notice.signups))
    )
    if kind:
        stmt = stmt.where(Notice.kind == kind)
    if q.strip():
        stmt = stmt.where(Notice.title.contains(q.strip(), autoescape=True))
    if mine:
        stmt = stmt.where(Notice.signups.any(Signup.resident_id == me.id))
    if latest:
        if cursor:
            stmt = stmt.where(Notice.id < cursor)
        stmt = stmt.order_by(Notice.id.desc())
    elif cursor:
        anchor = _published(db, cursor)
        if anchor.start_at is None:
            stmt = stmt.where(Notice.start_at.is_(None), Notice.id > cursor)
        else:
            stmt = stmt.where(
                Notice.start_at.is_(None)
                | (Notice.start_at > anchor.start_at)
                | ((Notice.start_at == anchor.start_at) & (Notice.id > cursor))
            )
    stmt = stmt.order_by(Notice.start_at.is_(None), Notice.start_at, Notice.id)
    if limit:
        stmt = stmt.limit(limit)
    return [_out(db, n, me) for n in db.scalars(stmt).all()]


@router.get("/{notice_id}")
def detail(notice_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return _out(db, _published(db, notice_id), me)


@router.post("/{notice_id}/signup")
def signup(
    notice_id: int,
    waitlist: bool = Query(default=False, description="满了就排候补（D-319）"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """报名。有名额才占得上；满员时 waitlist=true 进入候补，否则 409。"""
    # 锁住这一行，两个请求同时报名时会排队，不会都读到"还没满"
    notice = db.execute(select(Notice).where(Notice.id == notice_id).with_for_update()).scalar_one_or_none()
    if notice is None or not notice.published:
        raise HTTPException(404, "活动不存在或还没发布")
    if notice.kind != "activity":
        raise HTTPException(400, "这不是活动")
    if notice.shop_activity_id is not None:
        raise HTTPException(409, "商家活动只展示信息，请到门店了解报名 / 预约 / 领券")
    if notice.end_at is not None and notice.end_at < utcnow():
        raise HTTPException(409, "活动已经结束了")
    if notice.start_at is not None and utcnow() > notice.start_at - timedelta(hours=rules.SIGNUP_CUTOFF_HOURS):
        raise HTTPException(409, "报名已截止")
    if _mine(db, notice_id, me.id):
        return {"ok": True, "already": True, "joined": _joined(db, notice_id)}
    if notice.capacity and _joined(db, notice_id) >= notice.capacity:
        if not waitlist:
            raise HTTPException(409, "名额已满")
        db.add(Signup(notice_id=notice_id, resident_id=me.id, waitlisted=True))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
        ahead = db.scalar(
            select(func.count()).select_from(Signup).where(Signup.notice_id == notice_id, Signup.waitlisted.is_(True))
        )
        return {"ok": True, "waitlisted": True, "ahead": ahead or 0, "joined": _joined(db, notice_id)}
    db.add(Signup(notice_id=notice_id, resident_id=me.id))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return {"ok": True, "already": True, "joined": _joined(db, notice_id)}
    _notify_signup(db, notice, me)
    return {"ok": True, "already": False, "joined": _joined(db, notice_id)}


def _notify_signup(db: Session, notice: Notice, me: Resident) -> None:
    """报名成功告诉本人（消息中心能看到）。发不出去不影响报名。"""
    with suppress(Exception):  # 通知失败不回滚报名
        # notify.send 自己不 commit（跟调用方事务一起提交），这里补一次
        notify.send(
            db, biz="community", title="报名成功", body=f"「{notice.title}」已报名，记得按时到场。", resident=me
        )
        db.commit()


@router.delete("/{notice_id}/signup")
def cancel(notice_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    notice = db.get(Notice, notice_id, with_for_update=True)
    row = db.scalar(select(Signup).where(Signup.notice_id == notice_id, Signup.resident_id == me.id))
    if row is None:
        raise HTTPException(404, "没有报名记录")
    if row.checked_in_at:
        raise HTTPException(409, "已签到，不能取消报名")
    was_confirmed = not row.waitlisted
    db.delete(row)
    db.flush()
    if was_confirmed:
        # 腾出一个名额：按排队先后把第一个候补转正（D-319）
        first = db.scalar(
            select(Signup).where(Signup.notice_id == notice_id, Signup.waitlisted.is_(True)).order_by(Signup.id)
        )
        if first is not None:
            first.waitlisted = False
            if notice is not None:
                with suppress(Exception):
                    person = db.get(Resident, first.resident_id)
                    if person is not None:
                        notify.send(
                            db,
                            biz="community",
                            title="候补转正了",
                            body=f"「{notice.title}」有空位了，已为你报名成功，记得按时到场。",
                            resident=person,
                        )
    db.commit()
    return {"ok": True, "joined": _joined(db, notice_id)}
