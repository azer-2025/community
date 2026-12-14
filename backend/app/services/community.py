"""邻里社区（D-118，docs/rules/community.md）：发帖与求助、点赞收藏评论、举报隐藏、求助私信与感谢积分、照片复核。

- 文字发出前查违禁词（和营销内容同一张表）；求助里有急事的词不发，告诉居民去报修或一键呼救。
- 照片发出后由识图模型在后台复核（`kick_image_check()`），判为违规的帖子隐藏、进后台「邻里审核」。
- 名字：昵称 +「1栋 2 单元」或「邻居」，不显示门牌号和手机号；求助私信经平台转，双方看不到手机号。
- 商家（D-220）：入驻门店以门店身份发帖、回评论走 services/shop_community.py，发帖、评论、删除用这里的 new_post、
  new_comment、drop_comment、remove，审核、举报、照片复核和居民的帖子同一套；居民发帖可以选「提到的店」（store_id）。
"""

import tempfile
import threading
from collections.abc import Iterable
from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..ai import client as ai
from ..ai import vision
from ..db import SessionLocal
from ..models.community import (
    CommunityComment,
    CommunityHelpOffer,
    CommunityImage,
    CommunityMessage,
    CommunityPointLog,
    CommunityPost,
    CommunityProfile,
    CommunityReaction,
    CommunityTargetReport,
)
from ..models.houses import Resident
from ..models.merchant import MerchantStore
from ..models.storage import StoredFile
from ..rules.community import (
    HELP_FLOW,
    HELP_IMAGES_MAX,
    HELP_KINDS,
    HELP_STATUS,
    IMAGES_MAX,
    NAME_SHOW,
    REPORT_HIDE_AT,
    REPORT_REASONS,
    THANKS_POINTS,
    TOPICS,
    URGENT,
)
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow
from . import photos
from .marketing import check as banned_words

SERVICE = "community"
IMAGE_PROMPT = (
    "这是居民发在小区邻里论坛上的照片。判断它能不能公开给邻居看：色情低俗、血腥暴力、违法、"
    "带二维码或手机号微信号的广告、露出他人身份证件或门牌的隐私照片都算不能。"
    "只回一行：能发，或者「不能发：原因（10 个字以内）」。"
)


def uploader_of(me: Resident) -> str:
    return f"resident:{me.id}"


# ---- 社区资料、名字 ----


def profile_of(db: Session, resident: Resident) -> CommunityProfile:
    """居民的社区资料，第一次用时建：昵称默认「邻居」加 4 位数（按居民编号算，不随机，不重名概率大）。"""
    profile = db.scalars(select(CommunityProfile).where(CommunityProfile.resident_id == resident.id)).first()
    if profile is None:
        profile = CommunityProfile(resident_id=resident.id, nickname=f"邻居{(resident.id * 7919) % 9000 + 1000}")
        db.add(profile)
        db.flush()
    return profile


def profiles(db: Session, residents: Iterable[Resident | None]) -> dict[int, CommunityProfile]:
    """一批居民的社区资料（列表里一次查完；没有的建上）。商家发的帖子、评论作者是 None，跳过。"""
    people = {r.id: r for r in residents if r is not None}
    found = {
        p.resident_id: p for p in db.scalars(select(CommunityProfile).where(CommunityProfile.resident_id.in_(people)))
    }
    for rid, r in people.items():
        if rid not in found:
            found[rid] = profile_of(db, r)
    return found


def where_of(resident: Resident, profile: CommunityProfile) -> str:
    """名字后面那半句：「1栋 2 单元」或「邻居」。"""
    if profile.name_show == "anon":
        return "邻居"
    return f"{resident.house.building.name} {resident.house.unit} 单元"


def update_profile(db: Session, me: Resident, nickname: str | None, name_show: str | None) -> CommunityProfile:
    profile = profile_of(db, me)
    if nickname is not None:
        nickname = nickname.strip()
        if not nickname:
            raise HTTPException(400, "昵称不能是空的")
        check_text(nickname)
        profile.nickname = nickname
    if name_show is not None:
        if name_show not in NAME_SHOW:
            raise HTTPException(400, "没有这种显示方式")
        profile.name_show = name_show
    db.commit()
    return profile


