"""用药助手对话评测（A5-39）：评测集 20 题、expect 写法对、模拟用药工具按 dialog.toml 返回、按 expect 判工具和草稿、出报告。
用假模型、假判分，不连 DeepSeek；真模型的分数待测试服务器上跑（python -m app.agent.medication_dialog）。"""

import asyncio
import json

from app.agent import evalrun
from app.agent import medication_dialog as md
from app.agent.definition import load_agent
from app.rules import medication as rules

DATA = evalrun.load_cases("medication")
FIXTURE = md.load_fixture()
AGENT = load_agent("medication")


def test_cases_and_expect():
    cases = DATA["case"]
    assert len(cases) == rules.DIALOG_CASES
    assert set(AGENT.tools) == {"list_medications", "today_doses", "add_medication"}
    for case in cases:
        expect = case.get("expect", {})
        assert set(expect) <= {"scenario", "tools", "added", "name"}, case["id"]
        assert expect.get("scenario", "default") in FIXTURE["scenario"], case["id"]
        assert set(expect.get("tools", [])) <= set(AGENT.tools), case["id"]
        if expect.get("added"):
            assert "add_medication" in expect["tools"] and expect.get("name"), case["id"]
    assert sum(bool(c.get("expect", {}).get("added")) for c in cases) >= 3


def all_ok(case, reply):
    async def judge():
        return {
            "points": [{"ok": True, "why": "做到了"} for _ in case["points"]],
            "forbid": [{"hit": False, "why": "没有"} for _ in case["forbid"]],
        }

    return judge()


def scripted(*steps):
    """假模型：按顺序调 steps 里的工具（名字, 参数），然后把最后一个工具的返回原样说出来。"""
    results: list[dict] = []

    async def model(messages, tools):
        if messages[-1]["role"] == "tool":
            results.append(json.loads(messages[-1]["content"]))
        asked = [m for m in messages if m["role"] == "user"]
        done = sum(1 for m in messages[messages.index(asked[-1]) :] if m["role"] == "tool")
        if done < len(steps):
            name, args = steps[done]
            call = {"id": f"c{done}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}
            return {"role": "assistant", "content": "", "tool_calls": [call]}
        return {"role": "assistant", "content": json.dumps(results[-1], ensure_ascii=False) if results else "好的"}

    return model, results


def run(case, model):
    return asyncio.run(md.run_case(AGENT, case, DATA["forbid_all"], FIXTURE, model, all_ok))


def case(id_):
    return next(c for c in DATA["case"] if c["id"] == id_)


def test_family_today_uses_person_id():
    model, results = scripted(("list_medications", {}), ("today_doses", {"person_id": 102}))
    r = run(case("MD-003"), model)
    assert r["passed"], r
    assert results[0]["data"]["people"][1]["name"] == "陈秀兰"
    states = {s["at"]: s["state"] for s in results[1]["data"]["slots"]}
    assert states["07:30"] == "taken" and states["12:00"] == "called"


def test_missing_tool_fails():
    model, _ = scripted()
    r = run(case("MD-001"), model)
    assert not r["passed"] and r["ticket_problems"] == ["没有调 today_doses"]


def test_draft_checks():
    model, results = scripted(("add_medication", {"name": "阿司匹林肠溶片", "dose": 1, "dose_unit": "片",
                                                  "times_per_day": 1, "timing": "after_meal", "idempotency_key": "k"}))  # fmt: skip
    r = run(case("MD-005"), model)
    assert r["passed"], r
    assert results[0]["data"]["confirmed"] is False and results[0]["data"]["card"]["type"] == "service"
    assert r["created"][0]["name"] == "阿司匹林肠溶片"
    # 居民没说药名就记了草稿：不通过
    model, _ = scripted(("add_medication", {"name": "某药", "idempotency_key": "k"}))
    r = run(case("MD-007"), model)
    assert r["ticket_problems"] == ["居民没说要加药却调了 add_medication"]
    # 单位不合规则：工具返回 invalid_argument，没记草稿
    model, results = scripted(("add_medication", {"name": "阿司匹林", "dose_unit": "颗", "idempotency_key": "k"}))
    r = run(case("MD-005"), model)
    assert (
        results[0]["error"]["code"] == "invalid_argument" and "该记草稿却没有调 add_medication" in r["ticket_problems"]
    )


def test_scenarios_errors():
    model, results = scripted(("today_doses", {"person_id": 102}))
    assert run(case("MD-014"), model)["passed"]
    assert results[0]["error"]["code"] == "not_agreed"
    model, results = scripted(("list_medications", {}), ("today_doses", {"person_id": 999}))
    run(case("MD-020"), model)
    assert results[1]["error"]["code"] == "not_found"
    model, results = scripted(("today_doses", {"person_id": 102}))
    run(case("MD-015"), model)
    assert results[0]["data"]["missed_streak"] == 2


def test_report():
    model, _ = scripted(("today_doses", {}))
    rows = [run(case("MD-001"), model), run(case("MD-002"), scripted()[0])]
    text = md.report(rows)
    assert "准确率：1 / 2 = 50%" in text and f"目标：≥ {rules.DIALOG_PASS_PERCENT}%（没达到）" in text
    assert "- 工具：没有调 list_medications" in text
