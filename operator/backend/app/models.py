"""数据表。时间一律存不带时区的 UTC。"""

from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base
from .timeutil import utcnow


class Community(Base):
    """小区（租户）。ai_enabled 是小区级总开关，应急时一键关掉整个小区的 AI。"""

    __tablename__ = "community"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)
    district: Mapped[str] = mapped_column(String(60), default="")
    households: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)  # 停用 = 不再提供平台服务
    ai_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    contact: Mapped[str] = mapped_column(String(60), default="")
    opened_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class User(Base):
    __tablename__ = "op_user"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(40))
    role: Mapped[str] = mapped_column(String(20))
    password_hash: Mapped[str] = mapped_column(String(200))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)


class Agent(Base):
    """智能体资产台账。当前生效的配置在 current_version 里；投放配置（小区 / 角色 / 入口）不进版本，改了立即生效。"""

    __tablename__ = "agent"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(40))
    scene: Mapped[str] = mapped_column(String(20))
    audience: Mapped[str] = mapped_column(String(20))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="draft")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)  # 应急开关：关掉立即对所有人不可用
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    business: Mapped[str] = mapped_column(String(120), default="")  # 对接的业务
    sla: Mapped[str] = mapped_column(String(120), default="")
    update_cycle: Mapped[str] = mapped_column(String(40), default="")
    communities: Mapped[list] = mapped_column(JSON, default=list)  # 启用的小区 id
    gray_communities: Mapped[list] = mapped_column(JSON, default=list)  # 灰度试用的小区 id
    roles: Mapped[list] = mapped_column(JSON, default=list)  # 可访问角色
    entries: Mapped[list] = mapped_column(JSON, default=list)  # 前端展示入口
    current_version_id: Mapped[int | None] = mapped_column(ForeignKey("agent_version.id", use_alter=True))
    template_id: Mapped[int | None] = mapped_column(ForeignKey("agent_template.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    owner: Mapped[User | None] = relationship()
    current_version: Mapped["AgentVersion | None"] = relationship(foreign_keys=[current_version_id])


class AgentVersion(Base):
    """一次保存就是一个版本；发布 = 把 agent.current_version 指过来；回滚 = 指回旧版本。"""

    __tablename__ = "agent_version"
    __table_args__ = (UniqueConstraint("agent_id", "number"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    agent_id: Mapped[int] = mapped_column(ForeignKey("agent.id", ondelete="CASCADE"))
    number: Mapped[int] = mapped_column(Integer)
    prompt: Mapped[str] = mapped_column(Text, default="")
    welcome: Mapped[str] = mapped_column(Text, default="")
    fallback: Mapped[str] = mapped_column(Text, default="")
    kb_ids: Mapped[list] = mapped_column(JSON, default=list)
    tools: Mapped[list] = mapped_column(JSON, default=list)
    capabilities: Mapped[dict] = mapped_column(JSON, default=dict)  # 能力开关：多轮追问、看图、转人工……
    note: Mapped[str] = mapped_column(String(200), default="")  # 这一版改了什么
    created_by: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    published_at: Mapped[datetime | None] = mapped_column(DateTime)

    author: Mapped[User | None] = relationship(foreign_keys=[created_by])


class AgentEvent(Base):
    """智能体变更日志：谁、什么时候、做了什么（保存版本、发布、灰度、回滚、下线、改投放）。"""

    __tablename__ = "agent_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    agent_id: Mapped[int] = mapped_column(ForeignKey("agent.id", ondelete="CASCADE"))
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    action: Mapped[str] = mapped_column(String(40))
    detail: Mapped[str] = mapped_column(Text, default="")
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    actor: Mapped[User | None] = relationship()


class KnowledgeBase(Base):
    __tablename__ = "knowledge_base"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60))
    scope: Mapped[str] = mapped_column(String(20))  # public / community
    community_id: Mapped[int | None] = mapped_column(ForeignKey("community.id"))
    folder: Mapped[str] = mapped_column(String(40), default="")
    description: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    community: Mapped[Community | None] = relationship()
    docs: Mapped[list["KbDoc"]] = relationship(back_populates="kb", cascade="all, delete-orphan")


class KbDoc(Base):
    __tablename__ = "kb_doc"
    id: Mapped[int] = mapped_column(primary_key=True)
    kb_id: Mapped[int] = mapped_column(ForeignKey("knowledge_base.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(120))
    filename: Mapped[str] = mapped_column(String(160), default="")
    content: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[int] = mapped_column(Integer, default=1)
    effective_at: Mapped[date | None] = mapped_column(Date)
    expires_at: Mapped[date | None] = mapped_column(Date)
    scan: Mapped[list] = mapped_column(JSON, default=list)  # 预检命中：[{kind, text}]
    scan_ok: Mapped[bool] = mapped_column(Boolean, default=True)  # 运营确认过预检结果才算入库
    uploaded_by: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    kb: Mapped[KnowledgeBase] = relationship(back_populates="docs")
    uploader: Mapped[User | None] = relationship()


class KbDocVersion(Base):
    """文档历史版本：更新文档时把旧内容存这里。"""

    __tablename__ = "kb_doc_version"
    id: Mapped[int] = mapped_column(primary_key=True)
    doc_id: Mapped[int] = mapped_column(ForeignKey("kb_doc.id", ondelete="CASCADE"))
    version: Mapped[int] = mapped_column(Integer)
    content: Mapped[str] = mapped_column(Text)
    note: Mapped[str] = mapped_column(String(200), default="")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class QaSample(Base):
    """标准问答：高频问题的统一口径。"""

    __tablename__ = "qa_sample"
    id: Mapped[int] = mapped_column(primary_key=True)
    kb_id: Mapped[int | None] = mapped_column(ForeignKey("knowledge_base.id", ondelete="SET NULL"))
    question: Mapped[str] = mapped_column(String(200))
    answer: Mapped[str] = mapped_column(Text)
    keywords: Mapped[list] = mapped_column(JSON, default=list)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Conversation(Base):
    """线上对话（C 端居民 / 网格员 / 物业和智能体的一次会话）。"""

    __tablename__ = "conversation"
    id: Mapped[int] = mapped_column(primary_key=True)
    agent_id: Mapped[int] = mapped_column(ForeignKey("agent.id", ondelete="CASCADE"))
    community_id: Mapped[int] = mapped_column(ForeignKey("community.id"))
    role: Mapped[str] = mapped_column(String(20))
    user_label: Mapped[str] = mapped_column(String(40))  # 脱敏后的用户标识，如「3 栋住户 · 尾号 2041」
    turns: Mapped[list] = mapped_column(JSON, default=list)  # [{q, a}]
    outcome: Mapped[str] = mapped_column(String(20))
    rule_hits: Mapped[list] = mapped_column(JSON, default=list)  # 命中的风险规则 id
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    # 抽检
    sampled: Mapped[bool] = mapped_column(Boolean, default=False)
    verdict: Mapped[str | None] = mapped_column(String(20))
    review_note: Mapped[str] = mapped_column(Text, default="")
    reviewer_id: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime)

    agent: Mapped[Agent] = relationship()
    community: Mapped[Community] = relationship()
    reviewer: Mapped[User | None] = relationship()


class RiskRule(Base):
    __tablename__ = "risk_rule"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60))
    category: Mapped[str] = mapped_column(String(20))
    words: Mapped[list] = mapped_column(JSON, default=list)
    action: Mapped[str] = mapped_column(String(20))
    reply: Mapped[str] = mapped_column(Text, default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Alert(Base):
    __tablename__ = "alert"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(30))
    level: Mapped[str] = mapped_column(String(10))
    title: Mapped[str] = mapped_column(String(120))
    detail: Mapped[str] = mapped_column(Text, default="")
    agent_id: Mapped[int | None] = mapped_column(ForeignKey("agent.id", ondelete="SET NULL"))
    community_id: Mapped[int | None] = mapped_column(ForeignKey("community.id"))
    status: Mapped[str] = mapped_column(String(10), default="open")
    handled_by: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    handle_note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)

    agent: Mapped[Agent | None] = relationship()
    community: Mapped[Community | None] = relationship()


