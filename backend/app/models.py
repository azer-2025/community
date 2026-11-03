from datetime import date, datetime

from pgvector.sqlalchemy import VECTOR
from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base
from .timeutil import utcnow


class Staff(Base):
    """后台账号：物业与平台人员。角色见 rules.ROLES。"""

    __tablename__ = "staff"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(40))
    role: Mapped[str] = mapped_column(String(20))
    phone: Mapped[str] = mapped_column(String(20), default="")
    password_hash: Mapped[str] = mapped_column(String(200))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Building(Base):
    __tablename__ = "building"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)


class House(Base):
    __tablename__ = "house"
    __table_args__ = (UniqueConstraint("building_id", "unit", "room"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    building_id: Mapped[int] = mapped_column(ForeignKey("building.id"))
    unit: Mapped[str] = mapped_column(String(10))
    room: Mapped[str] = mapped_column(String(10))
    area: Mapped[float] = mapped_column(default=0)
    building: Mapped[Building] = relationship()
    residents: Mapped[list["Resident"]] = relationship(back_populates="house")

    @property
    def label(self) -> str:
        return f"{self.building.name}{self.unit}单元{self.room}"


class Resident(Base):
    __tablename__ = "resident"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    name: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str] = mapped_column(String(20), index=True)
    relation: Mapped[str] = mapped_column(String(10), default="业主")  # 业主 / 家属 / 租户
    activated: Mapped[bool] = mapped_column(Boolean, default=False)  # 是否已在居民端登录绑定
    house: Mapped[House] = relationship(back_populates="residents")


class Worker(Base):
    """维修师傅。skills 用逗号分隔，取值见 rules.SKILLS；shift_days 为在岗的星期，如 "12345"。"""

    __tablename__ = "worker"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str] = mapped_column(String(20))
    skills: Mapped[str] = mapped_column(String(100))
    area: Mapped[str] = mapped_column(String(40), default="")
    shift_days: Mapped[str] = mapped_column(String(7), default="12345")
    on_duty: Mapped[bool] = mapped_column(Boolean, default=True)


class Ticket(Base):
    __tablename__ = "ticket"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    resident_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))
    category: Mapped[str] = mapped_column(String(20))
    urgency: Mapped[str] = mapped_column(String(10), default="normal")
    title: Mapped[str] = mapped_column(String(100))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="pending")
    source: Mapped[str] = mapped_column(String(10), default="ai")  # ai / manual / alarm
    worker_id: Mapped[int | None] = mapped_column(ForeignKey("worker.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    assigned_at: Mapped[datetime | None] = mapped_column(DateTime)
    due_at: Mapped[datetime] = mapped_column(DateTime)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    rating: Mapped[int | None] = mapped_column(Integer)
    comment: Mapped[str] = mapped_column(Text, default="")
    house: Mapped[House] = relationship()
    resident: Mapped[Resident | None] = relationship()
    worker: Mapped[Worker | None] = relationship()
    events: Mapped[list["TicketEvent"]] = relationship(order_by="TicketEvent.id", cascade="all, delete-orphan")


class TicketEvent(Base):
    __tablename__ = "ticket_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("ticket.id"))
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    actor: Mapped[str] = mapped_column(String(40))
    action: Mapped[str] = mapped_column(String(40))
    note: Mapped[str] = mapped_column(Text, default="")
    photos: Mapped[list[str]] = mapped_column(JSON, default=list)  # 照片地址，如完工照片（B1-18）


class Notice(Base):
    """社区通知（kind=notice）与活动（kind=activity）。"""

    __tablename__ = "notice"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10))
    title: Mapped[str] = mapped_column(String(100))
    body: Mapped[str] = mapped_column(Text, default="")
    place: Mapped[str] = mapped_column(String(60), default="")
    start_at: Mapped[datetime | None] = mapped_column(DateTime)
    end_at: Mapped[datetime | None] = mapped_column(DateTime)
    capacity: Mapped[int] = mapped_column(Integer, default=0)  # 0 = 不限
    published: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    signups: Mapped[list["Signup"]] = relationship(cascade="all, delete-orphan")