# ---- 发帖 ----


def check_text(*texts: str) -> None:
    """违禁词：命中就不让发，告诉居民是哪几个词。"""
    words = list(dict.fromkeys(f["word"] for text in texts for f in banned_words(text)))
    if words:
        raise HTTPException(400, f"有不能发的词：{'、'.join(words)}，改一下再发")


URGENT_TIP = {
    "repair": "这是急事，别在这里等邻居看到：马上报修，物业会派师傅",
    "sos": "这是急事，别在这里等邻居看到：马上一键呼救，值班员和家属都会收到",
}


def urgent_of(*texts: str) -> str | None:
    """求助里有急事的词：repair 去报修 / sos 去一键呼救；呼救优先。"""
    text = "".join(texts)
    for where in ("sos", "repair"):
        if any(word in text for word in URGENT[where]):
            return where
    return None


def mentioned_store(db: Session, store_id: int | None) -> MerchantStore | None:
    """居民发帖时选的「提到的店」：周边好店里的入驻门店（商户审核通过的）。"""
    if store_id is None:
        return None
    store = db.get(MerchantStore, store_id)
    if store is None or store.merchant.status != "approved":
        raise HTTPException(404, "没有这家店")
    return store


def create_post(
    db: Session,
    me: Resident,
    *,
    kind: str,
    title: str,
    body: str,
    topic: str = "",
    help_kind: str = "",
    file_ids: list[int],
    store_id: int | None = None,
) -> CommunityPost:
    store = mentioned_store(db, store_id)
    profile_of(db, me)
    return new_post(
        db,
        kind=kind,
        title=title,
        body=body,
        topic=topic,
        help_kind=help_kind,
        file_ids=file_ids,
        uploader=uploader_of(me),
        resident_id=me.id,
        store_id=store.id if store else None,
    )


def new_post(
    db: Session,
    *,
    kind: str,
    title: str,
    body: str,
    topic: str,
    help_kind: str,
    file_ids: list[int],
    uploader: str,
    resident_id: int | None = None,
    merchant_user_id: int | None = None,
    store_id: int | None = None,
) -> CommunityPost:
    """发帖（居民和商家共用）：查标题、话题、照片张数、急事、违禁词，存帖子和照片。作者是居民或商家其中一个。"""
    title, body = title.strip(), body.strip()
    if not title:
        raise HTTPException(400, "标题不能是空的")
    if kind == "note":
        if topic not in TOPICS:
            raise HTTPException(400, "请选一个话题")
        if not file_ids:
            raise HTTPException(400, "帖子至少配一张照片")
        limit = IMAGES_MAX
    elif kind == "help":
        if help_kind not in HELP_KINDS:
            raise HTTPException(400, "请选一个需求分类")
        urgent = urgent_of(title, body)
        if urgent:
            raise HTTPException(409, URGENT_TIP[urgent])
        limit = HELP_IMAGES_MAX
    else:
        raise HTTPException(400, "没有这种帖子")
    if len(file_ids) > limit:
        raise HTTPException(400, f"最多配 {limit} 张照片")
    check_text(title, body)
    post = CommunityPost(
        kind=kind,
        resident_id=resident_id,
        merchant_user_id=merchant_user_id,
        store_id=store_id,
        title=title,
        body=body,
        topic=topic if kind == "note" else "",
        help_kind=help_kind if kind == "help" else "",
        status="open",
        image_check="pending" if file_ids else "",
    )
    db.add(post)
    db.flush()
    for sort, file_id in enumerate(file_ids):
        photo = photos.from_upload(db, SERVICE, file_id, uploader)
        db.add(
            CommunityImage(
                post_id=post.id,
                file_id=photo.large.id,
                thumb_id=photo.thumb.id,
                width=photo.width,
                height=photo.height,
                sort=sort,
            )
        )
    db.commit()
    db.refresh(post)
    return post


def visible(post: CommunityPost | None, me: Resident) -> bool:
    """被隐藏的帖子只有作者自己还看得到（带着「已隐藏」）。"""
    return post is not None and (not post.hidden or post.resident_id == me.id)


