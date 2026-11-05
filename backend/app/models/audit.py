"""审计与计量：MCP 注册表、智能体令牌、调用日志、写类工具的幂等键（A）。"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident


class McpService(Base):
    """MCP 网关注册表。工具清单接入时连服务读出来存下，不手填（services/mcp_registry.py）。"""

    __tablename__ = "mcp_service"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)  # hys-ticket 这样的服务名，网关按它转发
    title: Mapped[str] = mapped_column(String(40), default="")  # 中文名
    summary: Mapped[str] = mapped_column(Text, default="")  # 一句话简介，默认取服务自带的 instructions
    category: Mapped[str] = mapped_column(String(10), default="其他")
    kind: Mapped[str] = mapped_column(String(10), default="builtin")  # builtin 自建 / external 第三方
    url: Mapped[str] = mapped_column(String(200))
    headers: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)  # 第三方的鉴权请求头；接口只回显键名
    tool_specs: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)  # [{name, description, risk, params}]
    synced_at: Mapped[datetime | None] = mapped_column(DateTime)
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
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)  # 停用后网关拒绝这个令牌（A2-13）


class AuditLog(Base):
    """网关每次调用工具写一条，鉴权被拒也写（A2-11、A2-14）。参数和错误入库前脱敏（services/audit.py）。"""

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
    params: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # 工具参数，手机号、身份证号已脱敏（A2-12）
    source: Mapped[str] = mapped_column(String(60), default="")  # 调用方 IP；鉴权被拒时用来查是谁在调（A2-14）
    resident: Mapped[Resident | None] = relationship()


class IdempotencyRecord(Base):
    """写、交易类工具的幂等键（A2-21）。网关调用前先占住这个键，调用成功后存下结果；同一个键再调直接返回存下的结果。

    键按「智能体 + 居民 + 工具」分开算，不同居民用了同一个键互不影响。超过 IDEMPOTENCY_TTL_HOURS 的记录作废。
    """

    __tablename__ = "idempotency_record"
    __table_args__ = (UniqueConstraint("agent", "resident_id", "tool", "key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    agent: Mapped[str] = mapped_column(String(40))
    resident_id: Mapped[int] = mapped_column(
        Integer, default=0
    )  # 0 表示没有居民身份（不能用空值：唯一约束里空值互不相等）
    tool: Mapped[str] = mapped_column(String(60))
    key: Mapped[str] = mapped_column(String(64))
    result: Mapped[dict[str, Any] | None] = mapped_column(JSON)  # 工具返回的完整结果；为空表示这次调用还没结束
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