class Signup(Base):
    __tablename__ = "signup"
    __table_args__ = (UniqueConstraint("notice_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    notice_id: Mapped[int] = mapped_column(ForeignKey("notice.id"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    resident: Mapped[Resident] = relationship()


class Elder(Base):
    __tablename__ = "elder"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    name: Mapped[str] = mapped_column(String(40))
    age: Mapped[int] = mapped_column(Integer)
    phone: Mapped[str] = mapped_column(String(20), default="")
    lives_alone: Mapped[bool] = mapped_column(Boolean, default=False)
    health_note: Mapped[str] = mapped_column(Text, default="")
    device_id: Mapped[str] = mapped_column(String(40), default="")
    checkin_time: Mapped[str] = mapped_column(String(5), default="09:00")
    last_checkin: Mapped[date | None] = mapped_column(Date)
    consent_at: Mapped[datetime | None] = mapped_column(DateTime)  # 授权书签署时间
    health_consent: Mapped[bool] = mapped_column(Boolean, default=False)  # 健康信息单独同意
    house: Mapped[House] = relationship()
    contacts: Mapped[list["FamilyContact"]] = relationship(
        order_by="FamilyContact.priority", cascade="all, delete-orphan"
    )


class FamilyContact(Base):
    __tablename__ = "family_contact"
    id: Mapped[int] = mapped_column(primary_key=True)
    elder_id: Mapped[int] = mapped_column(ForeignKey("elder.id"))
    name: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str] = mapped_column(String(20))
    relation: Mapped[str] = mapped_column(String(10))
    priority: Mapped[int] = mapped_column(Integer, default=1)


class Alert(Base):
    """银发守护告警。kind: sos 呼救 / no_checkin 未报平安。status 流转见 rules.ALERT_STATUS。"""

    __tablename__ = "alert"
    id: Mapped[int] = mapped_column(primary_key=True)
    elder_id: Mapped[int] = mapped_column(ForeignKey("elder.id"))
    kind: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="open")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    handled_at: Mapped[datetime | None] = mapped_column(DateTime)
    handled_by: Mapped[str] = mapped_column(String(40), default="")
    outcome: Mapped[str] = mapped_column(String(20), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    ticket_id: Mapped[int | None] = mapped_column(ForeignKey("ticket.id"))
    elder: Mapped[Elder] = relationship()
    events: Mapped[list["AlertEvent"]] = relationship(order_by="AlertEvent.id", cascade="all, delete-orphan")


class AlertEvent(Base):
    __tablename__ = "alert_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    alert_id: Mapped[int] = mapped_column(ForeignKey("alert.id"))
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    text: Mapped[str] = mapped_column(Text)


class Handoff(Base):
    """转人工会话。messages 里含转人工前与智能体的完整对话，坐席接手后继续追加。"""

    __tablename__ = "handoff"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    reason: Mapped[str] = mapped_column(String(100), default="")
    status: Mapped[str] = mapped_column(String(10), default="waiting")  # waiting / active / closed
    staff_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)
    resident: Mapped[Resident] = relationship()
    staff: Mapped[Staff | None] = relationship()
    messages: Mapped[list["HandoffMessage"]] = relationship(order_by="HandoffMessage.id", cascade="all, delete-orphan")


class HandoffMessage(Base):
    __tablename__ = "handoff_message"
    id: Mapped[int] = mapped_column(primary_key=True)
    handoff_id: Mapped[int] = mapped_column(ForeignKey("handoff.id"))
    sender: Mapped[str] = mapped_column(String(10))  # resident / ai / staff / system
    text: Mapped[str] = mapped_column(Text)
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class McpService(Base):
    """MCP 网关注册表（W2 网关 v0 的数据）。"""

    __tablename__ = "mcp_service"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)
    url: Mapped[str] = mapped_column(String(200))
    tools: Mapped[str] = mapped_column(Text)  # 逗号分隔
    owner: Mapped[str] = mapped_column(String(20))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)


class AgentClient(Base):
    """调用网关的智能体及其令牌。只保存令牌前缀用于展示，完整令牌只在签发时出现一次。"""

    __tablename__ = "agent_client"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)
    token_prefix: Mapped[str] = mapped_column(String(12))
    token_hash: Mapped[str] = mapped_column(String(100))
    scopes: Mapped[str] = mapped_column(Text)  # 允许调用的 MCP 服务名，逗号分隔
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    trace_id: Mapped[str] = mapped_column(String(32))
    agent: Mapped[str] = mapped_column(String(40), index=True)
    resident_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))
    service: Mapped[str] = mapped_column(String(40))
    tool: Mapped[str] = mapped_column(String(60), index=True)
    risk: Mapped[str] = mapped_column(String(10))  # read / write / trade
    duration_ms: Mapped[int] = mapped_column(Integer)
    ok: Mapped[bool] = mapped_column(Boolean, default=True)
    error: Mapped[str] = mapped_column(Text, default="")
    resident: Mapped[Resident | None] = relationship()


class ExportLog(Base):
    """数据导出记录：谁在什么时间导出了哪份数据、多少行、是否含完整手机号（个人信息留痕）。"""

    __tablename__ = "export_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    staff_name: Mapped[str] = mapped_column(String(40))
    dataset: Mapped[str] = mapped_column(String(40))
    period: Mapped[str] = mapped_column(String(40))
    fmt: Mapped[str] = mapped_column(String(10))
    rows: Mapped[int] = mapped_column(Integer)
    masked: Mapped[bool] = mapped_column(Boolean, default=True)


# 知识库向量维度：百炼 text-embedding-v4 取 1024 维（D-010）。改维度要重建向量、写迁移。
EMBEDDING_DIM = 1024


class KnowledgeChunk(Base):
    """知识库条目（D-013）：智能体检索用。PostgreSQL 上向量存 pgvector 的 vector 列，本地 SQLite 存 JSON。"""

    __tablename__ = "knowledge_chunk"
    id: Mapped[int] = mapped_column(primary_key=True)
    collection: Mapped[str] = mapped_column(String(40), index=True)  # 哪个知识库，如 faq
    title: Mapped[str] = mapped_column(String(200))
    content: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(200))  # 出处，答复里要能标出来
    embedding: Mapped[list[float]] = mapped_column(JSON().with_variant(VECTOR(EMBEDDING_DIM), "postgresql"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