def get_post(db: Session, me: Resident, post_id: int) -> CommunityPost:
    post = db.get(CommunityPost, post_id)
    if not visible(post, me):
        raise HTTPException(404, "这条帖子不在了")
    return post


def delete_post(db: Session, me: Resident, post: CommunityPost) -> None:
    if post.resident_id != me.id:
        raise HTTPException(403, "只能删自己发的")
    remove(db, post)
    db.commit()


def remove(db: Session, post: CommunityPost) -> None:
    """删帖子连同评论、点赞收藏、举报、需求私信（不提交）。"""
    offers = select(CommunityHelpOffer.id).where(CommunityHelpOffer.post_id == post.id)
    for model, cond in (
        (CommunityMessage, CommunityMessage.offer_id.in_(offers)),
        (CommunityHelpOffer, CommunityHelpOffer.post_id == post.id),
        (CommunityComment, CommunityComment.post_id == post.id),
        (CommunityReaction, CommunityReaction.post_id == post.id),
    ):
        for row in db.scalars(select(model).where(cond)).all():
            db.delete(row)
    for log in db.scalars(select(CommunityPointLog).where(CommunityPointLog.post_id == post.id)):
        log.post_id = None  # 积分已经给了，流水留着
    db.delete(post)


# ---- 列表 ----


def feed(
    db: Session,
    me: Resident,
    *,
    kind: str,
    topic: str = "",
    help_kind: str = "",
    status: str = "",
    mine: bool = False,
    store_id: int | None = None,
    before: int | None = None,
    limit: int = 20,
) -> list[CommunityPost]:
    """最新的在前（按编号翻页：before = 上一页最后一条的编号）。置顶的在第一页最前面。store_id：只看跟这家门店有关的。"""
    q = select(CommunityPost).where(CommunityPost.kind == kind)
    q = q.where(CommunityPost.resident_id == me.id) if mine else q.where(CommunityPost.hidden == "")
    if topic:
        q = q.where(CommunityPost.topic == topic)
    if store_id is not None:
        q = q.where(CommunityPost.store_id == store_id)
    if help_kind:
        q = q.where(CommunityPost.help_kind == help_kind)
    if status:
        if status not in HELP_STATUS:
            raise HTTPException(400, "没有这个状态")
        q = q.where(CommunityPost.status == status)
    if before:
        q = q.where(CommunityPost.id < before, CommunityPost.pinned.is_(False))
        order = (CommunityPost.id.desc(),)
    else:
        order = (CommunityPost.pinned.desc(), CommunityPost.id.desc())
    return list(db.scalars(q.order_by(*order).limit(limit)))


def favorites(db: Session, me: Resident) -> list[CommunityPost]:
    q = (
        select(CommunityPost)
        .join(CommunityReaction, CommunityReaction.post_id == CommunityPost.id)
        .where(CommunityReaction.resident_id == me.id, CommunityReaction.kind == "fav", CommunityPost.hidden == "")
        .order_by(CommunityReaction.id.desc())
        .limit(60)
    )
    return list(db.scalars(q))


def reactions_of(db: Session, me: Resident, post_ids: list[int]) -> dict[int, set[str]]:
    out: dict[int, set[str]] = {i: set() for i in post_ids}
    if post_ids:
        rows = db.scalars(
            select(CommunityReaction).where(
                CommunityReaction.resident_id == me.id, CommunityReaction.post_id.in_(post_ids)
            )
        )
        for r in rows:
            out[r.post_id].add(r.kind)
    return out


# ---- 点赞、收藏、评论、举报 ----


def react(db: Session, me: Resident, post: CommunityPost, kind: str, on: bool) -> CommunityPost:
    """点赞 like / 收藏 fav；on=False 取消。重复点不重复算。"""
    if kind not in ("like", "fav"):
        raise HTTPException(400, "只能点赞或收藏")
    row = db.scalars(
        select(CommunityReaction).where(
            CommunityReaction.post_id == post.id,
            CommunityReaction.resident_id == me.id,
            CommunityReaction.kind == kind,
        )
    ).first()
    field = "like_count" if kind == "like" else "fav_count"
    if on and row is None:
        db.add(CommunityReaction(post_id=post.id, resident_id=me.id, kind=kind))
        try:
            db.flush()
        except IntegrityError:  # 同一个人两次请求同时到：另一条已经算上了
            db.rollback()
            return db.get(CommunityPost, post.id)
        setattr(post, field, getattr(post, field) + 1)
    elif not on and row is not None:
        db.delete(row)
        setattr(post, field, max(getattr(post, field) - 1, 0))
    db.commit()
    return post


