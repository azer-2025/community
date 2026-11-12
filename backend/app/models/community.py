"""邻里社区（D-118，docs/rules/community.md）：帖子与求助、图片、评论、点赞收藏、举报、求助私信、社区资料与积分。

- 帖子和求助是同一张表（community_post），kind 区分：note 帖子（照小红书）/ help 求助。求助多分类、状态、选中的帮忙人。
- 点赞数、评论数、收藏数存在帖子上（列表要排序、显示），点赞收藏表保证同一人只算一次。
- 求助私信：邻居点「我来帮」开一条线（community_help_offer），双方的消息挂在这条线上，手机号谁都看不到。
- 商家发帖、回评论（D-220）：入驻门店的店长、店员以门店身份发帖（merchant_user_id 有值，resident_id 为空）、在评论里回复；
  store_id 是帖子跟哪家入驻门店有关：商家帖是发帖的门店，居民帖是发帖时选的「提到的店」。
"""

from datetime import datetime

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident
from .merchant import MerchantStore, MerchantUser

# 帖子、评论的作者：居民和商家（店长、店员）正好有一个
ONE_AUTHOR = "(resident_id IS NULL) <> (merchant_user_id IS NULL)"


class CommunityProfile(Base):
    """居民在社区里的样子：昵称、名字怎么显示。第一次进社区时建。"""

    __tablename__ = "community_profile"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    nickname: Mapped[str] = mapped_column(String(12))
    name_show: Mapped[str] = mapped_column(String(10), default="unit")  # rules.NAME_SHOW
    points: Mapped[int] = mapped_column(Integer, default=0)  # 社区积分（感谢积分）
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CommunityPost(Base):
    __tablename__ = "community_post"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10), index=True)  # note 帖子 / help 求助
    resident_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"), index=True)  # 商家发的为空
    merchant_user_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_user.id"))  # 商家发的：哪位店长、店员
    store_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_store.id"), index=True)  # 跟哪家入驻门店有关
    title: Mapped[str] = mapped_column(String(30))
    body: Mapped[str] = mapped_column(Text, default="")
    topic: Mapped[str] = mapped_column(String(10), default="")  # 帖子话题 rules.TOPICS
    help_kind: Mapped[str] = mapped_column(String(10), default="")  # 求助分类 rules.HELP_KINDS
    status: Mapped[str] = mapped_column(String(10), default="open")  # 求助状态 rules.HELP_STATUS；帖子不用
    helper_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))  # 求助人选中的帮忙邻居
    thanked: Mapped[bool] = mapped_column(Boolean, default=False)
    solved_at: Mapped[datetime | None] = mapped_column(DateTime)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    like_count: Mapped[int] = mapped_column(Integer, default=0)
    fav_count: Mapped[int] = mapped_column(Integer, default=0)
    comment_count: Mapped[int] = mapped_column(Integer, default=0)
    report_count: Mapped[int] = mapped_column(Integer, default=0)
    hidden: Mapped[str] = mapped_column(
        String(10), default=""
    )  # 空=正常；report 举报满 / image 图片没过 / staff 后台隐藏
    image_check: Mapped[str] = mapped_column(String(10), default="")  # 空=没图 / pending / ok / bad
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    author: Mapped[Resident | None] = relationship(foreign_keys=[resident_id])
    merchant_user: Mapped[MerchantUser | None] = relationship()
    store: Mapped[MerchantStore | None] = relationship()
    images: Mapped[list["CommunityImage"]] = relationship(order_by="CommunityImage.sort", cascade="all, delete-orphan")
    __table_args__ = (CheckConstraint(ONE_AUTHOR, name="one_author"),)


class CommunityImage(Base):
    __tablename__ = "community_image"
    id: Mapped[int] = mapped_column(primary_key=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("community_post.id"), index=True)
    file_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))  # 原图（缩到长边 1600 的 WebP）
    thumb_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))  # 列表用的缩略图
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    sort: Mapped[int] = mapped_column(Integer, default=0)


class CommunityComment(Base):
    __tablename__ = "community_comment"
    id: Mapped[int] = mapped_column(primary_key=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("community_post.id"), index=True)
    resident_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))  # 商家回复的为空
    merchant_user_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_user.id"))  # 商家回复的：哪位店长、店员
    reply_to: Mapped[int | None] = mapped_column(ForeignKey("community_comment.id"))  # 回复哪条评论
    body: Mapped[str] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    author: Mapped[Resident | None] = relationship()
    merchant_user: Mapped[MerchantUser | None] = relationship()
    __table_args__ = (CheckConstraint(ONE_AUTHOR, name="one_author"),)


class CommunityReaction(Base):
    """点赞（like）、收藏（fav）：同一人对同一帖各一次。"""

    __tablename__ = "community_reaction"
    id: Mapped[int] = mapped_column(primary_key=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("community_post.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    kind: Mapped[str] = mapped_column(String(4))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    __table_args__ = (UniqueConstraint("post_id", "resident_id", "kind", name="uq_community_reaction"),)


class CommunityReport(Base):
    __tablename__ = "community_report"
    id: Mapped[int] = mapped_column(primary_key=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("community_post.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    reason: Mapped[str] = mapped_column(String(10))  # rules.REPORT_REASONS
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    __table_args__ = (UniqueConstraint("post_id", "resident_id", name="uq_community_report"),)


class CommunityHelpOffer(Base):
    """邻居点了「我来帮」：一条私信线。"""

    __tablename__ = "community_help_offer"
    id: Mapped[int] = mapped_column(primary_key=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("community_post.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))  # 来帮忙的邻居
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    helper: Mapped[Resident] = relationship()
    __table_args__ = (UniqueConstraint("post_id", "resident_id", name="uq_community_help_offer"),)


class CommunityMessage(Base):
    __tablename__ = "community_message"
    id: Mapped[int] = mapped_column(primary_key=True)
    offer_id: Mapped[int] = mapped_column(ForeignKey("community_help_offer.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))  # 谁发的
    body: Mapped[str] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    read_at: Mapped[datetime | None] = mapped_column(DateTime)


class CommunityPointLog(Base):
    """积分流水：谁因为什么得了多少。"""

    __tablename__ = "community_point_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    points: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(60))
    post_id: Mapped[int | None] = mapped_column(ForeignKey("community_post.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    extra: Mapped[dict] = mapped_column(JSON, default=dict)