class InspectionPlan(Base):
    """定期巡检：每隔几天从指定场景 / 智能体的对话里抽样进抽检池。"""

    __tablename__ = "inspection_plan"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60))
    scenes: Mapped[list] = mapped_column(JSON, default=list)
    agent_ids: Mapped[list] = mapped_column(JSON, default=list)
    every_days: Mapped[int] = mapped_column(Integer, default=7)
    sample_size: Mapped[int] = mapped_column(Integer, default=20)
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime)
    note: Mapped[str] = mapped_column(String(200), default="")

    owner: Mapped[User | None] = relationship()


class Feedback(Base):
    __tablename__ = "feedback"
    id: Mapped[int] = mapped_column(primary_key=True)
    source: Mapped[str] = mapped_column(String(20))
    hub_id: Mapped[int | None] = mapped_column(Integer, unique=True)  # 从中台拉来的居民反馈：中台的反馈编号（D-115）
    community_id: Mapped[int | None] = mapped_column(ForeignKey("community.id"))
    agent_id: Mapped[int | None] = mapped_column(ForeignKey("agent.id", ondelete="SET NULL"))
    conversation_id: Mapped[int | None] = mapped_column(ForeignKey("conversation.id", ondelete="SET NULL"))
    tag: Mapped[str] = mapped_column(String(20))
    content: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    assignee_id: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    resolution: Mapped[str | None] = mapped_column(String(20))
    solution: Mapped[str] = mapped_column(Text, default="")
    iteration: Mapped[str] = mapped_column(String(200), default="")  # 关联的智能体迭代任务
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    agent: Mapped[Agent | None] = relationship()
    community: Mapped[Community | None] = relationship()
    assignee: Mapped[User | None] = relationship()
    conversation: Mapped[Conversation | None] = relationship()


class DailyStat(Base):
    """按天、智能体、小区、角色汇总的使用量（报表、驾驶舱用）。"""

    __tablename__ = "daily_stat"
    __table_args__ = (UniqueConstraint("day", "agent_id", "community_id", "role"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    agent_id: Mapped[int] = mapped_column(ForeignKey("agent.id", ondelete="CASCADE"))
    community_id: Mapped[int] = mapped_column(ForeignKey("community.id"))
    role: Mapped[str] = mapped_column(String(20))
    exposures: Mapped[int] = mapped_column(Integer, default=0)  # 入口曝光
    conversations: Mapped[int] = mapped_column(Integer, default=0)
    turns: Mapped[int] = mapped_column(Integer, default=0)
    users: Mapped[int] = mapped_column(Integer, default=0)
    answered: Mapped[int] = mapped_column(Integer, default=0)
    refused: Mapped[int] = mapped_column(Integer, default=0)
    transferred: Mapped[int] = mapped_column(Integer, default=0)
    complaints: Mapped[int] = mapped_column(Integer, default=0)


class AgentTemplate(Base):
    __tablename__ = "agent_template"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40))
    scene: Mapped[str] = mapped_column(String(20))
    audience: Mapped[str] = mapped_column(String(20))
    description: Mapped[str] = mapped_column(String(200), default="")
    prompt: Mapped[str] = mapped_column(Text, default="")
    welcome: Mapped[str] = mapped_column(Text, default="")
    fallback: Mapped[str] = mapped_column(Text, default="")
    tools: Mapped[list] = mapped_column(JSON, default=list)
    capabilities: Mapped[dict] = mapped_column(JSON, default=dict)
    used: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Phrase(Base):
    __tablename__ = "phrase"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(String(60))
    text: Mapped[str] = mapped_column(Text)
    scenes: Mapped[list] = mapped_column(JSON, default=list)  # 空 = 通用
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("op_user.id"))
    module: Mapped[str] = mapped_column(String(20))
    action: Mapped[str] = mapped_column(String(40))
    target: Mapped[str] = mapped_column(String(120), default="")
    detail: Mapped[str] = mapped_column(Text, default="")
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)

    actor: Mapped[User | None] = relationship()


class Setting(Base):
    """全局开关：platform_ai_enabled（全平台 AI 应急关停）。"""

    __tablename__ = "setting"
    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    value: Mapped[str] = mapped_column(Text)


# ======================= 服务交付：服务商、订单、投诉、SLA =======================