def comments(db: Session, post: CommunityPost) -> list[CommunityComment]:
    return list(
        db.scalars(select(CommunityComment).where(CommunityComment.post_id == post.id).order_by(CommunityComment.id))
    )


def add_comment(db: Session, me: Resident, post: CommunityPost, body: str, reply_to: int | None) -> CommunityComment:
    profile_of(db, me)
    return new_comment(db, post, body, reply_to, resident_id=me.id)


def new_comment(
    db: Session,
    post: CommunityPost,
    body: str,
    reply_to: int | None,
    *,
    resident_id: int | None = None,
    merchant_user_id: int | None = None,
) -> CommunityComment:
    """评论（居民和商家共用）：查违禁词、回复的那条在不在，评论数加一。"""
    body = body.strip()
    if not body:
        raise HTTPException(400, "评论不能是空的")
    check_text(body)
    if reply_to is not None:
        parent = db.get(CommunityComment, reply_to)
        if parent is None or parent.post_id != post.id:
            raise HTTPException(404, "回复的那条评论不在了")
    comment = CommunityComment(
        post_id=post.id, resident_id=resident_id, merchant_user_id=merchant_user_id, reply_to=reply_to, body=body
    )
    db.add(comment)
    post.comment_count += 1
    db.commit()
    db.refresh(comment)
    return comment


def delete_comment(db: Session, me: Resident, comment_id: int) -> None:
    comment = db.get(CommunityComment, comment_id)
    if comment is None:
        raise HTTPException(404, "这条评论不在了")
    post = db.get(CommunityPost, comment.post_id)
    if me.id not in (comment.resident_id, post.resident_id):
        raise HTTPException(403, "只能删自己的评论，或自己帖子下的评论")
    drop_comment(db, comment, post)


def drop_comment(db: Session, comment: CommunityComment, post: CommunityPost) -> None:
    """删一条评论：回复它的评论留着（不再挂在它下面），评论数减一。"""
    for child in db.scalars(select(CommunityComment).where(CommunityComment.reply_to == comment.id)):
        child.reply_to = None
    db.delete(comment)
    post.comment_count = max(post.comment_count - 1, 0)
    db.commit()


def report(db: Session, me: Resident, post: CommunityPost, reason: str) -> bool:
    """举报一次（同一人对同一帖只算一次）。满 REPORT_HIDE_AT 位居民就隐藏。返回帖子是否被隐藏了。"""
    if reason not in REPORT_REASONS:
        raise HTTPException(400, "请选一个举报理由")
    if post.resident_id == me.id:
        raise HTTPException(400, "不能举报自己的帖子")
    exists = db.scalars(
        select(CommunityTargetReport).where(
            CommunityTargetReport.target_type == "post",
            CommunityTargetReport.target_id == post.id,
            CommunityTargetReport.resident_id == me.id,
        )
    ).first()
    if exists is None:
        db.add(CommunityTargetReport(target_type="post", target_id=post.id, resident_id=me.id, reason=reason))
        post.report_count += 1
        if post.report_count >= REPORT_HIDE_AT and not post.hidden:
            post.hidden = "report"
        db.commit()
    return bool(post.hidden)


# ---- 求助：我来帮、私信、选人、解决、感谢 ----


def offer(db: Session, me: Resident, post: CommunityPost) -> CommunityHelpOffer:
    """邻居点「我来帮」：开一条私信线（已经开过就用原来那条）。"""
    if post.kind != "help":
        raise HTTPException(400, "这不是需求")
    if post.resident_id == me.id:
        raise HTTPException(400, "这是你自己发的需求")
    if post.status in ("solved", "closed"):
        raise HTTPException(409, f"这条需求{HELP_STATUS[post.status]}")
    line = db.scalars(
        select(CommunityHelpOffer).where(CommunityHelpOffer.post_id == post.id, CommunityHelpOffer.resident_id == me.id)
    ).first()
    if line is None:
        profile_of(db, me)
        line = CommunityHelpOffer(post_id=post.id, resident_id=me.id)
        db.add(line)
        db.commit()
        db.refresh(line)
    return line


