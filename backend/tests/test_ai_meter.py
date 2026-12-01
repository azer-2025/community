"""文本模型计量（D-243）：套了 meter 才记账，记 Token、耗时、成败、费用、商户和动作。"""

import asyncio
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.agent import llm
from app.ai import meter
from app.models.ai import AiCall


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    AiCall.__table__.create(engine)
    with Session(engine) as s:
        yield s


def client(reply) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(reply))


def ok_reply(request: httpx.Request) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "choices": [{"message": {"role": "assistant", "content": "好的"}}],
            "usage": {"prompt_tokens": 1200, "completion_tokens": 300},
        },
    )


def test_metered_call_records_tokens_cost_and_who(db, monkeypatch):
    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test")
    merchant = SimpleNamespace(id=7)

    async def run():
        with meter.meter(db, caller="marketing", merchant=merchant, action="marketing.generate") as m:
            async with client(ok_reply) as http:
                message = await llm.complete(http, [{"role": "user", "content": "写个文案"}], [])
        return m, message

    m, message = asyncio.run(run())
    assert message["content"] == "好的"
    (call,) = db.scalars(select(AiCall)).all()
    assert call.capability == "text"
    assert call.ok is True
    assert (call.input_tokens, call.output_tokens) == (1200, 300)
    assert call.cost_yuan == pytest.approx((1200 * 2.0 + 300 * 8.0) / 1_000_000)
    assert call.merchant_id == 7 and call.staff_id is None
    assert call.action == "marketing.generate"
    assert call.request_id == m.request_id and len(call.request_id) == 12
    assert call.elapsed_ms >= 0


def test_without_meter_nothing_is_recorded(db, monkeypatch):
    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test")

    async def run():
        async with client(ok_reply) as http:
            await llm.complete(http, [{"role": "user", "content": "你好"}], [])

    asyncio.run(run())
    assert db.scalars(select(AiCall)).all() == []


def test_failed_call_is_recorded_too(db, monkeypatch):
    """失败的调用也要记：账对不上，运营端只看成功会低估成本。"""
    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test")

    def bad(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "boom"})

    async def run():
        with meter.meter(db, caller="shop", action="shop.ask"):
            async with client(bad) as http:
                await llm.complete(http, [{"role": "user", "content": "在吗"}], [])

    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(run())
    (call,) = db.scalars(select(AiCall)).all()
    assert call.ok is False and "HTTPStatusError" in call.error
    assert call.input_tokens == 0 and call.cost_yuan == 0


def test_two_calls_in_one_action_share_request_id(db, monkeypatch):
    """一次业务动作调两次模型（生成 + 修稿），记两条，但 request_id 相同。"""
    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test")

    async def run():
        with meter.meter(db, caller="marketing", action="marketing.generate"):
            async with client(ok_reply) as http:
                await llm.complete(http, [{"role": "user", "content": "1"}], [])
                await llm.complete(http, [{"role": "user", "content": "2"}], [])

    asyncio.run(run())
    calls = db.scalars(select(AiCall)).all()
    assert len(calls) == 2
    assert calls[0].request_id == calls[1].request_id
