"""接单赚钱（D-124、D-140，docs/rules/opc.md）：手艺人主页与审核、推荐置顶、邻居点名找手艺人、数字概览。

找人帮忙（需求广场）就是邻里社区的需求帖（community_post，kind=help），发、接、私信、解决都走 services/community.py；
这里只拿它来算数，以及邻居从手艺人主页发需求时给手艺人发一条消息。
"""

from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.community import CommunityPost
from ..models.houses import Resident
from ..models.opc import OpcCourse, OpcEnroll, OpcStudio
from ..models.staff import Staff
from ..rules.opc import (
    AVAILABLE_MAX,
    CANCEL_BEFORE_HOURS,
    ENROLL_CLOSE_HOURS,
    FIELDS,
    INTRO_MAX,
    NAME_MAX,
    PINNED_MAX,
    SERVICE_NAME_MAX,
    SERVICE_PRICE_MAX,
    SERVICES_MAX,
    STUDIO_FLOW,
    STUDIO_STATUS,
    TAG_MAX,
    TAGS_MAX,
)
from ..timeutil import cn_date, cn_day_start, utcnow
from . import notify
from .community import check_text

LINK = "/s/community/opc"  # 居民端手艺人各页的路径


def studio_of(db: Session, resident_id: int) -> OpcStudio | None:
    return db.scalar(select(OpcStudio).where(OpcStudio.resident_id == resident_id))


def get_studio(db: Session, studio_id: int, me: Resident | None = None) -> OpcStudio:
    """看别人的主页只能看已上线的；自己的什么状态都能看。"""
    studio = db.get(OpcStudio, studio_id)
    if studio is None or (studio.status != "approved" and (me is None or studio.resident_id != me.id)):
        raise HTTPException(404, "没有这位手艺人")
    return studio


def _clean(text: str, limit: int, label: str, *, required: bool = True) -> str:
    text = text.strip()
    if required and not text:
        raise HTTPException(400, f"{label}要填")
    if len(text) > limit:
        raise HTTPException(400, f"{label}最多 {limit} 字")
    return text


def save_studio(
    db: Session,
    me: Resident,
    *,
    name: str,
    field: str,
    intro: str,
    available: str,
    services: list[dict],
    tags: list[str],
) -> OpcStudio:
    """开主页或改主页：校验、查违禁词，然后回到审核中（STUDIO_FLOW 里手艺人能走的那几步）。"""
    if field not in FIELDS:
        raise HTTPException(400, "选一个手艺分类")
    name = _clean(name, NAME_MAX, "招牌名")
    intro = _clean(intro, INTRO_MAX, "简介")
    available = _clean(available, AVAILABLE_MAX, "有空的时间", required=False)
    if not services:
        raise HTTPException(400, "至少写一样会做的活")
    if len(services) > SERVICES_MAX:
        raise HTTPException(400, f"会做的活最多 {SERVICES_MAX} 项")
    services = [
        {
            "name": _clean(s.get("name", ""), SERVICE_NAME_MAX, "活儿名称"),
            "price": _clean(s.get("price", ""), SERVICE_PRICE_MAX, "价格说明", required=False),
        }
        for s in services
    ]
    tags = list(dict.fromkeys(t for t in (_clean(t, TAG_MAX, "标签", required=False) for t in tags) if t))
    if len(tags) > TAGS_MAX:
        raise HTTPException(400, f"标签最多 {TAGS_MAX} 个")
    check_text(name, intro, available, *(s["name"] for s in services), *(s["price"] for s in services), *tags)

    studio = studio_of(db, me.id)
    if studio is None:
        studio = OpcStudio(resident_id=me.id)
        db.add(studio)
    elif studio.status != "pending" and (studio.status, "pending") not in STUDIO_FLOW:
        raise HTTPException(409, f"现在是「{STUDIO_STATUS[studio.status]}」，不能改")
    studio.name, studio.field, studio.intro, studio.available = name, field, intro, available
    studio.services, studio.tags = services, tags
    studio.status, studio.reject_reason, studio.updated_at = "pending", "", utcnow()
    db.commit()
    return studio