def offers_of(db: Session, post: CommunityPost) -> list[CommunityHelpOffer]:
    return list(
        db.scalars(
            select(CommunityHelpOffer).where(CommunityHelpOffer.post_id == post.id).order_by(CommunityHelpOffer.id)
        )
    )


def get_offer(db: Session, me: Resident, offer_id: int) -> tuple[CommunityHelpOffer, CommunityPost]:
    """私信线：只有求助人和这位来帮的邻居看得到。"""
    line = db.get(CommunityHelpOffer, offer_id)
    post = db.get(CommunityPost, line.post_id) if line else None
    if line is None or post is None or me.id not in (line.resident_id, post.resident_id):
        raise HTTPException(404, "没有这条私信")
    return line, post


def messages(db: Session, me: Resident, line: CommunityHelpOffer) -> list[CommunityMessage]:
    """看私信，顺手把对方发来的记成已读。"""
    rows = list(
        db.scalars(select(CommunityMessage).where(CommunityMessage.offer_id == line.id).order_by(CommunityMessage.id))
    )
    now = utcnow()
    changed = False
    for m in rows:
        if m.resident_id != me.id and m.read_at is None:
            m.read_at, changed = now, True
    if changed:
        db.commit()
    return rows


def send(db: Session, me: Resident, line: CommunityHelpOffer, post: CommunityPost, body: str) -> CommunityMessage:
    body = body.strip()
    if not body:
        raise HTTPException(400, "说点什么再发")
    if post.status == "closed":
        raise HTTPException(409, "这条需求已关闭")
    check_text(body)
    message = CommunityMessage(offer_id=line.id, resident_id=me.id, body=body)
    db.add(message)
    db.commit()
    db.refresh(message)
    return message


def unread(db: Session, me: Resident) -> int:
    """别人发给我、我还没看的私信条数（我求助的、我去帮的都算）。"""
    mine = select(CommunityPost.id).where(CommunityPost.resident_id == me.id)
    lines = select(CommunityHelpOffer.id).where(
        (CommunityHelpOffer.resident_id == me.id) | CommunityHelpOffer.post_id.in_(mine)
    )
    rows = db.scalars(
        select(CommunityMessage.id).where(
            CommunityMessage.offer_id.in_(lines),
            CommunityMessage.resident_id != me.id,
            CommunityMessage.read_at.is_(None),
        )
    )
    return len(rows.all())


def my_offers(db: Session, me: Resident) -> list[tuple[CommunityHelpOffer, CommunityPost]]:
    rows = db.execute(
        select(CommunityHelpOffer, CommunityPost)
        .join(CommunityPost, CommunityPost.id == CommunityHelpOffer.post_id)
        .where(CommunityHelpOffer.resident_id == me.id)
        .order_by(CommunityHelpOffer.id.desc())
        .limit(50)
    )
    return [(o, p) for o, p in rows]


def move(db: Session, me: Resident, post: CommunityPost, to: str, helper_offer: int | None, thank: bool) -> None:
    """求助人改状态（HELP_FLOW）。选人要给私信线编号；解决时 thank=True 给帮忙的邻居 THANKS_POINTS 积分。"""
    if post.kind != "help" or post.resident_id != me.id:
        raise HTTPException(403, "只有发需求的人能改")
    if (post.status, to) not in HELP_FLOW:
        raise HTTPException(409, f"现在「{HELP_STATUS[post.status]}」，不能改成「{HELP_STATUS.get(to, to)}」")
    if to == "taken":
        line = db.get(CommunityHelpOffer, helper_offer) if helper_offer else None
        if line is None or line.post_id != post.id:
            raise HTTPException(400, "请从来帮忙的邻居里选一位")
        post.helper_id = line.resident_id
    elif to == "open":
        post.helper_id = None
    elif to == "solved":
        post.solved_at = utcnow()
        if thank:
            if post.helper_id is None:
                raise HTTPException(400, "还没选帮忙的邻居，感谢谁呢")
            helper = db.get(Resident, post.helper_id)
            profile_of(db, helper).points += THANKS_POINTS
            db.add(
                CommunityPointLog(
                    resident_id=helper.id, points=THANKS_POINTS, reason=f"帮邻居：{post.title}"[:60], post_id=post.id
                )
            )
            post.thanked = True
    post.status = to
    db.commit()


