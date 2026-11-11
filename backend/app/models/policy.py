"""惠民政策库（B，docs/policy.md）：一条政策和它的结构化条件、材料、办理渠道。

字段和 docs/policy.md 第 2～4 节一一对应，导入用的 Excel 也是这个格式（第 6 节，B2-39）。居民政策、企业政策（政策申报）在同一张表，
用 audience 区分。状态：草稿 / 待核对 / 上架 / 下架（第 5 节）。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow


class Policy(Base):
    __tablename__ = "policy"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(5), unique=True)  # R0001（居民）、E0001（企业）
    name: Mapped[str] = mapped_column(String(40))
    audience: Mapped[str] = mapped_column(String(4), index=True)  # 居民 / 企业
    topic: Mapped[str] = mapped_column(String(10))  # 主题：补贴、医保……；企业：资质认定、稳岗就业……
    summary: Mapped[str] = mapped_column(String(40))  # 一句话
    eligibility: Mapped[str] = mapped_column(Text)  # 对象条件（原文）
    exclusive: Mapped[str] = mapped_column(Text, default="")  # 不能同时享受
    benefit: Mapped[str] = mapped_column(Text)  # 补贴标准
    amount: Mapped[int | None] = mapped_column(Integer)  # 金额（元），写不成一个数的为空
    payout: Mapped[str] = mapped_column(String(4), default="")  # 发放方式：一次性 / 按月 / 按年 / 报销 / 减免 / 其他
    time_limit: Mapped[str] = mapped_column(String(100), default="")  # 办理时限
    effective_from: Mapped[date] = mapped_column(Date)
    effective_to: Mapped[date | None] = mapped_column(Date)  # 失效日期，长期有效为空
    apply_from: Mapped[date | None] = mapped_column(Date)  # 申报开始
    apply_to: Mapped[date | None] = mapped_column(Date)  # 申报截止
    region: Mapped[str] = mapped_column(String(10))  # 全国 / 湖北省 / 武汉市 / 汉阳区
    issuer: Mapped[str] = mapped_column(String(60))  # 发文机关
    doc_no: Mapped[str] = mapped_column(String(60), default="")  # 文号
    source: Mapped[str] = mapped_column(String(3))  # 来源编号 S01……
    url: Mapped[str] = mapped_column(String(500))  # 原文链接
    validity: Mapped[str] = mapped_column(Text)  # 有效性依据
    compiled_by: Mapped[str] = mapped_column(String(20))  # 整理人
    compiled_on: Mapped[date] = mapped_column(Date)  # 整理日期
    review: Mapped[str] = mapped_column(String(200), default="")  # 核对意见和日期（B2-68）
    status: Mapped[str] = mapped_column(String(4), default="草稿", index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)
    conditions: Mapped[list["PolicyCondition"]] = relationship(
        back_populates="policy", cascade="all, delete-orphan", order_by="PolicyCondition.id"
    )
    materials: Mapped[list["PolicyMaterial"]] = relationship(cascade="all, delete-orphan", order_by="PolicyMaterial.id")
    channels: Mapped[list["PolicyChannel"]] = relationship(cascade="all, delete-orphan", order_by="PolicyChannel.id")


class PolicyCondition(Base):
    """结构化条件一行（docs/policy.md 第 3 节）：没组号的每行都要满足；同组号的几行是「或者」，满足一行就行（D-231）。"""

    __tablename__ = "policy_condition"
    id: Mapped[int] = mapped_column(primary_key=True)
    policy_id: Mapped[int] = mapped_column(ForeignKey("policy.id"), index=True)
    group_no: Mapped[str] = mapped_column(String(10), default="")  # 组，空 = 只有一组
    field: Mapped[str] = mapped_column(String(20))  # 年龄、户籍……
    op: Mapped[str] = mapped_column(String(10))  # 比较：≥、≤、=、在其中……
    value: Mapped[str] = mapped_column(String(200))
    note: Mapped[str] = mapped_column(String(200), default="")  # 说明
    policy: Mapped[Policy] = relationship(back_populates="conditions")


class PolicyMaterial(Base):
    """申请材料一项（docs/policy.md 第 4 节）。"""

    __tablename__ = "policy_material"
    id: Mapped[int] = mapped_column(primary_key=True)
    policy_id: Mapped[int] = mapped_column(ForeignKey("policy.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    copies: Mapped[str] = mapped_column(String(40), default="")  # 份数
    note: Mapped[str] = mapped_column(String(200), default="")  # 说明
    needed_when: Mapped[str] = mapped_column(String(60), default="")  # 何时需要，空 = 都要


class PolicyChannel(Base):
    """办理渠道一种（docs/policy.md 第 4 节）。"""

    __tablename__ = "policy_channel"
    id: Mapped[int] = mapped_column(primary_key=True)
    policy_id: Mapped[int] = mapped_column(ForeignKey("policy.id"), index=True)
    mode: Mapped[str] = mapped_column(String(2))  # 线上 / 线下
    name: Mapped[str] = mapped_column(String(120))
    address: Mapped[str] = mapped_column(String(300), default="")  # 地址或链接
    phone: Mapped[str] = mapped_column(String(40), default="")


# ---------- 惠民政策助手（居民端，B3-44～B5-44，D-231） ----------


class PolicyConsent(Base):
    """居民授权的一项画像信息（B3-44）：一个字段一行，撤回时记下撤回时间、清掉值，之后不再比对。

    字段见 docs/rules/policy.md「画像授权字段」。同一居民同一字段只有一行没撤回的；重新授权另起一行，旧行留作记录。
    """

    __tablename__ = "policy_consent"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    field: Mapped[str] = mapped_column(String(20))
    value: Mapped[str] = mapped_column(
        String(200), default=""
    )  # 年龄存出生年月 1946-03；姓名、联系电话、住址不存，填表时取档案
    granted_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)


class PolicyApplication(Base):
    """我的申请（B5-44）：居民自己记的申请进度和材料勾选，可设提醒日期。"""

    __tablename__ = "policy_application"
    __table_args__ = (UniqueConstraint("resident_id", "policy_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    policy_id: Mapped[int] = mapped_column(ForeignKey("policy.id"), index=True)
    status: Mapped[str] = mapped_column(String(6), default="准备材料")
    note: Mapped[str] = mapped_column(String(200), default="")
    ready: Mapped[list[str]] = mapped_column(JSON, default=list)  # 已备好的材料名称
    remind_on: Mapped[date | None] = mapped_column(Date)  # 北京时间哪天提醒
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime)  # 这个提醒日期已经提醒过了
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)
    policy: Mapped[Policy] = relationship()


class PolicyPush(Base):
    """新政策上架推送记录（B4-40）：同一条政策对同一位居民只推一次。"""

    __tablename__ = "policy_push"
    __table_args__ = (UniqueConstraint("policy_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    policy_id: Mapped[int] = mapped_column(ForeignKey("policy.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    result: Mapped[str] = mapped_column(String(6))  # 推送时的匹配结果：符合 / 可能符合
    sent_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class PolicyLinkCheck(Base):
    """原文链接巡检的一次结果（B3-48）：正常 / 链接失效 / 无法自动检查。"""

    __tablename__ = "policy_link_check"
    id: Mapped[int] = mapped_column(primary_key=True)
    policy_id: Mapped[int] = mapped_column(ForeignKey("policy.id"), index=True)
    url: Mapped[str] = mapped_column(String(500))
    checked_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    result: Mapped[str] = mapped_column(String(10))
    http_status: Mapped[int | None] = mapped_column(Integer)
    detail: Mapped[str] = mapped_column(String(200), default="")