class Provider(Base):
    """服务商：从提交入驻申请起就有这一行，stage 走完入驻流程（rules.ONBOARD_STAGES）。
    能不能接单不存开关，按 stage、paused、证照有效期现算（onboard.dispatch_block），证照一过期就自动停派、换证后自动恢复。
    grade 由上月 SLA 确认后更新；分成比例按账期记在 ProviderRate 里。"""

    __tablename__ = "provider"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(10), unique=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)
    short: Mapped[str] = mapped_column(String(20))
    category: Mapped[str] = mapped_column(String(20))
    communities: Mapped[list] = mapped_column(JSON, default=list)  # 申请 / 签约覆盖的小区 id
    grade: Mapped[str] = mapped_column(String(2), default="B")  # 新服务商按 B 级起
    rating: Mapped[float] = mapped_column(default=4.6)  # 近 90 天评分
    capacity: Mapped[int] = mapped_column(Integer, default=6)  # 签约的在手单上限（停岗人员会再往下扣）
    contact: Mapped[str] = mapped_column(String(40), default="")
    # 入驻申请
    legal: Mapped[str] = mapped_column(String(20), default="")
    phone: Mapped[str] = mapped_column(String(20), default="")
    credit_code: Mapped[str] = mapped_column(String(18), default="")
    staff: Mapped[int] = mapped_column(Integer, default=1)
    channel: Mapped[str] = mapped_column(String(12), default="门户自助")  # 门户自助 / 运营代录
    stage: Mapped[str] = mapped_column(String(10), default="submit")
    rejected: Mapped[bool] = mapped_column(Boolean, default=False)  # 在当前环节被驳回，等服务商补交
    opinion: Mapped[str] = mapped_column(Text, default="")  # 最近一次审核意见 / 驳回原因
    handler: Mapped[str] = mapped_column(String(20), default="")
    submitted_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    # 接入
    access_mode: Mapped[str] = mapped_column(String(10), default="api")
    access_status: Mapped[str] = mapped_column(String(10), default="fill")
    cases_passed: Mapped[int] = mapped_column(Integer, default=0)
    trial_community_id: Mapped[int | None] = mapped_column(ForeignKey("community.id"))
    trial_started_at: Mapped[datetime | None] = mapped_column(DateTime)
    live_at: Mapped[datetime | None] = mapped_column(DateTime)
    paused: Mapped[bool] = mapped_column(Boolean, default=False)  # 运营手动暂停接入（整改等）
    pause_reason: Mapped[str] = mapped_column(String(120), default="")

    credentials: Mapped[list["Credential"]] = relationship(order_by="Credential.id", back_populates="provider")
    rates: Mapped[list["ProviderRate"]] = relationship(order_by="ProviderRate.from_period")


class Credential(Base):
    """服务商交的证照。holder 为空 = 企业证照；有人名 = 从业人员证照。
    换证直接改这一行（编号、有效期），换证经过记在处理记录里。notified 记已经提醒到哪一档，避免重复提醒。"""

    __tablename__ = "credential"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("provider.id"), index=True)
    kind: Mapped[str] = mapped_column(String(30))
    holder: Mapped[str] = mapped_column(String(20), default="")
    no: Mapped[str] = mapped_column(String(40), default="")
    method: Mapped[str] = mapped_column(String(12))
    result: Mapped[str] = mapped_column(String(8), default="wait")
    note: Mapped[str] = mapped_column(String(120), default="")
    expire_on: Mapped[date | None] = mapped_column(Date)  # 长期有效的为空
    uploaded_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    notified: Mapped[str] = mapped_column(String(8), default="")  # "" / "30" / "7" / "expired"

    provider: Mapped[Provider] = relationship(back_populates="credentials")


class ProviderRate(Base):
    """服务商分成比例按账期生效：签约当月起用签约比例，之后改了从下个账期起生效。"""

    __tablename__ = "provider_rate"
    __table_args__ = (UniqueConstraint("provider_id", "from_period"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("provider.id"))
    rate: Mapped[float] = mapped_column()
    from_period: Mapped[str] = mapped_column(String(7))
    actor: Mapped[str] = mapped_column(String(40))
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    note: Mapped[str] = mapped_column(String(120), default="")


class ServiceOrder(Base):
    """居民下的服务单。deadline_at 是当前环节的时限，过了就算超时。"""

    __tablename__ = "service_order"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(24), unique=True)
    community_id: Mapped[int] = mapped_column(ForeignKey("community.id"))
    resident: Mapped[str] = mapped_column(String(40))
    address: Mapped[str] = mapped_column(String(60), default="")
    service: Mapped[str] = mapped_column(String(40))
    category: Mapped[str] = mapped_column(String(20))
    amount: Mapped[float] = mapped_column(default=0)
    mode: Mapped[str] = mapped_column(String(10), default="auto")  # 派单方式
    status: Mapped[str] = mapped_column(String(20), default="created", index=True)
    provider_id: Mapped[int | None] = mapped_column(ForeignKey("provider.id"))
    excluded: Mapped[list] = mapped_column(JSON, default=list)  # 拒单 / 超时 / 被改派过的服务商，不再派给它
    attempts: Mapped[int] = mapped_column(Integer, default=0)  # 系统自动派单次数
    need_manual: Mapped[bool] = mapped_column(Boolean, default=False)  # 自动派不出去，等人工指派
    appointment_at: Mapped[datetime] = mapped_column(DateTime)  # 约定上门时间
    deadline_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    dispatched_at: Mapped[datetime | None] = mapped_column(DateTime)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime)
    arrived_at: Mapped[datetime | None] = mapped_column(DateTime)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    late_arrival: Mapped[bool] = mapped_column(Boolean, default=False)
    late_finish: Mapped[bool] = mapped_column(Boolean, default=False)
    urges: Mapped[int] = mapped_column(Integer, default=0)
    rating: Mapped[int | None] = mapped_column(Integer)
    comment: Mapped[str] = mapped_column(String(200), default="")
    cancel_reason: Mapped[str] = mapped_column(String(200), default="")
    # 居民账户、优惠：amount 是标价（服务商分润按它算），居民实付 amount - discount，优惠由平台承担
    resident_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"), index=True)
    discount: Mapped[float] = mapped_column(default=0)
    discount_note: Mapped[str] = mapped_column(String(60), default="")
    discount_by: Mapped[str] = mapped_column(String(8), default="")  # member / trial / elder / coupon
    coupon_id: Mapped[int | None] = mapped_column(ForeignKey("coupon.id", use_alter=True))

    community: Mapped[Community] = relationship()
    provider: Mapped[Provider | None] = relationship()
    account: Mapped["Resident | None"] = relationship(foreign_keys=[resident_id], lazy="selectin")  # 下单的居民账户


