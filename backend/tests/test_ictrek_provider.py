"""ICTrek-only vision and GLM tools must not invoke the legacy provider."""

import json

import httpx
import pytest

from app import config
from app.agent import llm
from app.ai import client, vision
from app.db import SessionLocal


@pytest.mark.anyio
async def test_ictrek_text_tools_skip_legacy_fields(monkeypatch):
    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "fake")
    monkeypatch.setattr(llm, "DEEPSEEK_BASE_URL", config.ICTREK_BASE_URL)
    monkeypatch.setattr(llm, "DEEPSEEK_MODEL", "glm-5.3/pro")

    def handle(req):
        assert str(req.url) == "https://ai.ictrek.com/v1/chat/completions"
        data = json.loads(req.content)
        assert data["tools"] and "thinking" not in data
        return httpx.Response(200, json={"choices": [{"message": {"tool_calls": [{"id": "fixture"}]}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
        assert "tool_calls" in await llm.complete(
            http, [{"role": "user", "content": "test"}], [{"type": "function", "function": {"name": "probe"}}]
        )


def test_ictrek_vision_uses_selected_model_without_legacy_fallback(monkeypatch):
    monkeypatch.setattr(config, "AI_PROVIDER", "ictrek")
    monkeypatch.setattr(config, "ICTREK_API_KEY", "fake")
    monkeypatch.setattr(config, "ICTREK_VISION_MODEL", "gpt-5.6-terra/fast")
    monkeypatch.setattr(client, "post", lambda *a, **k: pytest.fail("legacy endpoint was called"))

    def handle(req):
        assert str(req.url) == "https://ai.ictrek.com/v1/chat/completions"
        data = json.loads(req.content)
        assert data["model"] == "gpt-5.6-terra/fast"
        assert data["messages"][0]["content"][0]["image_url"]["url"].startswith("data:image/png;base64,")
        return httpx.Response(200, json={"choices": [{"message": {"content": "red"}}]})

    with SessionLocal() as db, httpx.Client(transport=httpx.MockTransport(handle)) as http:
        assert vision.available()
        assert vision.describe_bytes(http, db, b"synthetic", "Name the color").text == "red"
        monkeypatch.setattr(config, "ICTREK_API_KEY", "")
        monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "legacy-stale")
        assert not vision.available()
        with pytest.raises(client.AiError):
            vision.describe_bytes(http, db, b"synthetic", "Name the color")
