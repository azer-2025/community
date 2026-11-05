"""审计与计量的业务逻辑：签发和校验智能体令牌、写审计日志、脱敏（A2-11～A2-14）。"""

import hashlib
import re
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.audit import AgentClient, AuditLog
from ..security import new_agent_token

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


@dataclass(frozen=True)
class AuthResult:
    agent: str = ""  # 认出了是哪个智能体就有名字（停用的也有），认不出为空
    scopes: tuple[str, ...] = ()
    reason: str = ""  # 拒绝原因，空表示通过

    @property
    def ok(self) -> bool:
        return not self.reason


def authenticate(db: Session, token: str) -> AuthResult:
    """网关校验智能体令牌（A2-13）：令牌要存在且没有停用。"""
    if not token:
        return AuthResult(reason="没有带令牌")
    digest = hashlib.sha256(token.encode()).hexdigest()
    client = db.scalar(select(AgentClient).where(AgentClient.token_hash == digest))
    if client is None:
        return AuthResult(reason=f"令牌无效（{token[:10]}…）")
    if not client.enabled:
        return AuthResult(agent=client.name, reason="智能体已停用")
    return AuthResult(agent=client.name, scopes=tuple(filter(None, client.scopes.split(","))))


def write_log(db: Session, **fields: Any) -> AuditLog:
    """写一条审计日志；参数和错误信息先脱敏再入库，原文不落库（A2-12）。"""
    fields["params"] = mask(fields.get("params") or {})
    fields["error"] = mask_text(fields.get("error") or "")
    log = AuditLog(**fields)
    db.add(log)
    db.commit()
    return log