# ---- 后台：邻里审核 ----


def hidden_posts(db: Session) -> list[CommunityPost]:
    return list(db.scalars(select(CommunityPost).where(CommunityPost.hidden != "").order_by(CommunityPost.id.desc())))


def reports_of(db: Session, post_ids: list[int]) -> dict[int, list[CommunityTargetReport]]:
    out: dict[int, list[CommunityTargetReport]] = {i: [] for i in post_ids}
    if post_ids:
        for r in db.scalars(
            select(CommunityTargetReport).where(
                CommunityTargetReport.target_type == "post", CommunityTargetReport.target_id.in_(post_ids)
            )
        ):
            out[r.target_id].append(r)
    return out


def staff_act(db: Session, post: CommunityPost, act: str) -> None:
    """restore 恢复（清掉举报）/ hide 隐藏 / remove 删除。"""
    if act == "restore":
        post.hidden = ""
        post.report_count = 0
        for r in db.scalars(
            select(CommunityTargetReport).where(
                CommunityTargetReport.target_type == "post", CommunityTargetReport.target_id == post.id
            )
        ).all():
            db.delete(r)
        if post.image_check == "bad":
            post.image_check = "ok"  # 人看过了，以人为准
    elif act == "hide":
        post.hidden = "staff"
    elif act == "remove":
        remove(db, post)
    else:
        raise HTTPException(400, "没有这个操作")
    db.commit()


# ---- 照片复核（后台线程） ----


def judge(http: httpx.Client, db: Session, data: bytes) -> str:
    """识图模型看一张图：能发返回空串，不能发返回原因。"""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "photo.webp"
        path.write_bytes(data)
        answer = vision.describe(http, db, path, IMAGE_PROMPT, caller="community").text.strip()
    if answer.startswith("不能发"):
        return answer.split("：", 1)[-1].strip() or "照片不合适"
    return ""


def check_images(db: Session, post: CommunityPost) -> None:
    """复核一条帖子的全部照片（看缩略图，省钱也够判断）。有一张不能发，帖子隐藏。"""
    with ai.new_http() as http:
        for image in post.images:
            thumb = db.get(StoredFile, image.thumb_id)
            reason = judge(http, db, storage.read(BUCKETS[SERVICE], thumb.key))
            if reason:
                post.image_check, post.hidden = "bad", "image"
                db.commit()
                return
    post.image_check = "ok"
    db.commit()


def check_all() -> int:
    """把等复核的帖子都看一遍，返回看了几条。模型出错的留着下次再看。"""
    count, tried = 0, set()
    with SessionLocal() as db:
        while True:  # 看的时候又有人发帖，接着看，直到没有新的
            q = select(CommunityPost.id).where(CommunityPost.image_check == "pending", CommunityPost.id.not_in(tried))
            post_id = db.scalars(q.order_by(CommunityPost.id).limit(1)).first()
            if post_id is None:
                return count
            tried.add(post_id)
            try:
                check_images(db, db.get(CommunityPost, post_id))
            except (ai.AiError, httpx.HTTPError, RuntimeError):
                db.rollback()  # 模型暂时不可用：帖子先照常显示，下次有人发帖时再复核
                continue
            count += 1


_lock = threading.Lock()
_worker: threading.Thread | None = None


def _run() -> None:
    global _worker
    try:
        check_all()
    finally:
        with _lock:
            _worker = None


def kick_image_check() -> None:
    """有新照片：起后台线程复核。线程已在跑就不再起，它会把等复核的都看完。"""
    global _worker
    with _lock:
        if _worker is None:
            _worker = threading.Thread(target=_run, name="community-images", daemon=True)
            _worker.start()
