"""商户在邻里社区（D-220，docs/rules/shop.md「社区动态与回复」）：以门店身份发帖、在跟本店有关的帖子下回复。

帖子、评论就是邻里社区的（community_post / community_comment，A 的 D-118），发帖、评论、删除、审核、照片复核都走
services/community.py；这里只管商户这边：能用哪些门店、每天发几条、哪些帖子跟本店有关、哪些评论还没回。
"""

from collections.abc import Iterable

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.community import CommunityComment, CommunityPost
from ..models.merchant import MerchantStore, MerchantUser
from ..rules.shop import STORE_POSTS_PER_DAY
from ..timeutil import cn_day_start, cn_today
from . import community

WHO = {"store": "本店发的", "resident": "居民提到本店的"}


def uploader_of(user: MerchantUser) -> str:
    return f"merchant:{user.merchant_id}"


def stores_of(user: MerchantUser) -> list[MerchantStore]:
    """能用的门店：店长是全部门店，店员只有本门店。"""
    return [s for s in user.merchant.stores if user.store_id in (None, s.id)]


def store_of(user: MerchantUser, store_id: int) -> MerchantStore:
    store = next((s for s in stores_of(user) if s.id == store_id), None)
    if store is None:
        raise HTTPException(404, "没有这家门店")
    return store


def posts_of(
    db: Session, user: MerchantUser, who: str, store_id: int | None = None, before: int | None = None, limit: int = 20
) -> list[CommunityPost]:
    """跟本店有关的帖子，新的在前：store 本店发的（被隐藏的也列，带「已隐藏」）；resident 居民提到本店的（隐藏的不列）。"""
    if who not in WHO:
        raise HTTPException(400, "只能看本店发的或居民提到本店的")
    ids = [store_of(user, store_id).id] if store_id else [s.id for s in stores_of(user)]
    q = select(CommunityPost).where(CommunityPost.store_id.in_(ids))
    if who == "store":
        q = q.where(CommunityPost.merchant_user_id.is_not(None))
    else:
        q = q.where(CommunityPost.resident_id.is_not(None), CommunityPost.hidden == "")
    if before:
        q = q.where(CommunityPost.id < before)
    return list(db.scalars(q.order_by(CommunityPost.id.desc()).limit(limit)))


def get_post(db: Session, user: MerchantUser, post_id: int) -> CommunityPost:
    """跟本店有关的一条帖子；居民的帖子被隐藏了就看不到。"""
    post = db.get(CommunityPost, post_id)
    mine = {s.id for s in stores_of(user)}
    if post is None or post.store_id not in mine or (post.hidden and not post.merchant_user_id):
        raise HTTPException(404, "这条帖子不在了")
    return post


def create(
    db: Session, user: MerchantUser, store_id: int, title: str, body: str, topic: str, file_ids: list[int]
) -> CommunityPost:
    """以门店身份发一条帖子（照片、话题、违禁词和居民发帖同一套）。每家门店每天最多 STORE_POSTS_PER_DAY 条。"""
    store = store_of(user, store_id)
    today = db.scalar(
        select(func.count())
        .select_from(CommunityPost)
        .where(
            CommunityPost.store_id == store.id,
            CommunityPost.merchant_user_id.is_not(None),
            CommunityPost.created_at >= cn_day_start(cn_today()),
        )
    )
    if today >= STORE_POSTS_PER_DAY:
        raise HTTPException(409, f"{store.name}今天已经发了 {STORE_POSTS_PER_DAY} 条，明天再发")
    return community.new_post(
        db,
        kind="note",
        title=title,
        body=body,
        topic=topic,
        help_kind="",
        file_ids=file_ids,
        uploader=uploader_of(user),
        merchant_user_id=user.id,
        store_id=store.id,
    )


def delete_post(db: Session, user: MerchantUser, post: CommunityPost) -> None:
    if not post.merchant_user_id:
        raise HTTPException(403, "居民的帖子删不了，有问题可以举报给物业")
    community.remove(db, post)
    db.commit()


def comment(db: Session, user: MerchantUser, post: CommunityPost, body: str, reply_to: int | None) -> None:
    """以门店身份回复（只能在跟本店有关的帖子下面，get_post 已经查过）。"""
    community.new_comment(db, post, body, reply_to, merchant_user_id=user.id)


def own_comment(db: Session, user: MerchantUser, comment_id: int) -> tuple[CommunityComment, CommunityPost]:
    """本店的一条回复（要删它）：居民的评论删不了。"""
    c = db.get(CommunityComment, comment_id)
    post = get_post(db, user, c.post_id) if c else None
    if c is None or post is None:
        raise HTTPException(404, "这条评论不在了")
    if not c.merchant_user_id:
        raise HTTPException(403, "只能删本店的回复，居民的评论删不了")
    return c, post


def waiting(db: Session, posts: Iterable[CommunityPost]) -> set[int]:
    """待回复的帖子：居民最后一条评论比本店最后一条回复晚。"""
    ids = [p.id for p in posts]
    if not ids:
        return set()
    rows = db.execute(
        select(
            CommunityComment.post_id,
            func.max(CommunityComment.created_at).filter(CommunityComment.resident_id.is_not(None)),
            func.max(CommunityComment.created_at).filter(CommunityComment.merchant_user_id.is_not(None)),
        )
        .where(CommunityComment.post_id.in_(ids))
        .group_by(CommunityComment.post_id)
    ).all()
    return {pid for pid, resident, store in rows if resident and (store is None or resident > store)}


def counts(db: Session, user: MerchantUser) -> dict:
    """社区页标签上的数：居民提到本店的帖子几条、待回复几条（本店发的和提到本店的合起来）。"""
    ids = [s.id for s in stores_of(user)]
    related = list(
        db.scalars(
            select(CommunityPost).where(
                CommunityPost.store_id.in_(ids),
                (CommunityPost.merchant_user_id.is_not(None)) | (CommunityPost.hidden == ""),
            )
        )
    )
    wait = waiting(db, related)
    return {
        "mentions": sum(1 for p in related if p.resident_id),
        "store_posts": sum(1 for p in related if p.merchant_user_id),
        "waiting": {
            k: sum(1 for p in related if p.id in wait and (p.merchant_user_id is None) == (k == "resident"))
            for k in WHO
        },
    }