class BizEvent(Base):
    """服务单、投诉、SLA、分润单、结算单的处理记录（一张表，按 kind + ref_id 区分）。"""

    __tablename__ = "biz_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(12), index=True)
    ref_id: Mapped[int] = mapped_column(Integer, index=True)
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    actor: Mapped[str] = mapped_column(String(40))  # 人名，或「系统」「服务商（模拟）」「居民（模拟）」
    action: Mapped[str] = mapped_column(String(40))
    note: Mapped[str] = mapped_column(Text, default="")
    provider_id: Mapped[int | None] = mapped_column(ForeignKey("provider.id"))  # 这条记录算在哪个服务商头上（SLA 用）


class Complaint(Base):
    """针对服务商的投诉。判服务商责任且有赔付的，赔付从下一张分润单里扣。"""

    __tablename__ = "complaint"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("service_order.id"))
    provider_id: Mapped[int] = mapped_column(ForeignKey("provider.id"))
    source: Mapped[str] = mapped_column(String(12))
    content: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(12), default="open")
    liability: Mapped[str | None] = mapped_column(String(12))
    compensation: Mapped[float] = mapped_column(default=0)
    judge_note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    judged_at: Mapped[datetime | None] = mapped_column(DateTime)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)
    bill_id: Mapped[int | None] = mapped_column(ForeignKey("profit_bill.id", use_alter=True))  # 扣在哪张分润单
    ticket_id: Mapped[int | None] = mapped_column(ForeignKey("ticket.id", use_alter=True))  # 来自哪张客服工单

    order: Mapped[ServiceOrder] = relationship()
    provider: Mapped[Provider] = relationship()
    ticket: Mapped["Ticket | None"] = relationship(back_populates="complaints", foreign_keys=[ticket_id])


