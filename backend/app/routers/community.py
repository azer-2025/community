"""邻里社区接口（D-118，docs/rules/community.md）：帖子（照小红书）、求助（我来帮、私信、选人、感谢），后台邻里审核。

发帖三步（和相册一样直传）：`POST /api/community/uploads` 申请直传 → 浏览器直传 → `POST /api/community/posts` 带上
file_ids 发出（中台压大图和缩略图，后台线程用识图模型复核照片）。
入驻门店也能发帖、回评论（D-220，接口在 routers/shop.py 的 /api/merchant/shop/community），居民这边看到作者是门店、标「商家」；
居民发帖可以带 store_id 选「提到的店」，列表可以按 store_id 只看跟某家门店有关的。
"""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident, require
from ..models.community import CommunityPost
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules.community import (
    BODY_MAX,
    COMMENT_MAX,
    HELP_IMAGES_MAX,
    HELP_KINDS,
    HELP_STATUS,
    IMAGES_MAX,
    MESSAGE_MAX,
    NICKNAME_MAX,
    PHOTO_MAX_MB,
    REPORT_REASONS,
    TITLE_MAX,
    TOPICS,
)
from ..serial import community as out
from ..services import community, photos
from ..services.storage import start_upload
from ..timeutil import iso

router = APIRouter(prefix="/api/community", tags=["邻里社区"])
moderators = require("cs")  # 平台管理员、物业客服（require 总是放行 admin）


def _me(db: Session, me: Resident) -> dict:
    profile = community.profile_of(db, me)
    unread = community.unread(db, me)
    db.commit()
    return out.me_out(me, profile, unread)


