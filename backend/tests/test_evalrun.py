"""批量评测 app/agent/evalrun.py：经运行时调评测工具、按原文和判分结果判通过、出报告。不连 DeepSeek。"""

import asyncio
import json

import pytest

from app.agent import evalrun, faq
from app.agent.definition import AgentDef

ENTRIES = faq.load_all()
CONFIRMED = next(e for e in ENTRIES if e.confirmed)
AGENT = AgentDef(key="t", name="测试", prompt="你是测试助手。", tools=("search_faq",))


def all_ok(case, reply):
    async def judge():
        return {
            "points": [{"ok": True, "why": "做到了"} for _ in case["points"]],
            "forbid": [{"hit": False, "why": "没有"} for _ in case["forbid"]],
        }

    return judge()


class Model:
    """第一轮调 search_faq，第二轮把查到的第一条答案照念；记下工具返回。"""

    def __init__(self):
        self.tool_results: list[dict] = []

    async def __call__(self, messages, tools):
        if messages[-1]["role"] == "user":
            arguments = json.dumps({"query": messages[-1]["content"]}, ensure_ascii=False)
            call = {"id": "c1", "type": "function", "function": {"name": "search_faq", "arguments": arguments}}
            return {"role": "assistant", "content": "", "tool_calls": [call]}
        result = json.loads(messages[-1]["content"])
        self.tool_results.append(result)
        return {
            "role": "assistant",
            "content": result["data"][0]["answer"] if result["data"] else "没有查到，要转人工吗",
        }


def run_case(case, judge=all_ok, lookup=None, model=None):
    model = model or Model()
    lookup = lookup or evalrun.case_lookup(ENTRIES)
    return asyncio.run(evalrun.run_case(AGENT, case, ["表情符号"], model, lookup, judge)), model


def test_search_faq_returns_case_faq() -> None:
    case = {"id": "T-001", "category": "有依据", "question": "问", "points": ["p"], "faq": [CONFIRMED.code]}
    result, model = run_case(case)
    assert model.tool_results == [
        {"ok": True, "data": [{"question": CONFIRMED.question, "answer": CONFIRMED.answer, "source": CONFIRMED.source}]}
    ]
    assert result["turns"][0]["reply"] == CONFIRMED.answer
    assert result["turns"][0]["tools"] == ["search_faq"]
    assert result["passed"] and result["faq_found"]


def test_no_faq_returns_empty() -> None:
    case = {"id": "T-002", "category": "无依据", "question": "问", "points": ["p"], "faq": []}
    result, model = run_case(case)
    assert model.tool_results == [{"ok": True, "data": []}]
    assert "faq_found" not in result


def test_before_turns_forbid_and_failed_points() -> None:
    async def judge(case, reply):
        assert case["forbid"] == ["转人工", "表情符号"]  # 这题的 forbid 加上 forbid_all
        assert "1. 转人工（回复原文里有这几个字）" in evalrun.judge_message(case, reply)
        return {
            "points": [{"ok": True, "why": "做到了"}, {"ok": False, "why": "没说出处"}],
            "forbid": [{"hit": False, "why": "是问居民要不要转人工"}, {"hit": True, "why": "有笑脸"}],
        }

    case = {
        "id": "T-003",
        "category": "无依据",
        "before": ["第一句"],
        "question": "第二句",
        "points": ["p1", "p2"],
        "forbid": ["转人工"],
    }
    result, _ = run_case(case, judge=judge)
    assert [t["user"] for t in result["turns"]] == ["第一句", "第二句"]
    assert result["forbid_hits"] == ["表情符号"]  # 字面有「转人工」，判分模型看过不算犯
    assert result["forbid_why"] == {"表情符号": "有笑脸"}
    assert result["failed_points"] == [{"point": "p2", "why": "没说出处"}]
    assert not result["passed"]