class SlaResult(Base):
    """服务商月度 SLA 考核结果。确认后定级生效（影响下月派单权重），扣罚计入分润。"""

    __tablename__ = "sla_result"
    __table_args__ = (UniqueConstraint("period", "provider_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    period: Mapped[str] = mapped_column(String(7))  # 2026-10
    provider_id: Mapped[int] = mapped_column(ForeignKey("provider.id"))
    orders: Mapped[int] = mapped_column(Integer, default=0)
    metrics: Mapped[dict] = mapped_column(JSON, default=dict)  # 指标值和单项得分
    score: Mapped[float] = mapped_column(default=0)
    grade: Mapped[str] = mapped_column(String(2), default="-")
    penalty: Mapped[float] = mapped_column(default=0)
    status: Mapped[str] = mapped_column(String(12), default="draft")
    appeal_note: Mapped[str] = mapped_column(Text, default="")
    bill_id: Mapped[int | None] = mapped_column(ForeignKey("profit_bill.id", use_alter=True))
    computed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    provider: Mapped[Provider] = relationship()


# ======================= 资金：分润单、结算单 =======================


class ProfitBill(Base):
    """某账期给某个合作方的分润单。金额 = 明细行合计（分成为正，扣罚 / 赔付为负）。"""

    __tablename__ = "profit_bill"
    __table_args__ = (UniqueConstraint("period", "kind", "party"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    period: Mapped[str] = mapped_column(String(7), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    party: Mapped[str] = mapped_column(String(60))
    provider_id: Mapped[int | None] = mapped_column(ForeignKey("provider.id"))
    community_id: Mapped[int | None] = mapped_column(ForeignKey("community.id"))
    developer_id: Mapped[int | None] = mapped_column(ForeignKey("developer.id"))
    source: Mapped[str] = mapped_column(
        String(10), default="orders"
    )  # orders = 按订单算；import = 别的模块导入（演示）
    rule: Mapped[str] = mapped_column(String(80), default="")
    orders: Mapped[int] = mapped_column(Integer, default=0)
    gross: Mapped[float] = mapped_column(default=0)
    rate: Mapped[float] = mapped_column(default=0)
    amount: Mapped[float] = mapped_column(default=0)
    status: Mapped[str] = mapped_column(String(12), default="calc")
    dispute: Mapped[str] = mapped_column(Text, default="")
    computed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    lines: Mapped[list["ProfitLine"]] = relationship(cascade="all, delete-orphan", order_by="ProfitLine.id")


class ProfitLine(Base):
    __tablename__ = "profit_line"
    id: Mapped[int] = mapped_column(primary_key=True)
    bill_id: Mapped[int] = mapped_column(ForeignKey("profit_bill.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(12))
    amount: Mapped[float] = mapped_column(default=0)
    ref: Mapped[str] = mapped_column(String(40), default="")
    note: Mapped[str] = mapped_column(String(200), default="")


class Settlement(Base):
    """结算单：应付（来自分润单）或应收（套餐、Token、数据产品等，演示导入）。三方金额一致才能审批。"""

    __tablename__ = "settlement"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    period: Mapped[str] = mapped_column(String(7), index=True)
    direction: Mapped[str] = mapped_column(String(4))  # in 应收 / out 应付
    party: Mapped[str] = mapped_column(String(60))
    source: Mapped[str] = mapped_column(String(60))
    bill_id: Mapped[int | None] = mapped_column(ForeignKey("profit_bill.id"))
    system_amount: Mapped[float] = mapped_column(default=0)  # 平台账
    party_amount: Mapped[float | None] = mapped_column()  # 对方确认
    channel_amount: Mapped[float | None] = mapped_column()  # 支付渠道 / 银行实际
    status: Mapped[str] = mapped_column(String(12), default="draft")
    diff_note: Mapped[str] = mapped_column(Text, default="")
    pay_ref: Mapped[str] = mapped_column(String(40), default="")
    invoice_no: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    bill: Mapped[ProfitBill | None] = relationship()


class Ticket(Base):
    """客服投诉工单：各渠道的投诉统一登记在这里。
    分派到服务商 / AI 反馈时生成对应的投诉 / 反馈，那边处理完自动同步回来；客服回访满意才办结。
    转服务商的，回访不满意会再生成一条投诉，所以一张工单可能对应多条服务商投诉（最新一条是当前的）。"""

    __tablename__ = "ticket"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    channel: Mapped[str] = mapped_column(String(10))
    type: Mapped[str] = mapped_column(String(12))
    priority: Mapped[str] = mapped_column(String(8), default="normal")
    community_id: Mapped[int] = mapped_column(ForeignKey("community.id"))
    resident: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str] = mapped_column(String(20), default="")  # 系统自动转的走居民端账号联系，不填
    content: Mapped[str] = mapped_column(Text)
    order_id: Mapped[int | None] = mapped_column(ForeignKey("service_order.id"))
    agent_id: Mapped[int | None] = mapped_column(ForeignKey("agent.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(10), default="new", index=True)
    target: Mapped[str | None] = mapped_column(String(10))
    feedback_id: Mapped[int | None] = mapped_column(ForeignKey("feedback.id", ondelete="SET NULL"))
    ext_no: Mapped[str] = mapped_column(String(30), default="")  # 转设备运维 / 物业时对方的单号（模拟）
    result: Mapped[str] = mapped_column(Text, default="")  # 处理结果
    handler: Mapped[str] = mapped_column(String(40), default="")  # 受理客服
    escalated: Mapped[bool] = mapped_column(Boolean, default=False)
    escalate_reason: Mapped[str] = mapped_column(String(80), default="")
    urges: Mapped[int] = mapped_column(Integer, default=0)  # 居民再次来电催办次数
    reopens: Mapped[int] = mapped_column(Integer, default=0)  # 回访不满意退回重办次数
    visit_tries: Mapped[int] = mapped_column(Integer, default=0)  # 本轮回访没接通的次数
    score: Mapped[int | None] = mapped_column(Integer)  # 办结时的回访满意度
    close_kind: Mapped[str | None] = mapped_column(String(12))
    gov_reply: Mapped[str] = mapped_column(Text, default="")  # 回复 12345 平台的办理情况
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    respond_due: Mapped[datetime] = mapped_column(DateTime)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime)
    routed_at: Mapped[datetime | None] = mapped_column(DateTime)
    due_at: Mapped[datetime] = mapped_column(DateTime)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
    visit_due: Mapped[datetime | None] = mapped_column(DateTime)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)

    community: Mapped[Community] = relationship()
    order: Mapped[ServiceOrder | None] = relationship()
    agent: Mapped[Agent | None] = relationship()
    feedback: Mapped[Feedback | None] = relationship()
    complaints: Mapped[list[Complaint]] = relationship(
        back_populates="ticket", foreign_keys="Complaint.ticket_id", order_by="Complaint.id"
    )


# ======================= 定价：价目、调价单、计费客户、每月额度 =======================


class PriceItem(Base):
    """价目：居民服务单价、物业套餐（月费 + 月额度）、模型 Token 价。值按版本存在 PriceVersion，按时间取。"""

    __tablename__ = "price_item"
    __table_args__ = (UniqueConstraint("kind", "code"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10))
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(60))
    unit: Mapped[str] = mapped_column(String(20), default="")

    versions: Mapped[list["PriceVersion"]] = relationship(order_by="PriceVersion.effective_at")


class PriceVersion(Base):
    """某个价目从 effective_at 起的取值（全部字段的快照）"""

    __tablename__ = "price_version"
    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("price_item.id"), index=True)
    values: Mapped[dict] = mapped_column(JSON, default=dict)
    effective_at: Mapped[datetime] = mapped_column(DateTime)
    change_id: Mapped[int | None] = mapped_column(ForeignKey("price_change.id", use_alter=True))
    note: Mapped[str] = mapped_column(String(120), default="")


class PriceChange(Base):
    """调价单：一次改一个价目的一个字段。impact 是测算时按真实订单 / 用量算的影响。"""

    __tablename__ = "price_change"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("price_item.id"), index=True)
    field: Mapped[str] = mapped_column(String(10))
    old: Mapped[float] = mapped_column()
    new: Mapped[float] = mapped_column()
    reason: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(10), default="propose", index=True)
    planned_on: Mapped[date] = mapped_column(Date)
    effective_at: Mapped[datetime | None] = mapped_column(DateTime)
    impact: Mapped[dict] = mapped_column(JSON, default=dict)
    proposer: Mapped[str] = mapped_column(String(40))
    decided_by: Mapped[str] = mapped_column(String(40), default="")
    opinion: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    measured_at: Mapped[datetime | None] = mapped_column(DateTime)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime)

    item: Mapped[PriceItem] = relationship()


class Account(Base):
    """计费客户：每个小区的物业（订物业套餐，额度按小区里的 AI 对话用量扣）、每个签了约的开发者（按量）。
    next_plan 是降级预约：下个账期起换。"""

    __tablename__ = "account"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(10), unique=True)
    name: Mapped[str] = mapped_column(String(60))
    kind: Mapped[str] = mapped_column(String(10))
    community_id: Mapped[int | None] = mapped_column(ForeignKey("community.id"))
    developer_id: Mapped[int | None] = mapped_column(ForeignKey("developer.id"))
    plan: Mapped[str] = mapped_column(String(10))
    next_plan: Mapped[str | None] = mapped_column(String(10))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    community: Mapped[Community | None] = relationship()
    developer: Mapped["Developer | None"] = relationship()


