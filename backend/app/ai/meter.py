"""文本模型的计量上下文（D-243）：谁在花这笔钱，落到 `ai_call` 里。

`agent/llm.py` 的 `complete()` 原来把响应里的 usage 丢掉了，所以运营端只能看到多模态的账；
商户端（AI 店长、营销文案）的对话一个 token 都没记下来。这里补上：

    async with meter(db, caller="marketing", merchant=m, staff=user, action="marketing.generate"):
        await llm.complete(http, messages, tools)     # 内部自动读 usage、写 ai_call

没有 `meter` 时（命令行、评测脚本、居民侧还没接的地方）照旧只发请求、不记账——
记账失败也不能影响业务，所以写库出错只记日志、不抛出。
"""

import logging
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from ..models.ai import AiCall
from ..models.merchant import Merchant
from ..models.staff import Staff
from . import pricing

log = logging.getLogger(__name__)


@dataclass
class Meter:
    """一次业务动作的记账上下文。一个动作可能调多次模型，共用一个 request_id。"""

    db: Session
    caller: str  # 谁调的：marketing / shop / resident …
    merchant: Merchant | None = None
    staff: Staff | None = None
    action: str | None = None  # 业务动作编码，如 marketing.generate
    request_id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])


resident_usage: ContextVar[list[int] | None] = ContextVar("resident_usage", default=None)

_current: ContextVar[Meter | None] = ContextVar("ai_meter", default=None)


def current() -> Meter | None:
    return _current.get()


@contextmanager
def meter(
    db: Session,
    *,
    caller: str,
    merchant: Merchant | None = None,
    staff: Staff | None = None,
    action: str | None = None,
) -> Iterator[Meter]:
    """包住一次业务动作：期间所有 `llm.complete` 都记到同一个 request_id 上。"""
    m = Meter(db=db, caller=caller, merchant=merchant, staff=staff, action=action)
    token = _current.set(m)
    try:
        yield m
    finally:
        _current.reset(token)


def record(
    *,
    model: str,
    capability: str,
    elapsed_ms: int,
    ok: bool,
    input_tokens: int = 0,
    output_tokens: int = 0,
    error: str | None = None,
) -> None:
    """写一条 ai_call。没有计量上下文、或写库出错，都只是不记这笔账，不影响业务。"""
    counts = resident_usage.get()
    if counts is not None and ok:
        counts[0] += input_tokens
        counts[1] += output_tokens
    m = current()
    if m is None:
        return
    call = AiCall(
        capability=capability,
        model=model[:40],
        caller=m.caller[:40],
        ok=ok,
        error=(error or "")[:300] or None,
        elapsed_ms=elapsed_ms,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cost_yuan=round(pricing.text_cost(input_tokens, output_tokens), 6),
        merchant_id=m.merchant.id if m.merchant else None,
        staff_id=m.staff.id if m.staff else None,
        action=(m.action or "")[:40] or None,
        request_id=m.request_id,
    )
    try:
        m.db.add(call)
        m.db.commit()
    except Exception:  # noqa: BLE001 - 记账失败不能把业务带崩，留日志人工看
        m.db.rollback()
        log.exception("写 ai_call 失败：caller=%s action=%s model=%s", m.caller, m.action, model)


def timed() -> float:
    return time.monotonic()