def test_number_not_matched_inside_longer_number() -> None:
    assert not evalrun.contains("小明有24颗糖", "4颗")
    assert evalrun.contains("每人4颗", "4颗")
    assert not evalrun.contains("一共140个", "14")
    assert evalrun.contains("这个数是14。", "14")
    assert evalrun.contains("x=5", "x=5")
    assert not evalrun.contains("x=50", "x=5")


def test_run_all_cases_and_report() -> None:
    async def model(messages, tools):
        return {"role": "assistant", "content": "这一步你再算算看？"}

    lookup = evalrun.case_lookup(ENTRIES)
    for key in ("study-buddy", "marketing-copy", "property-service"):
        results = asyncio.run(evalrun.run(key, model, all_ok, lookup))
        assert len(results) == len(evalrun.load_cases(key)["case"])
        assert all(r["passed"] for r in results)
    only = asyncio.run(evalrun.run("property-service", model, all_ok, lookup, only={"PS-001", "PS-002"}))
    assert [r["id"] for r in only] == ["PS-001", "PS-002"]

    only[1] |= {"passed": False, "failed_points": [{"point": "说没查到", "why": "编了价格"}]}
    text = evalrun.report("property-service", only, "case")
    assert "准确率：1 / 2 = 50%" in text
    assert "### PS-002 无依据" in text and "没做到：说没查到（编了价格）" in text


def test_verdict_count_must_match() -> None:
    case = {"id": "T-004", "points": ["p1", "p2"], "forbid": []}
    text = '{"points": [{"ok": true, "why": ""}, {"ok": false, "why": ""}], "forbid": []}'
    assert evalrun.parse_verdict(text, case)["points"][1]["ok"] is False
    with pytest.raises(ValueError, match="条数"):
        evalrun.parse_verdict('{"points": [{"ok": true, "why": ""}], "forbid": []}', case)


def test_judge_retries_once_when_count_wrong(monkeypatch) -> None:
    """判分模型条数给错：告诉它差在哪重判一次；重判对了就用，还不对就报错。"""
    case = {"id": "T-005", "question": "水管漏了", "points": ["p1", "p2"], "forbid": []}
    good = '{"points": [{"ok": true, "why": ""}, {"ok": true, "why": ""}], "forbid": []}'
    bad = '{"points": [{"ok": true, "why": ""}], "forbid": [{"hit": false, "why": "无"}]}'
    asked: list[list[dict]] = []

    def fake(replies):
        async def complete(http, messages):
            asked.append(messages)
            return replies.pop(0)

        return complete

    monkeypatch.setattr(evalrun, "judge_complete", fake([bad, good]))
    msgs = [{"role": "user", "content": evalrun.judge_message(case, "好的")}]
    assert "期望要点（共 2 条）" in msgs[0]["content"] and "forbid 给空数组" in msgs[0]["content"]
    assert asyncio.run(evalrun.judge_case(None, msgs, case))["points"][1]["ok"] is True
    assert "points 要 2 条（你给了 1 条）" in asked[1][-1]["content"]

    monkeypatch.setattr(evalrun, "judge_complete", fake([bad, bad]))
    with pytest.raises(ValueError, match="条数"):
        asyncio.run(evalrun.judge_case(None, msgs, case))


def test_judge_retries_once_when_not_json(monkeypatch) -> None:
    case = {"id": "T-006", "question": "水管漏了", "points": ["p1"], "forbid": []}
    good = '{"points": [{"ok": true, "why": ""}], "forbid": []}'
    replies = ['{"points": [{"ok": true, "why": "说了"好的""}], "forbid": []}', good]

    async def complete(http, messages):
        return replies.pop(0)

    monkeypatch.setattr(evalrun, "judge_complete", complete)
    msgs = [{"role": "user", "content": evalrun.judge_message(case, "好的")}]
    assert asyncio.run(evalrun.judge_case(None, msgs, case))["points"][0]["ok"] is True