class QuotaPeriod(Base):
    """某客户某个月的额度：月初按当时的套餐价目发放；加量包、升级在本月内有效。
    state / logged_until 记已经留痕到哪一步（用量是按对话记录现算的，超阈值的提醒按当时的时间补记）。
    月底出账：bill 是账单明细，生成应收结算单。"""

    __tablename__ = "quota_period"
    __table_args__ = (UniqueConstraint("account_id", "period"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("account.id"), index=True)
    period: Mapped[str] = mapped_column(String(7))
    plan: Mapped[str] = mapped_column(String(10))
    fee: Mapped[float] = mapped_column(default=0)
    quota: Mapped[float] = mapped_column(default=0)  # 万 token
    packs: Mapped[list] = mapped_column(JSON, default=list)  # [{at, wan, amount}]
    upgrades: Mapped[list] = mapped_column(JSON, default=list)  # [{at, from, to, quota, amount}]
    state: Mapped[str] = mapped_column(String(10), default="normal")
    was_out: Mapped[bool] = mapped_column(Boolean, default=False)
    logged_until: Mapped[datetime | None] = mapped_column(DateTime)
    issued_at: Mapped[datetime] = mapped_column(DateTime)
    billed_at: Mapped[datetime | None] = mapped_column(DateTime)
    bill: Mapped[list] = mapped_column(JSON, default=list)  # [{kind, name, amount, note}]
    amount: Mapped[float] = mapped_column(default=0)
    settlement_id: Mapped[int | None] = mapped_column(ForeignKey("settlement.id"))

    account: Mapped[Account] = relationship()
    settlement: Mapped[Settlement | None] = relationship()


# ======================= 智能体生态：开发者、上架、分成规则 =======================


class Developer(Base):
    """第三方开发者：注册 → 认证 → 签协议 → 可以提交上架。信用分按违规记录现算。"""

    __tablename__ = "developer"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(10), unique=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)
    kind: Mapped[str] = mapped_column(String(10))
    contact: Mapped[str] = mapped_column(String(20), default="")
    phone: Mapped[str] = mapped_column(String(20), default="")
    cert_no: Mapped[str] = mapped_column(String(20), default="")  # 企业：统一社会信用代码；个人：身份证号
    stage: Mapped[str] = mapped_column(String(10), default="register")
    rejected: Mapped[bool] = mapped_column(Boolean, default=False)
    opinion: Mapped[str] = mapped_column(Text, default="")
    frozen: Mapped[bool] = mapped_column(Boolean, default=False)
    freeze_reason: Mapped[str] = mapped_column(String(200), default="")
    handler: Mapped[str] = mapped_column(String(20), default="")
    registered_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    signed_at: Mapped[datetime | None] = mapped_column(DateTime)

    violations: Mapped[list["Violation"]] = relationship(order_by="Violation.at", back_populates="developer")
    listings: Mapped[list["Listing"]] = relationship(order_by="Listing.id", back_populates="developer")


class Violation(Base):
    __tablename__ = "violation"
    id: Mapped[int] = mapped_column(primary_key=True)
    developer_id: Mapped[int] = mapped_column(ForeignKey("developer.id"), index=True)
    listing_id: Mapped[int | None] = mapped_column(ForeignKey("listing.id"))
    kind: Mapped[str] = mapped_column(String(12))
    points: Mapped[int] = mapped_column(Integer)
    note: Mapped[str] = mapped_column(String(200), default="")
    actor: Mapped[str] = mapped_column(String(40))
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    developer: Mapped[Developer] = relationship(back_populates="violations")


class Listing(Base):
    """第三方智能体的上架申请（一个智能体一行，重新提交时版本号 +1）。
    checks 是自动检测结果；灰度、上架后的调用量在 ListingDay（模拟流量，按天生成）。"""

    __tablename__ = "listing"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(16), unique=True)
    name: Mapped[str] = mapped_column(String(40))
    developer_id: Mapped[int] = mapped_column(ForeignKey("developer.id"), index=True)
    category: Mapped[str] = mapped_column(String(10))
    version: Mapped[str] = mapped_column(String(10), default="v1.0")
    roles: Mapped[list] = mapped_column(JSON, default=list)
    pricing: Mapped[str] = mapped_column(String(10), default="free")
    price: Mapped[float] = mapped_column(default=0)
    perms: Mapped[list] = mapped_column(JSON, default=list)
    prompt: Mapped[str] = mapped_column(Text, default="")
    samples: Mapped[list] = mapped_column(JSON, default=list)  # 开发者给的样例问答 [{q, a}]
    eval_score: Mapped[int] = mapped_column(Integer, default=0)  # 评测集跑分（评测模块给，这里是模拟值）
    model: Mapped[str] = mapped_column(String(20), default="qwen-plus")
    checks: Mapped[list] = mapped_column(JSON, default=list)  # [{key, result, note}]
    status: Mapped[str] = mapped_column(String(10), default="submit", index=True)
    opinion: Mapped[str] = mapped_column(Text, default="")  # 驳回 / 下架原因、审核意见
    stopped_at: Mapped[str] = mapped_column(String(10), default="")  # 驳回 / 下架时停在哪一步
    gray_communities: Mapped[list] = mapped_column(JSON, default=list)
    handler: Mapped[str] = mapped_column(String(20), default="")
    reach: Mapped[float] = mapped_column(default=1.0)  # 模拟流量：每百户每天调用次数
    bad_rate: Mapped[float] = mapped_column(default=0.02)  # 模拟流量：差评率
    submitted_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    gray_at: Mapped[datetime | None] = mapped_column(DateTime)
    live_at: Mapped[datetime | None] = mapped_column(DateTime)

    developer: Mapped[Developer] = relationship(back_populates="listings")


