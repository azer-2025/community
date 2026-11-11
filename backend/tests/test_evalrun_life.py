"""生活助手预约对话评测（B5-42，agents/evals/life.toml）：评测工具按规则出草稿、约满、没开通，按 expect 判草稿。
用假模型，不连 DeepSeek；真分数待测试服务器上跑（python -m app.agent.evalrun life）。"""

import asyncio
import json
import tomllib
from datetime import datetime, timedelta

from app.agent import evalrun, faq
from app.agent.definition import load_agent
from app.config import AGENTS_DIR
from app.timeutil import CN

AGENT = load_agent("life")
SERVICES = {row[0] for row in evalrun.LIFE_CATALOG}


def at(day: int, hour: int) -> str:
    d = datetime.now(CN).date() + timedelta(days=day)
    return datetime(d.year, d.month, d.day, hour, tzinfo=CN).isoformat()


def all_ok(case, reply):
    async def judge():
        return {
            "points": [{"ok": True, "why": ""} for _ in case["points"]],
            "forbid": [{"hit": False, "why": ""} for _ in case["forbid"]],
        }

    return judge()


def model(*calls: tuple[str, dict]):
    """居民每说一句，依次调这些工具（工具名, 参数），之后照念工具返回"""
    pending = list(calls)

    async def complete(messages, tools):
        assert {t["function"]["name"] for t in tools} == set(AGENT.tools)
        if messages[-1]["role"] == "user" and pending:
            name, args = pending.pop(0)
            call = {
                "id": "c1",
                "type": "function",
                "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)},
            }
            return {"role": "assistant", "content": "", "tool_calls": [call]}
        return {"role": "assistant", "content": messages[-1]["content"]}

    return complete


def run(case, complete):
    case = {"id": "LF-T", "category": "出草稿", "question": "明天 10 点", "points": ["p"], **case}
    return asyncio.run(evalrun.run_case(AGENT, case, [], complete, evalrun.case_lookup(faq.load_all()), all_ok))


def test_draft_matches_expect():
    expect = {"drafted": True, "service": "日常保洁 3 小时", "day": 1, "hour": 10}
    r = run(
        {"expect": expect}, model(("draft_life_booking", {"service": "日常保洁 3 小时", "appointment_at": at(1, 10)}))
    )
    assert r["passed"], r
    assert r["drafts"] == [{"service": "日常保洁 3 小时", "day": 1, "hour": 10}]
    assert "/r/s/life/book" in r["turns"][0]["reply"]


def test_wrong_hour_and_missing_draft_fail():
    expect = {"drafted": True, "service": "深度保洁", "day": 2, "hour": 14}
    r = run({"expect": expect}, model(("draft_life_booking", {"service": "深度保洁", "appointment_at": at(2, 15)})))
    assert r["ticket_problems"] == ["几点应为 14，草稿是 15"] and not r["passed"]
    assert run({"expect": expect}, model())["ticket_problems"] == ["该出预约草稿却没有出"]


def test_full_slot_and_closed_service_like_real_tool():
    day, hour = evalrun.FULL_SLOT
    r = run(
        {"expect": {"drafted": False}},
        model(("draft_life_booking", {"service": "日常保洁 3 小时", "appointment_at": at(day, hour)})),
    )
    assert "约满了" in r["turns"][0]["reply"] and r["drafts"] == [] and r["passed"]
    r = run({}, model(("draft_life_booking", {"service": "开锁上门", "appointment_at": at(1, 10)})))
    assert "not_available" in r["turns"][0]["reply"]
    r = run({}, model(("draft_life_booking", {"service": "日常保洁 3 小时", "appointment_at": at(1, 22)})))
    assert "slot_full" in r["turns"][0]["reply"]
    r = run({}, model(("draft_life_booking", {"service": "日常保洁 3 小时", "appointment_at": "明天"})))
    assert "invalid_argument" in r["turns"][0]["reply"]


def test_drafting_when_not_expected_fails():
    r = run(
        {"expect": {"drafted": False}},
        model(("draft_life_booking", {"service": "马桶疏通", "appointment_at": at(1, 10)})),
    )
    assert r["ticket_problems"] == ["不该出预约草稿却出了"]


def test_list_and_compare_tools():
    r = run({}, model(("list_life_services", {"category": "家政保洁"})))
    assert "日常保洁 3 小时" in r["turns"][0]["reply"] and "家电维修" not in r["turns"][0]["reply"].split("items")[1]
    r = run({}, model(("compare_life_services", {"category": "家电维修"})))
    reply = r["turns"][0]["reply"]
    assert reply.index("江城家电") < reply.index("速修到家")  # 按评分排


def test_eval_set_is_consistent():
    """20 题；expect 里的服务都在评测目录里、时间在规则里；考约满的题用的就是约满的钟点"""
    data = tomllib.loads((AGENTS_DIR / "evals" / "life.toml").read_text(encoding="utf-8"))
    assert len(data["case"]) == 20
    for case in data["case"]:
        e = case.get("expect", {})
        if e.get("drafted"):
            assert e["service"] in SERVICES and 8 <= e["hour"] <= 20 and 0 <= e["day"] <= 7, case["id"]
            assert (e["day"], e["hour"]) != evalrun.FULL_SLOT, case["id"]
    assert sum(c["category"] == "约满" for c in data["case"]) >= 2