def review(db: Session, staff: Staff, studio: OpcStudio, approve: bool, reason: str) -> OpcStudio:
    """社区运营审核主页：通过就展示；不通过要写原因，站内信告诉手艺人。"""
    to = "approved" if approve else "rejected"
    if (studio.status, to) not in STUDIO_FLOW:
        raise HTTPException(409, f"现在是「{STUDIO_STATUS[studio.status]}」，不能审核")
    reason = reason.strip()
    if not approve and not reason:
        raise HTTPException(400, "不通过要写原因，手艺人照着改")
    now = utcnow()
    studio.status, studio.reject_reason = to, "" if approve else reason[:100]
    studio.reviewed_by, studio.reviewed_at = staff.id, now
    if approve and studio.approved_at is None:
        studio.approved_at = now
    notify.send(
        db,
        biz="opc",
        title=f"「{studio.name}」上线了" if approve else f"「{studio.name}」没通过审核",
        body="邻居在「接单赚钱」里能看到你会做的活了，有人找你会发消息"
        if approve
        else f"原因：{studio.reject_reason}。改好可以再提交",
        link=f"{LINK}/studio/{studio.id}" if approve else f"{LINK}/join",
        resident=studio.owner,
    )
    db.commit()
    return studio


def pin(db: Session, studio: OpcStudio, on: bool) -> OpcStudio:
    """社区运营开关推荐置顶：只有已上线的能推荐，同时最多 PINNED_MAX 位。"""
    if on and studio.pinned_at is None:
        if studio.status != "approved":
            raise HTTPException(409, "上线了的手艺人才能推荐")
        count = db.scalar(select(func.count()).select_from(OpcStudio).where(OpcStudio.pinned_at.is_not(None))) or 0
        if count >= PINNED_MAX:
            raise HTTPException(409, f"同时最多推荐 {PINNED_MAX} 位，先取消一位")
        studio.pinned_at = utcnow()
    elif not on:
        studio.pinned_at = None
    db.commit()
    return studio


def done_counts(db: Session, resident_ids: list[int]) -> dict[int, int]:
    """每位手艺人帮过几次：被发需求的人选中、已解决的需求帖条数。"""
    if not resident_ids:
        return {}
    rows = db.execute(
        select(CommunityPost.helper_id, func.count())
        .where(
            CommunityPost.kind == "help",
            CommunityPost.status == "solved",
            CommunityPost.hidden == "",
            CommunityPost.helper_id.in_(resident_ids),
        )
        .group_by(CommunityPost.helper_id)
    ).all()
    return dict(rows)


def studios(db: Session, field: str = "") -> list[OpcStudio]:
    """已上线的手艺人：推荐的在最前（先推荐的在前），其余帮过次数多的在前，一样多的新上线的在前。"""
    q = select(OpcStudio).where(OpcStudio.status == "approved")
    if field:
        if field not in FIELDS:
            raise HTTPException(400, "没有这个手艺分类")
        q = q.where(OpcStudio.field == field)
    rows = list(db.scalars(q))
    done = done_counts(db, [s.resident_id for s in rows])
    return sorted(
        rows,
        key=lambda s: (
            s.pinned_at is None,
            s.pinned_at.timestamp() if s.pinned_at else 0,
            -done.get(s.resident_id, 0),
            -(s.approved_at or s.created_at).timestamp(),
        ),
    )


def overview(db: Session, now: datetime) -> dict[str, int]:
    """接单赚钱顶上的数：上线的手艺人、等人接的需求、这个月解决的需求。"""
    month_start = cn_day_start(cn_date(now).replace(day=1))
    needs = (
        select(func.count()).select_from(CommunityPost).where(CommunityPost.kind == "help", CommunityPost.hidden == "")
    )
    return {
        "studios": db.scalar(select(func.count()).select_from(OpcStudio).where(OpcStudio.status == "approved")) or 0,
        "open_needs": db.scalar(needs.where(CommunityPost.status == "open")) or 0,
        "solved_this_month": db.scalar(
            needs.where(CommunityPost.status == "solved", CommunityPost.solved_at >= month_start)
        )
        or 0,
    }


def all_studios(db: Session) -> list[OpcStudio]:
    """后台看的全部主页：审核中的在前，然后推荐的，然后按最近改过的。"""
    q = select(OpcStudio).order_by(
        OpcStudio.status != "pending", OpcStudio.pinned_at.is_(None), OpcStudio.updated_at.desc()
    )
    return list(db.scalars(q))