class ListingDay(Base):
    """第三方智能体每天在每个小区的调用（模拟流量）：调用、付费笔数、收入、差评、Token"""

    __tablename__ = "listing_day"
    __table_args__ = (UniqueConstraint("listing_id", "day", "community_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    listing_id: Mapped[int] = mapped_column(ForeignKey("listing.id"), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    community_id: Mapped[int] = mapped_column(ForeignKey("community.id"))
    calls: Mapped[int] = mapped_column(Integer, default=0)
    paid: Mapped[int] = mapped_column(Integer, default=0)
    revenue: Mapped[float] = mapped_column(default=0)
    bad: Mapped[int] = mapped_column(Integer, default=0)
    in_tokens: Mapped[int] = mapped_column(Integer, default=0)
    out_tokens: Mapped[int] = mapped_column(Integer, default=0)

    listing: Mapped[Listing] = relationship()


class RevenueRule(Base):
    """分成规则：按收入类别分版本；生效从某个账期起，同类别新版本生效后旧版本退役（旧账期还按旧版本算）"""

    __tablename__ = "revenue_rule"
    __table_args__ = (UniqueConstraint("cls", "version"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    cls: Mapped[str] = mapped_column(String(10))
    version: Mapped[int] = mapped_column(Integer)
    platform: Mapped[int] = mapped_column(Integer)
    dev: Mapped[int] = mapped_column(Integer)
    property: Mapped[int] = mapped_column(Integer)
    channel: Mapped[int] = mapped_column(Integer)
    tier_over: Mapped[float] = mapped_column(default=0)  # 开发者当月这类收入超过这个数的部分
    tier_plus: Mapped[int] = mapped_column(Integer, default=0)  # 开发者多拿几个点（从平台那份出）
    status: Mapped[str] = mapped_column(String(10), default="draft")
    effective_from: Mapped[str] = mapped_column(String(7), default="")
    note: Mapped[str] = mapped_column(String(200), default="")
    opinion: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    notice_at: Mapped[datetime | None] = mapped_column(DateTime)


# ======================= P2：居民、推广渠道 =======================


class ChannelCode(Base):
    """渠道码：每个小区每种推广方式一张，居民扫码注册记到渠道名下（只认第一次扫的码）。"""

    __tablename__ = "channel_code"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(24), unique=True)
    kind: Mapped[str] = mapped_column(String(12))
    community_id: Mapped[int] = mapped_column(ForeignKey("community.id"))
    owner: Mapped[str] = mapped_column(String(40))  # 负责人
    payee_kind: Mapped[str] = mapped_column(String(12))
    payee: Mapped[str] = mapped_column(String(60), default="")  # 拉新奖励给谁（平台自有为空）
    provider_id: Mapped[int | None] = mapped_column(ForeignKey("provider.id"))
    cost: Mapped[float] = mapped_column(default=0)  # 物料、场地等投入
    status: Mapped[str] = mapped_column(String(10), default="on")
    note: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    paused_at: Mapped[datetime | None] = mapped_column(DateTime)

    community: Mapped[Community] = relationship()


class ChannelDay(Base):
    """渠道码每天的扫码次数（扫码是线下 / 微信侧发生的，模拟）"""

    __tablename__ = "channel_day"
    __table_args__ = (UniqueConstraint("code_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    code_id: Mapped[int] = mapped_column(ForeignKey("channel_code.id", ondelete="CASCADE"), index=True)
    day: Mapped[date] = mapped_column(Date)
    scans: Mapped[int] = mapped_column(Integer, default=0)


class Resident(Base):
    """居民账户。各环节时间是真发生的时间；active 是打开过 App / 小程序的日子（距 2026-01-01 的天数）。"""

    __tablename__ = "resident"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(12), unique=True)
    # 居民端（中台）的居民编号：有 = 居民端的真实居民（D-212），活动、领券、下单都是本人在居民端做的；
    # 空 = 演示数据里模拟出来的居民
    hub_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    name: Mapped[str] = mapped_column(String(20))
    phone: Mapped[str] = mapped_column(String(20))
    community_id: Mapped[int] = mapped_column(ForeignKey("community.id"), index=True)
    house: Mapped[str] = mapped_column(String(40), default="")
    birth_year: Mapped[int | None] = mapped_column(Integer)  # 居民端的居民不在老人档案里时不知道年龄
    device: Mapped[str] = mapped_column(String(20), index=True)
    channel_id: Mapped[int | None] = mapped_column(ForeignKey("channel_code.id"), index=True)  # 空 = 自然注册
    suspect: Mapped[str] = mapped_column(String(60), default="")  # 可疑注册原因（不发拉新奖励）
    stick: Mapped[float] = mapped_column(default=0.3)  # 模拟用：使用黏性
    registered_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime)
    bound_at: Mapped[datetime | None] = mapped_column(DateTime)
    first_use_at: Mapped[datetime | None] = mapped_column(DateTime)
    first_order_at: Mapped[datetime | None] = mapped_column(DateTime)
    first_order_id: Mapped[int | None] = mapped_column(Integer)
    active: Mapped[list] = mapped_column(JSON, default=list)
    last_active: Mapped[date | None] = mapped_column(Date)

    community: Mapped[Community] = relationship()
    channel: Mapped[ChannelCode | None] = relationship()


# ======================= P2：会员、营销券、社区活动 =======================


class Membership(Base):
    """一段会员期（买一次 / 续一次 / 体验一次各一行）。当前等级 = 今天落在哪段里，现算。"""

    __tablename__ = "membership"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    level: Mapped[str] = mapped_column(String(10))
    source: Mapped[str] = mapped_column(String(10))
    price: Mapped[float] = mapped_column(default=0)  # 实付（升级是补差价）
    start_on: Mapped[date] = mapped_column(Date)
    end_on: Mapped[date] = mapped_column(Date)  # 含这一天
    auto_renew: Mapped[bool] = mapped_column(Boolean, default=False)
    renew_fails: Mapped[int] = mapped_column(Integer, default=0)
    reminded: Mapped[bool] = mapped_column(Boolean, default=False)
    ended: Mapped[str] = mapped_column(String(12), default="")  # renewed / upgraded / expired / cancelled
    promo_id: Mapped[int | None] = mapped_column(ForeignKey("promo.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    resident: Mapped[Resident] = relationship()


class Promo(Base):
    """营销券活动：策划 → 审批 → 到开始日发券 → 核销 → 结束后复盘。"""

    __tablename__ = "promo"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    name: Mapped[str] = mapped_column(String(60))
    kind: Mapped[str] = mapped_column(String(10))
    rate: Mapped[float] = mapped_column(default=0)  # 折扣券：0.8 = 8 折
    max_off: Mapped[float] = mapped_column(default=0)  # 折扣券最多减多少
    threshold: Mapped[float] = mapped_column(default=0)  # 满减门槛
    cut: Mapped[float] = mapped_column(default=0)  # 满减金额
    category: Mapped[str] = mapped_column(String(20), default="")  # 空 = 全品类
    audience: Mapped[str] = mapped_column(String(20))
    audience_category: Mapped[str] = mapped_column(String(20), default="")
    community_id: Mapped[int | None] = mapped_column(ForeignKey("community.id"))  # 空 = 全部小区
    budget: Mapped[float] = mapped_column(default=0)
    start_on: Mapped[date] = mapped_column(Date)
    end_on: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(10), default="plan", index=True)
    estimate: Mapped[dict] = mapped_column(JSON, default=dict)
    note: Mapped[str] = mapped_column(Text, default="")
    opinion: Mapped[str] = mapped_column(Text, default="")
    stop_reason: Mapped[str] = mapped_column(String(80), default="")
    review_note: Mapped[str] = mapped_column(Text, default="")
    proposer: Mapped[str] = mapped_column(String(40))
    decided_by: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    issued_at: Mapped[datetime | None] = mapped_column(DateTime)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime)

    community: Mapped[Community | None] = relationship()


class Coupon(Base):
    __tablename__ = "coupon"
    id: Mapped[int] = mapped_column(primary_key=True)
    promo_id: Mapped[int] = mapped_column(ForeignKey("promo.id", ondelete="CASCADE"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="issued", index=True)
    issued_at: Mapped[datetime] = mapped_column(DateTime)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime)
    expire_at: Mapped[datetime | None] = mapped_column(DateTime)
    used_at: Mapped[datetime | None] = mapped_column(DateTime)
    order_id: Mapped[int | None] = mapped_column(ForeignKey("service_order.id"))
    off: Mapped[float] = mapped_column(default=0)

    promo: Mapped[Promo] = relationship()


class Event(Base):
    """社区线下活动：策划 → 审批 → 预热 → 报名 → 进行 → 复盘。"""

    __tablename__ = "event"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    name: Mapped[str] = mapped_column(String(60))
    community_id: Mapped[int] = mapped_column(ForeignKey("community.id"))
    place: Mapped[str] = mapped_column(String(60), default="")
    start_at: Mapped[datetime] = mapped_column(DateTime)
    end_at: Mapped[datetime] = mapped_column(DateTime)
    capacity: Mapped[int] = mapped_column(Integer)
    budget: Mapped[float] = mapped_column(default=0)
    spent: Mapped[float | None] = mapped_column()
    partners: Mapped[list] = mapped_column(JSON, default=list)  # 服务商 id
    checklist: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(10), default="plan", index=True)
    channel_id: Mapped[int | None] = mapped_column(ForeignKey("channel_code.id"))  # 现场注册用的渠道码
    note: Mapped[str] = mapped_column(Text, default="")
    opinion: Mapped[str] = mapped_column(Text, default="")
    summary: Mapped[str] = mapped_column(Text, default="")
    cancel_reason: Mapped[str] = mapped_column(String(120), default="")
    created_by: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    community: Mapped[Community] = relationship()
    channel: Mapped[ChannelCode | None] = relationship()
    signups: Mapped[list["EventSignup"]] = relationship(back_populates="event", order_by="EventSignup.id")


class EventSignup(Base):
    __tablename__ = "event_signup"
    __table_args__ = (UniqueConstraint("event_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    event_id: Mapped[int] = mapped_column(ForeignKey("event.id", ondelete="CASCADE"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    status: Mapped[str] = mapped_column(String(10))
    signed_at: Mapped[datetime] = mapped_column(DateTime)
    arrived_at: Mapped[datetime | None] = mapped_column(DateTime)

    event: Mapped[Event] = relationship(back_populates="signups")
    resident: Mapped[Resident] = relationship()


# ======================= P2：满意度、回访 =======================


class Survey(Base):
    """一份评价 / 问卷。服务评价、AI 对话评价、活动评价是作答了才有一行；NPS 推送时就建一行，没作答 answered_at 为空。"""

    __tablename__ = "survey"
    id: Mapped[int] = mapped_column(primary_key=True)
    source: Mapped[str] = mapped_column(String(8), index=True)
    ref_id: Mapped[int | None] = mapped_column(Integer)  # 服务单 / 智能体 / 活动
    line: Mapped[str] = mapped_column(String(8), default="")
    resident_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"), index=True)
    community_id: Mapped[int] = mapped_column(ForeignKey("community.id"))
    score: Mapped[int | None] = mapped_column(Integer)  # 1～5 星
    nps: Mapped[int | None] = mapped_column(Integer)  # 0～10 推荐意愿
    reason: Mapped[str] = mapped_column(String(20), default="")
    comment: Mapped[str] = mapped_column(String(200), default="")
    sent_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    answered_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)

    resident: Mapped[Resident | None] = relationship()
    community: Mapped[Community] = relationship()


class Revisit(Base):
    """低分回访任务。确认属实转客服工单，工单办结后自动关闭。"""

    __tablename__ = "revisit"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    survey_id: Mapped[int] = mapped_column(ForeignKey("survey.id"), unique=True)
    status: Mapped[str] = mapped_column(String(10), default="new", index=True)
    due_at: Mapped[datetime] = mapped_column(DateTime)
    tries: Mapped[int] = mapped_column(Integer, default=0)
    result: Mapped[str] = mapped_column(Text, default="")
    outcome: Mapped[str] = mapped_column(String(12), default="")
    ticket_id: Mapped[int | None] = mapped_column(ForeignKey("ticket.id"))
    handler: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime)
    called_at: Mapped[datetime | None] = mapped_column(DateTime)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)

    survey: Mapped[Survey] = relationship()
    ticket: Mapped[Ticket | None] = relationship()


# ======================= P2：效果评测 =======================


class EvalRun(Base):
    """一次评测：拿一个评测集跑一个自营智能体版本（真跑）或一个第三方上架申请（开发者沙箱回传，模拟）。"""

    __tablename__ = "eval_run"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    set: Mapped[str] = mapped_column(String(10))
    agent_id: Mapped[int | None] = mapped_column(ForeignKey("agent.id", ondelete="CASCADE"))
    version_id: Mapped[int | None] = mapped_column(ForeignKey("agent_version.id", ondelete="CASCADE"))
    listing_id: Mapped[int | None] = mapped_column(ForeignKey("listing.id", ondelete="CASCADE"))
    status: Mapped[str] = mapped_column(String(10))
    items: Mapped[list] = mapped_column(JSON, default=list)
    metrics: Mapped[dict] = mapped_column(JSON, default=dict)
    passed: Mapped[bool | None] = mapped_column(Boolean)
    note: Mapped[str] = mapped_column(String(200), default="")
    created_by: Mapped[str] = mapped_column(String(40))
    reviewed_by: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    reported_at: Mapped[datetime | None] = mapped_column(DateTime)

    agent: Mapped[Agent | None] = relationship()
    version: Mapped[AgentVersion | None] = relationship()
    listing: Mapped[Listing | None] = relationship()
