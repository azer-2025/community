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


class CommunityEvent(Base):
    """社区活动（D-249）：主办方三类，名额用 joined/capacity，报名走 CommunityEventSignup。"""

    __tablename__ = "community_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    organizer_type: Mapped[str] = mapped_column(String(16))  # property / committee / merchant
    organizer_id: Mapped[int] = mapped_column(Integer)  # 物业=小区 id、居委会=0、商户=merchant.id
    title: Mapped[str] = mapped_column(String(40))
    body: Mapped[str] = mapped_column(Text, default="")
    place: Mapped[str] = mapped_column(String(60), default="")
    starts_at: Mapped[datetime] = mapped_column(DateTime)
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    signup_deadline: Mapped[datetime | None] = mapped_column(DateTime)
    capacity: Mapped[int] = mapped_column(Integer, default=0)  # 0 = 不限
    joined: Mapped[int] = mapped_column(Integer, default=0)  # 已报名人数（含候补？不含）
    status: Mapped[str] = mapped_column(String(12), default="published", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class CommunityEventSignup(Base):
    """报名/候补：一人在同一活动只有一条（取消后置 cancelled，可再报）。"""

    __tablename__ = "community_event_signup"
    __table_args__ = (UniqueConstraint("event_id", "resident_id", name="uq_event_signup"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    event_id: Mapped[int] = mapped_column(ForeignKey("community_event.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="signed")  # signed/waitlist/cancelled/checked_in
    companions: Mapped[int] = mapped_column(Integer, default=0)
    phone: Mapped[str] = mapped_column(String(20), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class CommunityItem(Base):
    """闲置物品短借（D-249 第二档）：一期不收押金，价格只是参考。"""

    __tablename__ = "community_item"
    reviewed_by: Mapped[int | None] = mapped_column()
    review_note: Mapped[str | None] = mapped_column(String(200))
    review_version: Mapped[int | None] = mapped_column(Integer)
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    title: Mapped[str] = mapped_column(String(40))
    category: Mapped[str] = mapped_column(String(10), default="other")
    description: Mapped[str] = mapped_column(Text, default="")
    price_fen: Mapped[int] = mapped_column(Integer, default=0)  # 0 = 免费借
    photos: Mapped[list] = mapped_column(JSON, default=list)
    # 发布地址（D-279）：由系统按认证住址填写，用户不能改
    place: Mapped[str] = mapped_column(String(120), default="")
    delivery: Mapped[str] = mapped_column(String(10), default="自提")
    # 好物 / 房屋（D-282）
    kind: Mapped[str] = mapped_column(String(10), default="goods")
    unit: Mapped[str] = mapped_column(String(6), default="次")
    view_count: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(10), default="available", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CommunityRentOrder(Base):
    """借还单：requested → agreed → borrowed → returned。"""

    __tablename__ = "community_rent_order"
    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("community_item.id"), index=True)
    borrower_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="requested")
    # 下单时的金额与标题快照（D-317）
    price_fen: Mapped[int] = mapped_column(Integer, default=0)
    title: Mapped[str] = mapped_column(String(60), default="")
    note: Mapped[str] = mapped_column(String(200), default="")
    # 平台代收的线上支付（无自动打款）：状态见 rules/community.py 的 ORDER_PAY_STATUS
    pay_status: Mapped[str] = mapped_column(String(10), default="none", server_default="none", index=True)
    pay_no: Mapped[str] = mapped_column(String(32), default="", server_default="")
    paid_fen: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    refunded_fen: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    paid_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class CommunityTalent(Base):
    """邻居达人：技能、价格、可上门；档期在 CommunityTalentSlot。"""

    __tablename__ = "community_talent"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    skills: Mapped[list] = mapped_column(JSON, default=list)
    intro: Mapped[str] = mapped_column(Text, default="")
    price_fen: Mapped[int] = mapped_column(Integer, default=0)
    price_unit: Mapped[str] = mapped_column(String(8), default="次")
    service_area: Mapped[str] = mapped_column(String(40), default="")
    accepts_home: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(10), default="pending", index=True)
    service_count: Mapped[int] = mapped_column(Integer, default=0)
    rating_sum: Mapped[int] = mapped_column(Integer, default=0)
    rating_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CommunityTalentSlot(Base):
    """档期：free → held（预约后待确认）→ booked；held 超时自动放回 free。"""

    __tablename__ = "community_talent_slot"
    __table_args__ = (UniqueConstraint("talent_id", "start_at", name="uq_talent_slot_start"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    talent_id: Mapped[int] = mapped_column(ForeignKey("community_talent.id"), index=True)
    start_at: Mapped[datetime] = mapped_column(DateTime)
    end_at: Mapped[datetime] = mapped_column(DateTime)
    state: Mapped[str] = mapped_column(String(8), default="free", index=True)
    held_at: Mapped[datetime | None] = mapped_column(DateTime)


class CommunityTalentOrder(Base):
    """达人预约：requested → accepted → done / declined / cancelled。"""

    __tablename__ = "community_talent_order"
    id: Mapped[int] = mapped_column(primary_key=True)
    talent_id: Mapped[int] = mapped_column(ForeignKey("community_talent.id"), index=True)
    slot_id: Mapped[int] = mapped_column(ForeignKey("community_talent_slot.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="requested")
    # 下单时的单价与服务名快照（D-317）
    price_fen: Mapped[int] = mapped_column(Integer, default=0)
    service: Mapped[str] = mapped_column(String(40), default="")
    note: Mapped[str] = mapped_column(String(200), default="")
    # 平台代收的线上支付（无自动打款）：状态见 rules/community.py 的 ORDER_PAY_STATUS
    pay_status: Mapped[str] = mapped_column(String(10), default="none", server_default="none", index=True)
    pay_no: Mapped[str] = mapped_column(String(32), default="", server_default="")
    paid_fen: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    refunded_fen: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    paid_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class CommunityItemMessage(Base):
    """闲置转让的站内私信（D-251）：买家与卖家在「某件东西」下直接聊，手机号互不可见。"""

    __tablename__ = "community_item_message"
    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("community_item.id"), index=True)
    from_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    to_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    body: Mapped[str] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    read_at: Mapped[datetime | None] = mapped_column(DateTime)


class CommunityReview(Base):
    """评价（D-256）：买到的闲置、做完的达人服务、参加过的活动，一单只能评一次。"""

    __tablename__ = "community_review"
    __table_args__ = (UniqueConstraint("target_type", "target_id", "from_id", name="uq_review_once"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    target_type: Mapped[str] = mapped_column(String(10), index=True)
    target_id: Mapped[int] = mapped_column(Integer, index=True)
    from_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    to_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"), index=True)
    rating: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CommunityTargetReport(Base):
    """闲置/达人的举报（D-258）；帖子举报仍在 CommunityReport 里。"""

    __tablename__ = "community_target_report"
    __table_args__ = (UniqueConstraint("target_type", "target_id", "resident_id", name="uq_target_report_once"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    target_type: Mapped[str] = mapped_column(String(10), index=True)
    target_id: Mapped[int] = mapped_column(Integer, index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    reason: Mapped[str] = mapped_column(String(10))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CommunityTalentMessage(Base):
    """达人订单里的聊天（D-289）：预约双方一对一。"""

    __tablename__ = "community_talent_message"

    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("community_talent_order.id"), index=True)
    from_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    to_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    body: Mapped[str] = mapped_column(String(300), default="")
    read_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CommunityFavorite(Base):
    """闲置收藏（D-297）：一个人对一件闲置最多一条。"""

    __tablename__ = "community_favorite"
    __table_args__ = (UniqueConstraint("resident_id", "item_id", name="uq_community_favorite"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("community_item.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
