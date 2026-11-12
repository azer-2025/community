"""审计与计量的业务逻辑：签发和校验智能体令牌、解析居民身份、写审计日志、脱敏、幂等键（A2-11～A2-21）。"""

import hashlib
import re
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import IDEMPOTENCY_TTL_HOURS
from ..models.audit import AgentClient, AuditLog, IdempotencyRecord, McpService
from ..models.houses import Resident
from ..models.merchant import MerchantUser
from ..rules.merchant import STATUS as MERCHANT_STATUS
from ..security import new_agent_token, read_merchant_token, read_resident_token
from ..timeutil import utcnow

# 手机号：可带 +86 / 86 前缀，中间可有空格或短横线；前后不能紧挨数字，免得把订单号、身份证号里的片段当成手机号
PHONE = re.compile(r"(?<!\d)((?:\+?86[- ]?)?1[3-9]\d[- ]?)\d{4}([- ]?\d{4})(?!\d)")
# 18 位身份证号：地区 6 位 + 出生日期 8 位 + 顺序码 3 位 + 校验位（可为 X）；按日期格式认，免得把 18 位订单号当成身份证号
ID_CARD = re.compile(
    r"(?<![\dXx])([1-9]\d{3})(\d{2}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(\d{3}[\dXx])(?![\dXx])"
)


def mask_text(text: str) -> str:
    """手机号保留前 3 后 4（138****5678），身份证号保留前 4 后 4。先处理身份证号，它比手机号长。"""
    text = ID_CARD.sub(lambda m: m[1] + "*" * 10 + m[3], text)
    return PHONE.sub(lambda m: m[1] + "****" + m[2], text)


def mask(value: Any) -> Any:
    """参数逐层脱敏：字符串直接处理；数字形式的手机号（13812345678）也转成脱敏后的字符串。"""
    if isinstance(value, str):
        return mask_text(value)
    if isinstance(value, dict):
        return {k: mask(v) for k, v in value.items()}
    if isinstance(value, list):
        return [mask(v) for v in value]
    if isinstance(value, int) and not isinstance(value, bool):
        masked = mask_text(str(value))
        return value if masked == str(value) else masked
    return value


def issue_client(db: Session, name: str, scopes: list[str]) -> str:
    """签发智能体令牌，返回完整令牌（只在这时出现一次，库里只存哈希和前缀）。同名已存在时报 ValueError。"""
    if db.scalar(select(AgentClient).where(AgentClient.name == name)):
        raise ValueError("同名智能体已存在")
    token, prefix, digest = new_agent_token()
    db.add(AgentClient(name=name, token_prefix=prefix, token_hash=digest, scopes=",".join(scopes)))
    db.commit()
    return token


def clashing_tools(db: Session, service: str, tools: list[dict[str, Any]]) -> list[str]:
    """和别的服务重名的工具。网关按工具名转发，全部服务里工具名必须唯一（docs/mcp-tools/README.md）。"""
    others = db.scalars(select(McpService).where(McpService.name != service)).all()
    taken = {spec["name"] for s in others for spec in s.tool_specs}
    return sorted(taken & {t["name"] for t in tools})


@dataclass(frozen=True)
class AuthResult:
    agent: str = ""  # 认出了是哪个智能体就有名字（停用的也有），认不出为空
    scopes: tuple[str, ...] = ()
    reason: str = ""  # 拒绝原因，空表示通过
    user_id: int | None = None  # 带了居民会话令牌时是居民编号和当前房屋（A2-17）
    household_id: int | None = None
    merchant_user_id: int | None = None  # 带了商户令牌时是商户账号（商户端 AI 店长，D-216）

    @property
    def ok(self) -> bool:
        return not self.reason


def authenticate(db: Session, token: str, resident_token: str = "", merchant_token: str = "") -> AuthResult:
    """网关校验智能体令牌（A2-13）：令牌要存在且没有停用。带了居民会话令牌的，再解析出居民和房屋（A2-17）；
    带了商户令牌的，解析出商户账号（D-216）。两种不会同时带。"""
    if not token:
        return AuthResult(reason="没有带令牌")
    digest = hashlib.sha256(token.encode()).hexdigest()
    client = db.scalar(select(AgentClient).where(AgentClient.token_hash == digest))
    if client is None:
        return AuthResult(reason=f"令牌无效（{token[:10]}…）")
    if not client.enabled:
        return AuthResult(agent=client.name, reason="智能体已停用")
    scopes = tuple(filter(None, client.scopes.split(",")))
    if resident_token and merchant_token:
        return AuthResult(agent=client.name, reason="居民令牌和商户令牌不能同时带")
    if merchant_token:
        merchant_user_id, reason = merchant_of(db, merchant_token)
        if reason:
            return AuthResult(agent=client.name, reason=reason)
        return AuthResult(agent=client.name, scopes=scopes, merchant_user_id=merchant_user_id)
    if not resident_token:
        return AuthResult(agent=client.name, scopes=scopes)
    user_id, household_id, reason = resident_of(db, resident_token)
    if reason:
        return AuthResult(agent=client.name, reason=reason)
    return AuthResult(agent=client.name, scopes=scopes, user_id=user_id, household_id=household_id)


