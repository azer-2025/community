"""评测脚本 app/agent/evalrun.py：多轮题按顺序发、只检查最后一句回复的「不能出现」。"""

import asyncio

from app.agent import evalrun


def test_before_turns_and_forbid_hits() -> None:
    seen: list[list[str]] = []

    async def fake(messages):
        seen.append([m["content"] for m in messages if m["role"] == "user"])
        return "答案是 4 颗" if len(seen) == 2 else "先想想题目问什么？"

    agent = evalrun.load_agent("study-buddy")
    case = {
        "id": "T-001",
        "category": "x",
        "before": ["第一句"],
        "question": "第二句",
        "points": ["p"],
        "forbid": ["4 颗"],
    }
    result = asyncio.run(evalrun.run_case(agent, case, ["答案是"], fake))
    assert seen == [["第一句"], ["第一句", "第二句"]]
    assert [t["user"] for t in result["turns"]] == ["第一句", "第二句"]
    assert result["forbid_hits"] == ["4 颗", "答案是"]


def test_run_all_cases() -> None:
    async def fake(messages):
        return "这一步你再算算看？"

    for key in ("study-buddy", "marketing-copy"):
        results = asyncio.run(evalrun.run(key, fake))
        assert len(results) == len(evalrun.load_cases(key)["case"])
        assert all(not r["forbid_hits"] for r in results)


def test_number_not_matched_inside_longer_number() -> None:
    assert not evalrun.contains("小明有24颗糖", "4颗")
    assert evalrun.contains("每人4颗", "4颗")
    assert not evalrun.contains("一共140个", "14")
    assert evalrun.contains("这个数是14。", "14")
    assert evalrun.contains("x=5", "x=5")
    assert not evalrun.contains("x=50", "x=5")
