"""周边好店实时事件（docs/rules/shop.md「实时同步」）。

商户端、居民端的页面通过 SSE 订阅；事件只带类型、门店编号和时间，客户端收到后重新拉取自己有权限的接口。
进程内广播：测试服务器是单 uvicorn 进程；以后多进程部署要换成共享总线（Redis 等）。
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import threading
from collections.abc import Iterable
from dataclasses import dataclass

from fastapi import Request
from fastapi.responses import StreamingResponse

from ..rules.shop import LIVE_KINDS
from ..timeutil import iso, utcnow

PING_SECONDS = 15
MAX_CONNECTION_SECONDS = 30 * 60
QUEUE_SIZE = 64
SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


@dataclass(eq=False)
class Subscriber:
    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue[dict[str, object]]
    store_ids: frozenset[int] | None


_lock = threading.Lock()
_subscribers: set[Subscriber] = set()


def subscribe(store_ids: Iterable[int] | None = None) -> Subscriber:
    """开始一条 SSE 连接；store_ids 为空表示所有门店（居民端），否则只收这些门店（店员/店长）。"""
    loop = asyncio.get_running_loop()
    sub = Subscriber(
        loop=loop,
        queue=asyncio.Queue(maxsize=QUEUE_SIZE),
        store_ids=frozenset(store_ids) if store_ids is not None else None,
    )
    with _lock:
        _subscribers.add(sub)
    return sub


def unsubscribe(sub: Subscriber) -> None:
    with _lock:
        _subscribers.discard(sub)


def publish(kind: str, store_id: int) -> None:
    """业务提交成功后调用；不在事件里放订单、居民、评价内容。"""
    if kind not in LIVE_KINDS:
        raise ValueError(f"不认识的事件类型：{kind}")
    event = {"kind": kind, "store_id": store_id, "at": iso(utcnow())}
    with _lock:
        subscribers = list(_subscribers)
    for sub in subscribers:
        if sub.store_ids is not None and store_id not in sub.store_ids:
            continue
        if sub.loop.is_closed():
            continue
        try:
            sub.loop.call_soon_threadsafe(_put, sub.queue, event)
        except RuntimeError:
            # 连接刚好断了，下一次拉取会补上
            continue


def _put(queue: asyncio.Queue[dict[str, object]], event: dict[str, object]) -> None:
    with contextlib.suppress(asyncio.QueueFull):
        # 慢客户端丢一个事件没关系，后面的变化还会触发重新拉取
        queue.put_nowait(event)


async def event_stream(request: Request, store_ids: Iterable[int] | None = None):
    sub = subscribe(store_ids)
    loop = sub.loop
    deadline = loop.time() + MAX_CONNECTION_SECONDS
    try:
        yield "retry: 3000\n\n"
        yield ": connected\n\n"
        while loop.time() < deadline:
            if await request.is_disconnected():
                break
            try:
                event = await asyncio.wait_for(sub.queue.get(), timeout=PING_SECONDS)
            except TimeoutError:
                yield ": ping\n\n"
            else:
                yield f"data: {json.dumps(event, ensure_ascii=False, separators=(',', ':'))}\n\n"
    finally:
        unsubscribe(sub)


def stream_response(request: Request, store_ids: Iterable[int] | None = None) -> StreamingResponse:
    return StreamingResponse(
        event_stream(request, store_ids),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )
