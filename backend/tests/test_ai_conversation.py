import httpx
import pytest
from points_kit import ConfirmingClient as TestClient

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.routers import ai_conversation as router
from app.security import create_resident_token
from app.services import ai_conversation as service


@pytest.fixture
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="AI会话测试楼")
        db.add(building)
        db.flush()
        first, second = House(building=building, unit="1", room="0301"), House(building=building, unit="1", room="0302")
        owner = Resident(house=first, name="会话业主", phone="1981070001", relation="业主", activated=True)
        neighbor = Resident(house=second, name="邻居", phone="1981070002", relation="业主", activated=True)
        db.add_all([first, second, owner, neighbor])
        db.commit()
        for row in (owner, neighbor):
            db.refresh(row)
        db.expunge_all()
        return {"owner": owner, "neighbor": neighbor}


def auth(row: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(row.id, row.house_id)}"}


def test_conversations_isolated_and_multiturn(c, people, monkeypatch):
    h = auth(people["owner"])
    created = c.post("/api/ai/conversations", json={}, headers=h)
    assert created.status_code == 201
    conversation = created.json()
    assert conversation["title"] == "新会话"
    url = f"/api/ai/conversations/{conversation['id']}"
    calls: list[list[dict[str, str]]] = []

    async def fake(messages):
        calls.append(messages)
        return {
            "content": f"第{len(calls)}次回答",
            "usage": {"input_tokens": 20, "output_tokens": 8},
            "elapsed_ms": 50,
        }

    monkeypatch.setattr(router, "_complete", fake)
    first = c.post(f"{url}/messages", json={"text": "帮我整理周末安排"}, headers=h)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["conversation"]["title"] == "帮我整理周末安排"
    assert body["user"]["role"] == "user" and body["assistant"]["content"] == "第1次回答"
    second = c.post(f"{url}/messages", json={"text": "再加一个买菜时间"}, headers=h)
    assert second.status_code == 200, second.text
    assert [message["role"] for message in calls[1]] == ["user", "assistant", "user"]
    assert calls[1][0]["content"] == "帮我整理周末安排"
    assert calls[1][1]["content"] == "第1次回答"
    detail = c.get(url, headers=h).json()
    assert [message["role"] for message in detail["messages"]] == ["user", "assistant", "user", "assistant"]
    listed = c.get("/api/ai/conversations", headers=h).json()["items"]
    assert [item["id"] for item in listed] == [conversation["id"]]

    other = auth(people["neighbor"])
    assert c.get(url, headers=other).status_code == 404
    assert c.post(f"{url}/messages", json={"text": "偷看"}, headers=other).status_code == 404
    assert c.delete(url, headers=other).status_code == 404
    assert c.delete(url, headers=h).status_code == 204
    assert c.get(url, headers=h).status_code == 404


def test_failed_message_is_not_saved_and_can_retry(c, people, monkeypatch):
    h = auth(people["owner"])
    conversation = c.post("/api/ai/conversations", json={}, headers=h).json()
    url = f"/api/ai/conversations/{conversation['id']}"

    async def unavailable(messages):
        raise service.UpstreamError("AI 服务忙，请稍后重试", status=429)

    monkeypatch.setattr(router, "_complete", unavailable)
    failed = c.post(f"{url}/messages", json={"text": "请继续"}, headers=h)
    assert failed.status_code == 429
    detail = c.get(url, headers=h).json()
    assert detail["messages"] == [] and detail["conversation"]["title"] == "新会话"

    async def recovered(messages):
        assert messages == [{"role": "user", "content": "请继续"}]
        return {"content": "这次成功了", "usage": {"input_tokens": 10, "output_tokens": 5}, "elapsed_ms": 8}

    monkeypatch.setattr(router, "_complete", recovered)
    retried = c.post(f"{url}/messages", json={"text": "请继续"}, headers=h)
    assert retried.status_code == 200
    detail = c.get(url, headers=h).json()
    assert [message["role"] for message in detail["messages"]] == ["user", "assistant"]


def test_ictrek_responses_protocol(monkeypatch):
    monkeypatch.setattr(config, "ICTREK_API_KEY", "test-key")
    monkeypatch.setattr(config, "ICTREK_BASE_URL", "https://ictrek.test/v1")
    monkeypatch.setattr(config, "ICTREK_MODEL", "glm-test/pro")
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["authorization"] = request.headers["authorization"]
        seen["body"] = __import__("json").loads(request.content)
        return httpx.Response(
            200,
            json={
                "output": [
                    {"type": "reasoning", "summary": [{"type": "summary_text", "text": "内部推理"}]},
                    {
                        "type": "message",
                        "role": "assistant",
                        "content": [{"type": "output_text", "text": "真实回答"}],
                    },
                ],
                "usage": {"input_tokens": 31, "output_tokens": 9},
            },
        )

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await service.complete(client, [{"role": "user", "content": "你好"}])

    import asyncio

    result = asyncio.run(run())
    assert result["content"] == "真实回答"
    assert result["usage"] == {"input_tokens": 31, "output_tokens": 9}
    assert seen["url"] == "https://ictrek.test/v1/responses"
    assert seen["authorization"] == "Bearer test-key"
    assert seen["body"]["model"] == "glm-test/pro"
    assert seen["body"]["input"][0]["content"][0]["text"] == "你好"
    assert "居民" in seen["body"]["instructions"]


def test_ictrek_connection_failure_falls_back_to_dashscope(monkeypatch):
    monkeypatch.setattr(config, "ICTREK_API_KEY", "ictrek-key")
    monkeypatch.setattr(config, "ICTREK_BASE_URL", "https://ictrek.test/v1")
    monkeypatch.setattr(config, "ICTREK_MODEL", "glm-test/pro")
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "dashscope-key")
    monkeypatch.setattr(config, "DASHSCOPE_BASE_URL", "https://dashscope.test")
    monkeypatch.setattr(config, "DASHSCOPE_TEXT_MODEL", "qwen-test")
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "ictrek.test":
            raise httpx.ConnectTimeout("连接失败", request=request)
        seen["url"] = str(request.url)
        seen["authorization"] = request.headers["authorization"]
        seen["body"] = __import__("json").loads(request.content)
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"role": "assistant", "content": "百炼真实回答"}}],
                "usage": {"prompt_tokens": 12, "completion_tokens": 7},
            },
        )

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await service.complete(client, [{"role": "user", "content": "你好"}])

    import asyncio

    result = asyncio.run(run())
    assert result["content"] == "百炼真实回答"
    assert result["model"] == "qwen-test"
    assert result["usage"] == {"input_tokens": 12, "output_tokens": 7}
    assert seen["url"] == "https://dashscope.test/compatible-mode/v1/chat/completions"
    assert seen["authorization"] == "Bearer dashscope-key"
    assert seen["body"]["model"] == "qwen-test"
    assert seen["body"]["messages"][-1] == {"role": "user", "content": "你好"}
