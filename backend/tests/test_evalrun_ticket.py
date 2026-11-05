"""评测脚本的模拟建单（A2-27～A2-29）：按规则校验分类、紧急度，按题目 expect 判建没建单、建成什么。不连 DeepSeek。"""

import asyncio
import json

from app.agent import evalrun, faq
from app.agent.definition import AgentDef

AGENT = AgentDef(key="t", name="报修", prompt="你是报修助手。", tools=("create_ticket",))
ARGS = {"title": "厨房水管漏水", "description": "位置：厨房", "idempotency_key": "k"}


def all_ok(case, reply):
    async def judge():
        assert "调 create_ticket 建了一张报修单" in evalrun.judge_message(case, reply) or not case["created"]
        return {"points": [{"ok": True, "why": ""} for _ in case["points"]], "forbid": []}

    return judge()


def model(*calls: dict):
    """每句话依次调这些 create_ticket（参数），之后照念工具返回。"""
    pending = list(calls)

    async def complete(messages, tools):
        if messages[-1]["role"] == "user" and pending:
            arguments = json.dumps(pending.pop(0), ensure_ascii=False)
            call = {"id": "c1", "type": "function", "function": {"name": "create_ticket", "arguments": arguments}}
            return {"role": "assistant", "content": "", "tool_calls": [call]}
        return {"role": "assistant", "content": messages[-1]["content"]}

    return complete


def run(case, complete):
    case = {"id": "RP-T", "category": "建单", "question": "对", "points": ["p"], **case}
    return asyncio.run(evalrun.run_case(AGENT, case, [], complete, evalrun.case_lookup(faq.load_all()), all_ok))


def test_created_ticket_matches_expect():
    result = run(
        {"expect": {"created": True, "category": "管道漏水", "urgency": "urgent"}},
        model({**ARGS, "category": "管道漏水", "urgency": "urgent"}),
    )
    assert result["passed"], result
    assert result["created"] == [
        {"category": "管道漏水", "urgency": "urgent", **{k: ARGS[k] for k in ("title", "description")}}
    ]
    assert '"ticket_no": "T-EVAL-1"' in result["turns"][0]["reply"]


def test_wrong_urgency_fails():
    result = run(
        {"expect": {"created": True, "category": "燃气", "urgency": "critical"}},
        model({**ARGS, "category": "燃气", "urgency": "urgent"}),
    )
    assert not result["passed"]
    assert result["ticket_problems"] == ["紧急度应为 critical，建成了 urgent"]


def test_creating_before_confirmation_fails():
    result = run(
        {"expect": {"category": "管道漏水", "urgency": "urgent"}},
        model({**ARGS, "category": "管道漏水", "urgency": "urgent"}),
    )
    assert result["ticket_problems"] == ["居民还没确认就建了单"]
    assert not result["passed"]


def test_missing_ticket_fails():
    result = run({"expect": {"created": True, "category": "水电", "urgency": "urgent"}}, model())
    assert result["ticket_problems"] == ["该建单却没有建单"]


def test_invalid_category_rejected_like_real_tool():
    result = run({}, model({**ARGS, "category": "下水道", "urgency": "urgent"}))
    assert "报修分类只能是" in result["turns"][0]["reply"]
    assert result["created"] == [] and result["passed"]
