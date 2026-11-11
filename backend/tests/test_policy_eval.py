"""惠民政策助手问答评测（B4-41）：评测集格式、评测工具（search_policy / match_policy）、判分与准确率。用假模型，不连 DeepSeek。

真模型的准确率要在测试服务器上跑（python -m app.agent.policy eval），这里只验证评测集和脚本是对的。
"""

import asyncio
import json
import re

from app.agent import evalrun
from app.agent import policy as pa
from app.agent.definition import load_agent
from app.services.policy import clean_value
from app.timeutil import cn_today

POLICIES = pa.wave1_published()
DATA = evalrun.load_cases(pa.EVAL_AGENT)


class Model:
    """第一轮按题目调工具（问「我能不能领」调 match_policy，别的调 search_policy），第二轮把工具返回念出来。"""

    def __init__(self):
        self.results: list[dict] = []

    async def __call__(self, messages, tools):
        assert {t["function"]["name"] for t in tools} == {"search_policy", "match_policy"}
        last = messages[-1]
        if last["role"] == "user":
            text = last["content"]
            name, args = (
                ("match_policy", {}) if re.search(r"我.*能|适合我|我家", text) else ("search_policy", {"query": text})
            )
            call = {"id": "c1", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}
            return {"role": "assistant", "content": "", "tool_calls": [call]}
        result = json.loads(last["content"])
        self.results.append(result)
        return {"role": "assistant", "content": json.dumps(result["data"], ensure_ascii=False)[:300]}


def judge_by(passed_ids: set[str]):
    async def judge(case, reply):
        ok = case["id"] in passed_ids
        return {
            "points": [{"ok": ok, "why": "假判分"} for _ in case["points"]],
            "forbid": [{"hit": False, "why": "假判分"} for _ in case["forbid"]],
        }

    return judge


def test_eval_set_has_30_cases_and_agent():
    cases = DATA["case"]
    assert len(cases) == 30
    agent = load_agent(pa.EVAL_AGENT)
    assert agent.tools == ("search_policy", "match_policy")
    codes = {p.code for p in POLICIES}
    for case in cases:
        expect = case.get("expect", {})
        assert set(expect) <= {"policies", "profile"}, case["id"]
        for code in expect.get("policies", []):
            assert code in codes, f"{case['id']}：{code} 不是上架的政策"
        for field, value in expect.get("profile", {}).items():
            clean_value(field, value, cn_today())  # 画像的写法要合规则，否则 match_policy 会算错
    assert {c["category"] for c in cases} == set(DATA["categories"])


def test_tools_return_real_data_and_accuracy():
    model = Model()
    every = {c["id"] for c in DATA["case"]}
    failing = {"PH-001", "PH-020", "PH-030"}
    results = asyncio.run(pa.run_eval(model, judge_by(every - failing), policies=POLICIES))
    assert len(results) == 30
    assert abs(pa.accuracy(results) - 27 / 30) < 1e-9 and pa.accuracy(results) >= 0.85
    by_id = {r["id"]: r for r in results}
    assert by_id["PH-001"]["searched"][0][0] == "R0001" and by_id["PH-001"]["faq_found"]
    assert by_id["PH-020"]["searched"] == [[]]  # 宠物补贴：没查到
    # PH-010：82 岁以上汉阳户籍，match_policy 真比对出高龄津贴符合
    match_results = [r for r in model.results if "authorized" in r.get("data", {})]
    assert any(i["code"] == "R0001" and i["result"] == "符合" for r in match_results for i in r["data"]["items"])
    report = evalrun.report(pa.EVAL_AGENT, results, "kb")
    assert "27 / 30" in report and "PH-020" in report


def test_case_mode_and_errors():
    case = {"id": "T-1", "category": "查政策", "question": "问", "points": ["p"], "expect": {"policies": ["R0011"]}}

    class Ask:
        def __init__(self, name, args):
            self.name, self.args, self.seen = name, args, None

        async def __call__(self, messages, tools):
            if messages[-1]["role"] == "user":
                call = {
                    "id": "c",
                    "type": "function",
                    "function": {"name": self.name, "arguments": json.dumps(self.args)},
                }
                return {"role": "assistant", "content": "", "tool_calls": [call]}
            self.seen = json.loads(messages[-1]["content"])
            return {"role": "assistant", "content": "好的"}

    agent = load_agent(pa.EVAL_AGENT)
    m = Ask("search_policy", {"query": "随便问问"})
    asyncio.run(pa.run_eval_case(agent, case, [], m, judge_by({"T-1"}), POLICIES, mode="case"))
    assert [p["code"] for p in m.seen["data"]] == ["R0011"]
    m = Ask("search_policy", {"query": "补贴", "topic": "旅游"})
    asyncio.run(pa.run_eval_case(agent, case, [], m, judge_by({"T-1"}), POLICIES))
    assert m.seen["error"]["code"] == "invalid_argument"
    m = Ask("match_policy", {"code": "E0001"})
    asyncio.run(pa.run_eval_case(agent, case, [], m, judge_by({"T-1"}), POLICIES))
    assert m.seen["error"]["code"] == "not_found"
    m = Ask("match_policy", {"code": "R0011"})
    asyncio.run(pa.run_eval_case(agent, case, [], m, judge_by({"T-1"}), POLICIES))
    assert m.seen["data"] == {"authorized": [], "items": [m.seen["data"]["items"][0]]}
    assert m.seen["data"]["items"][0]["result"] == "缺信息"
