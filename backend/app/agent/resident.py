"""居民侧智能体入口（D-247）：让居民端的 AI 也走 `run_turn`，提示词只维护 `agents/*/prompt.md` 一份。

背景（2026-12-02 核查）：居民侧的 AI 一直是各服务里 `llm.complete` 单轮直调，提示词散在
`services/*.py` 的 `*_SYSTEM` 和 `routers/*.py` 里；`agents/*/prompt.md` 只有评测脚本在读。
结果是「评测 90% 的那套提示词，居民根本用不到」。

这里给居民侧一个统一入口：加载 agent、带居民令牌连网关、跑一轮 `run_turn`。
居民令牌由调用方的请求头带进来（网关从它解析居民和房屋并注入工具上下文，A2-17）。

**没配网关或网关不通时不抛 5xx**——返回 `None`，调用方退回原来的单轮实现，
保证「智能体化」不会让居民用不了功能。
"""

import logging

import httpx

from .. import config
from .definition import load_agent
from .llm import complete as llm_complete
from .runtime import Reply, run_turn
from .tools import connect_gateway

log = logging.getLogger(__name__)


async def ask_resident(
    agent_key: str,
    question: str,
    *,
    resident_token: str,
    http: httpx.AsyncClient,
) -> Reply | None:
    """用某个智能体回答居民一句话。网关不可用、模型没配时返回 None（调用方走旧路径）。"""
    if not config.DEEPSEEK_API_KEY or not resident_token:
        return None

    async def complete(messages, tools):
        return await llm_complete(http, messages, tools)

    try:
        async with connect_gateway(resident_token=resident_token) as gateway:
            return await run_turn(load_agent(agent_key), [], question, gateway=gateway, complete=complete)
    except Exception as exc:  # noqa: BLE001 - 智能体化失败不能让居民用不了功能，退回单轮实现
        log.warning("居民侧智能体 %s 不可用，退回单轮实现：%s: %s", agent_key, type(exc).__name__, exc)
        return None
