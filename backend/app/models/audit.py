"""审计与计量：MCP 注册表、智能体令牌、调用日志（A）。"""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident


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