def invite(db: Session, me: Resident, studio: OpcStudio, post_id: int) -> None:
    """邻居从手艺人主页发了需求（「找 TA 帮忙」）：给手艺人发一条消息，他点进去「我来接」就开了私信。"""
    if studio.status != "approved":
        raise HTTPException(404, "没有这位手艺人")
    if studio.resident_id == me.id:
        raise HTTPException(400, "不用找自己")
    post = db.get(CommunityPost, post_id)
    if post is None or post.kind != "help" or post.resident_id != me.id or post.hidden:
        raise HTTPException(404, "没有这条需求")
    if post.status != "open":
        raise HTTPException(409, "这条需求已经有人接了或结束了")
    notify.send(
        db,
        biz="opc",
        title=f"有邻居找你帮忙：{post.title}",
        body="点开看看，能做就点「我来接」，在私信里跟邻居谈",
        link=f"/s/community/post/{post.id}",
        resident=studio.owner,
    )
    db.commit()


# ---- 技能培训（D-144） ----


def courses(db: Session) -> list[OpcCourse]:
    """全部课，开课早的在前。"""
    return list(db.scalars(select(OpcCourse).order_by(OpcCourse.starts_at, OpcCourse.id)))


def get_course(db: Session, course_id: int) -> OpcCourse:
    course = db.get(OpcCourse, course_id)
    if course is None:
        raise HTTPException(404, "没有这门课")
    return course


def enrolled_counts(db: Session, course_ids: list[int]) -> dict[int, int]:
    """每门课报了几个人（取消的不算）。"""
    if not course_ids:
        return {}
    rows = db.execute(
        select(OpcEnroll.course_id, func.count())
        .where(OpcEnroll.course_id.in_(course_ids), OpcEnroll.cancelled_at.is_(None))
        .group_by(OpcEnroll.course_id)
    )
    return dict(rows.all())


def my_courses(db: Session, me: Resident) -> set[int]:
    """我报了（没取消）的课。"""
    return set(
        db.scalars(select(OpcEnroll.course_id).where(OpcEnroll.resident_id == me.id, OpcEnroll.cancelled_at.is_(None)))
    )


def enroll_closed(course: OpcCourse, now: datetime) -> bool:
    return now >= course.starts_at - timedelta(hours=ENROLL_CLOSE_HOURS)


def can_cancel(course: OpcCourse, now: datetime) -> bool:
    return now < course.starts_at - timedelta(hours=CANCEL_BEFORE_HOURS)


def _enroll_of(db: Session, me: Resident, course: OpcCourse) -> OpcEnroll | None:
    return db.scalar(select(OpcEnroll).where(OpcEnroll.course_id == course.id, OpcEnroll.resident_id == me.id))


def enroll(db: Session, me: Resident, course: OpcCourse, now: datetime) -> None:
    """报名：没截止、有名额才行；已经报了不重复报，取消过的重新报。"""
    row = _enroll_of(db, me, course)
    if row is not None and row.cancelled_at is None:
        return
    if enroll_closed(course, now):
        raise HTTPException(400, f"开课前 {ENROLL_CLOSE_HOURS} 小时截止报名，这门课已经截止了")
    if enrolled_counts(db, [course.id]).get(course.id, 0) >= course.seats:
        raise HTTPException(400, "名额报满了，下一期再来")
    if row is None:
        db.add(OpcEnroll(course_id=course.id, resident_id=me.id, created_at=now))
    else:
        row.cancelled_at, row.created_at = None, now
    db.commit()


def cancel_enroll(db: Session, me: Resident, course: OpcCourse, now: datetime) -> None:
    """取消报名：开课前 CANCEL_BEFORE_HOURS 小时以外才能自己取消。"""
    row = _enroll_of(db, me, course)
    if row is None or row.cancelled_at is not None:
        raise HTTPException(400, "你没报这门课")
    if not can_cancel(course, now):
        raise HTTPException(400, f"开课前 {CANCEL_BEFORE_HOURS} 小时以内不能自己取消，有事找社区运营")
    row.cancelled_at = now
    db.commit()