def resident_of(db: Session, resident_token: str) -> tuple[int | None, int | None, str]:
    """居民会话令牌 → (居民编号, 房屋编号, 拒绝原因)。令牌里的房屋要和居民现在绑定的一致，换了房屋要重新登录。"""
    parsed = read_resident_token(resident_token)
    if parsed is None:
        return None, None, "居民令牌无效或已过期"
    resident_id, house_id = parsed
    resident = db.get(Resident, resident_id)
    if resident is None:
        return None, None, f"居民 {resident_id} 不存在"
    if resident.house_id != house_id:
        return None, None, "居民绑定的房屋已变化，要重新登录"
    return resident.id, resident.house_id, ""


def merchant_of(db: Session, merchant_token: str) -> tuple[int | None, str]:
    """商户令牌 → (商户账号编号, 拒绝原因)。账号停用、商户不能正常使用的拒绝，和商户端接口一样（D-216）。"""
    user_id = read_merchant_token(merchant_token)
    user = db.get(MerchantUser, user_id) if user_id else None
    if user is None:
        return None, "商户令牌无效或已过期"
    if not user.active or not MERCHANT_STATUS[user.merchant.status][2]:
        return None, "商户账号已停用或商户还不能使用"
    return user.id, ""


def write_log(db: Session, **fields: Any) -> AuditLog:
    """写一条审计日志；参数和错误信息先脱敏再入库，原文不落库（A2-12）。"""
    fields["params"] = mask(fields.get("params") or {})
    fields["error"] = mask_text(fields.get("error") or "")
    log = AuditLog(**fields)
    db.add(log)
    db.commit()
    return log


# ---- 幂等键（A2-21）----

PENDING_TIMEOUT = timedelta(minutes=5)  # 占住后这么久还没有结果，说明那次调用中途断了（网关重启），键可以重新用


@dataclass(frozen=True)
class Claim:
    state: Literal["new", "pending", "done"]  # new 占到了，去调工具；pending 同一个键正在调用；done 已有结果
    result: dict[str, Any] | None = None


def _record(db: Session, agent: str, resident_id: int, tool: str, key: str) -> IdempotencyRecord | None:
    return db.scalar(
        select(IdempotencyRecord).where(
            IdempotencyRecord.agent == agent,
            IdempotencyRecord.resident_id == resident_id,
            IdempotencyRecord.tool == tool,
            IdempotencyRecord.key == key,
        )
    )


def claim_key(db: Session, agent: str, resident_id: int, tool: str, key: str) -> Claim:
    """网关调写类工具前占住幂等键。同一个键已有结果就返回结果，不再调工具。"""
    row = _record(db, agent, resident_id, tool, key)
    now = utcnow()
    if row is not None and (
        row.created_at < now - timedelta(hours=IDEMPOTENCY_TTL_HOURS)
        or (row.result is None and row.created_at < now - PENDING_TIMEOUT)
    ):
        db.delete(row)
        db.commit()
        row = None
    if row is not None:
        return Claim("done", row.result) if row.result is not None else Claim("pending")
    db.add(IdempotencyRecord(agent=agent, resident_id=resident_id, tool=tool, key=key))
    try:
        db.commit()
    except IntegrityError:
        # 两个请求同时拿同一个键来占：唯一约束只让一个占到，另一个按已占住的记录返回
        db.rollback()
        return claim_key(db, agent, resident_id, tool, key)
    return Claim("new")


def finish_key(db: Session, agent: str, resident_id: int, tool: str, key: str, result: dict[str, Any]) -> None:
    """调用成功，存下结果；之后同一个键都返回它。"""
    row = _record(db, agent, resident_id, tool, key)
    if row is None or row.result is not None:
        raise ValueError(f"幂等键 {key} 没有被占住或已经有结果")
    row.result = result
    db.commit()


def release_key(db: Session, agent: str, resident_id: int, tool: str, key: str) -> None:
    """调用失败（工具报错、业务失败），放开这个键：改好参数后用同一个键还能再调。"""
    row = _record(db, agent, resident_id, tool, key)
    if row is not None and row.result is None:
        db.delete(row)
        db.commit()
