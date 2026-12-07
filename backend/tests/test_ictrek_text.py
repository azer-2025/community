import asyncio
import json

import httpx

from app.agent import llm


def test_text_model_uses_ictrek_chat_tools(monkeypatch):
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["authorization"] = request.headers["authorization"]
        seen["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": "",
                            "tool_calls": [
                                {
                                    "id": "call-1",
                                    "type": "function",
                                    "function": {"name": "echo", "arguments": '{"text":"ok"}'},
                                }
                            ],
                        }
                    }
                ],
                "usage": {"prompt_tokens": 20, "completion_tokens": 8},
            },
        )

    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test-ictrek-key")
    monkeypatch.setattr(llm, "DEEPSEEK_BASE_URL", "https://ictrek.test/v1")
    monkeypatch.setattr(llm, "DEEPSEEK_MODEL", "glm-test/pro")

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            return await llm.complete(
                http,
                [{"role": "user", "content": "test"}],
                [
                    {
                        "type": "function",
                        "function": {
                            "name": "echo",
                            "parameters": {"type": "object", "properties": {}},
                        },
                    }
                ],
            )

    message = asyncio.run(run())
    assert message["tool_calls"][0]["function"]["name"] == "echo"
    assert seen["url"] == "https://ictrek.test/v1/chat/completions"
    assert seen["authorization"] == "Bearer test-ictrek-key"
    assert seen["body"]["model"] == "glm-test/pro"
    assert "thinking" not in seen["body"]