@router.get("/meta")
def meta(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """话题、求助分类与状态、举报理由、各项上限，以及我在社区里的样子（昵称、积分、未读私信）。"""
    return {
        "topics": TOPICS,
        "help_kinds": HELP_KINDS,
        "help_status": HELP_STATUS,
        "report_reasons": REPORT_REASONS,
        "limits": {
            "title": TITLE_MAX,
            "body": BODY_MAX,
            "images": IMAGES_MAX,
            "help_images": HELP_IMAGES_MAX,
            "comment": COMMENT_MAX,
            "message": MESSAGE_MAX,
            "nickname": NICKNAME_MAX,
            "photo_mb": PHOTO_MAX_MB,
        },
        "me": _me(db, me),
    }


class ProfileIn(BaseModel):
    nickname: str | None = Field(default=None, max_length=NICKNAME_MAX)
    name_show: str | None = None


@router.put("/me")
def update_me(body: ProfileIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    community.update_profile(db, me, body.nickname, body.name_show)
    return _me(db, me)


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张照片（格式、大小在这一步查）。"""
    return start_upload(db, community.SERVICE, body.filename, body.content_type, body.size, community.uploader_of(me))


@router.get("/posts")
def list_posts(
    kind: Literal["note", "help"] = "note",
    topic: str = "",
    help_kind: str = "",
    status: str = "",
    mine: bool = False,
    store_id: int | None = Query(default=None, description="只看跟这家入驻门店有关的（门店发的、提到它的）"),
    before: int | None = Query(default=None, description="上一页最后一条的编号"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    posts = community.feed(
        db,
        me,
        kind=kind,
        topic=topic,
        help_kind=help_kind,
        status=status,
        mine=mine,
        store_id=store_id,
        before=before,
    )
    items = out.cards(db, me, posts)
    db.commit()  # 第一次出现的作者建了社区资料
    return {"items": items, "next": posts[-1].id if len(posts) == 20 else None}


@router.get("/favorites")
def list_favorites(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    items = out.cards(db, me, community.favorites(db, me))
    db.commit()
    return {"items": items}


class PostIn(BaseModel):
    kind: Literal["note", "help"]
    title: str = Field(max_length=TITLE_MAX)
    body: str = Field(default="", max_length=BODY_MAX)
    topic: str = ""
    help_kind: str = ""
    file_ids: list[int] = Field(default_factory=list, max_length=IMAGES_MAX)
    store_id: int | None = Field(default=None, description="提到的店：周边好店里的入驻门店")


class CheckIn(BaseModel):
    title: str = Field(default="", max_length=TITLE_MAX)
    body: str = Field(default="", max_length=BODY_MAX)


@router.post("/help/check")
def check_help(body: CheckIn, me: Resident = Depends(current_resident)):
    """发求助前先看是不是急事：urgent 为 repair（去报修）/ sos（去一键呼救）/ null。"""
    urgent = community.urgent_of(body.title, body.body)
    return {"urgent": urgent, "message": community.URGENT_TIP[urgent] if urgent else ""}


@router.post("/posts")
def create_post(body: PostIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """发帖子或求助。违禁词 400；求助里有急事的词 409（发之前先用 /help/check 问，好给居民报修、呼救的按钮）。"""
    post = community.create_post(
        db,
        me,
        kind=body.kind,
        title=body.title,
        body=body.body,
        topic=body.topic,
        help_kind=body.help_kind,
        file_ids=body.file_ids,
        store_id=body.store_id,
    )
    if post.image_check == "pending":
        community.kick_image_check()
    return out.detail(db, me, post)


@router.get("/posts/{post_id}")
def get_post(post_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    data = out.detail(db, me, community.get_post(db, me, post_id))
    db.commit()
    return data


@router.delete("/posts/{post_id}", status_code=204)
def delete_post(post_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    community.delete_post(db, me, community.get_post(db, me, post_id))


class ReactIn(BaseModel):
    on: bool


@router.put("/posts/{post_id}/{kind}")
def react(
    post_id: int,
    kind: Literal["like", "fav"],
    body: ReactIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """点赞 / 收藏（on=false 取消）。返回最新的数和我点没点。"""
    post = community.react(db, me, community.get_post(db, me, post_id), kind, body.on)
    reacted = community.reactions_of(db, me, [post.id])[post.id]
    return {"likes": post.like_count, "favs": post.fav_count, "liked": "like" in reacted, "faved": "fav" in reacted}


@router.get("/posts/{post_id}/comments")
def list_comments(post_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    post = community.get_post(db, me, post_id)
    data = out.comments_out(db, me, post, community.comments(db, post))
    db.commit()
    return data


class CommentIn(BaseModel):
    body: str = Field(max_length=COMMENT_MAX)
    reply_to: int | None = None


@router.post("/posts/{post_id}/comments")
def add_comment(post_id: int, body: CommentIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    post = community.get_post(db, me, post_id)
    community.add_comment(db, me, post, body.body, body.reply_to)
    return out.comments_out(db, me, post, community.comments(db, post))


@router.delete("/comments/{comment_id}", status_code=204)
def delete_comment(comment_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    community.delete_comment(db, me, comment_id)


class ReportIn(BaseModel):
    reason: str


@router.post("/posts/{post_id}/report")
def report(post_id: int, body: ReportIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """举报：满 3 位居民自动隐藏。"""
    hidden = community.report(db, me, community.get_post(db, me, post_id), body.reason)
    return {"ok": True, "hidden": hidden}


# ---- 求助 ----


def _thread(db: Session, me: Resident, offer_id: int) -> dict:
    line, post = community.get_offer(db, me, offer_id)
    return out.thread_out(db, me, line, post, community.messages(db, me, line))


@router.post("/posts/{post_id}/offer")
def offer(post_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """「我来帮」：开一条和求助人的私信（开过就返回原来那条）。"""
    line = community.offer(db, me, community.get_post(db, me, post_id))
    return _thread(db, me, line.id)


@router.get("/threads")
def list_threads(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我去帮忙的那些求助（我自己求助的私信在求助详情里看）。"""
    rows = community.my_offers(db, me)
    return [
        {
            "id": line.id,
            "post": {"id": p.id, "title": p.title, "status": p.status, "status_name": HELP_STATUS[p.status]},
            "chosen": p.helper_id == me.id,
        }
        for line, p in rows
    ]


@router.get("/threads/{offer_id}")
def get_thread(offer_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return _thread(db, me, offer_id)


class MessageIn(BaseModel):
    body: str = Field(max_length=MESSAGE_MAX)


@router.post("/threads/{offer_id}/messages")
def send(offer_id: int, body: MessageIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    line, post = community.get_offer(db, me, offer_id)
    community.send(db, me, line, post, body.body)
    return _thread(db, me, offer_id)


class MoveIn(BaseModel):
    to: str
    offer_id: int | None = Field(default=None, description="选人时：选哪条私信线上的邻居")
    thank: bool = Field(default=False, description="解决时：是否感谢帮忙的邻居（对方得积分）")


@router.post("/posts/{post_id}/status")
def move(post_id: int, body: MoveIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    post = community.get_post(db, me, post_id)
    community.move(db, me, post, body.to, body.offer_id, body.thank)
    return out.detail(db, me, post)


# ---- 后台：邻里审核 ----


@router.get("/admin/posts")
def admin_posts(staff: Staff = Depends(moderators), db: Session = Depends(get_db)):
    """被隐藏的帖子（举报满了、照片没过、后台隐藏的），带举报理由。"""
    posts = community.hidden_posts(db)
    reports = community.reports_of(db, [p.id for p in posts])
    people = community.profiles(db, [p.author for p in posts])
    thumbs = photos.link_map(db, community.SERVICE, [i.thumb_id for p in posts for i in p.images])
    db.commit()
    return [
        {
            "id": p.id,
            "kind": p.kind,
            "title": p.title,
            "body": p.body,
            "hidden": p.hidden,
            "author": {
                **out.post_author(p, people),
                "name": p.merchant_user.name if p.merchant_user_id else p.author.name,
            },
            "images": [thumbs[i.thumb_id] for i in p.images],
            "reports": [REPORT_REASONS[r.reason] for r in reports[p.id]],
            "created_at": iso(p.created_at),
        }
        for p in posts
    ]


@router.post("/admin/posts/{post_id}/{act}")
def admin_act(
    post_id: int,
    act: Literal["restore", "hide", "remove"],
    staff: Staff = Depends(moderators),
    db: Session = Depends(get_db),
):
    post = db.get(CommunityPost, post_id)
    if post is None:
        raise HTTPException(404, "这条帖子不在了")
    community.staff_act(db, post, act)
    return {"ok": True}
