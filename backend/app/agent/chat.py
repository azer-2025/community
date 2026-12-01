"""本机调试智能体（A2-22）：命令行直接对话，打印每一步的模型调用、工具调用和耗时。

先启动中台、业务 MCP 和网关（见 mcp/README.md），签一个智能体令牌设成 MCP_GATEWAY_TOKEN，推理模型按 .env.example 设好 AI_API_KEY，
然后在 backend/ 下：

    python -m app.agent.chat hello-test --tools          # 只列出智能体能用的工具（经网关），检查令牌和 agent.toml 配对了
    python -m app.agent.chat hello-test                  # 多轮对话，空行或 Ctrl+C 退出
    python -m app.agent.chat hello-test "现在几点"        # 只问一句
    python -m app.agent.chat hello-test --resident 3     # 以 3 号居民的身份对话：工具从上下文拿到的就是这位居民和他的房屋

`--resident` 用本机中台的 SECRET_KEY 给这位居民签一个居民会话令牌（和居民端登录后拿到的一样），
所以网关要连的是本机这个中台；连测试服务器的网关时用不了。
"""

import argparse
import asyncio
import sys
from time import perf_counter
from typing import Any

import httpx

from . import llm
from .definition import load_agent
from .runtime import ToolCall, model_tools, run_turn
from .tools import connect_gateway

MAX_SHOWN = 300  # 工具参数、结果太长时只打印前这么多字


def short(text: str) -> str:
    return text if len(text) <= MAX_SHOWN else f"{text[:MAX_SHOWN]}…（共 {len(text)} 字）"


def seconds(ms: float) -> str:
    return f"{ms / 1000:.1f}s" if ms >= 1000 else f"{round(ms)}ms"


def resident_token(resident_id: int) -> str:
    """给本机库里的居民签一个居民会话令牌（A2-17 的身份来源）。"""
    from ..db import SessionLocal
    from ..models.houses import Resident
    from ..security import create_resident_token

    with SessionLocal() as db:
        resident = db.get(Resident, resident_id)
        if resident is None:
            raise SystemExit(f"本机库里没有 {resident_id} 号居民")
        print(f"以居民 {resident.name}（{resident_id} 号，{resident.house.label}）的身份对话")
        return create_resident_token(resident.id, resident.house_id)


def show_tool(call: ToolCall) -> None:
    print(f"  [工具] {call.name} {short(call.arguments)}  {seconds(call.duration_ms)}")
    print(f"         → {short(call.result)}")


async def main(key: str, question: str | None, list_only: bool, resident: int | None) -> None:
    agent = load_agent(key)
    token = resident_token(resident) if resident is not None else ""
    async with connect_gateway(resident_token=token) as gateway, httpx.AsyncClient(timeout=60) as http:
        if list_only:
            for tool in await model_tools(agent, gateway):
                print(f"{tool['function']['name']}：{tool['function']['description']}")
            return

        model_calls: list[float] = []

        async def complete(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
            started = perf_counter()
            message = await llm.complete(http, messages, tools)
            ms = (perf_counter() - started) * 1000
            model_calls.append(ms)
            wants = [c["function"]["name"] for c in message.get("tool_calls") or []]
            print(
                f"  [模型] 第 {len(model_calls)} 次  {seconds(ms)}  → {'调用 ' + '、'.join(wants) if wants else '答复'}"
            )
            return message

        history: list[dict[str, Any]] = []
        print(f"和「{agent.name}」对话，空行退出。可用工具：{'、'.join(agent.tools) or '无'}")
        while True:
            text = question or input("你：").strip()
            if not text:
                return
            model_calls.clear()
            started = perf_counter()
            reply = await run_turn(agent, history, text, gateway=gateway, complete=complete, on_tool_call=show_tool)
            history = reply.history
            print(f"{agent.name}：{reply.text}")
            print(
                f"  （本句 {seconds((perf_counter() - started) * 1000)}：模型 {len(model_calls)} 次 "
                f"{seconds(sum(model_calls))}，工具 {len(reply.tool_calls)} 次 "
                f"{seconds(sum(c.duration_ms for c in reply.tool_calls))}；调用链 {reply.trace_id}，"
                "后台「审计日志」按它能查到这句话的工具调用）"
            )
            if question:
                return


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="本机调试智能体：命令行对话，打印每步工具调用与耗时")
    parser.add_argument("agent", help="agents/ 下的目录名，如 hello-test")
    parser.add_argument("question", nargs="?", help="只问这一句，不进入多轮对话")
    parser.add_argument("--tools", action="store_true", help="只列出智能体能用的工具")
    parser.add_argument("--resident", type=int, metavar="居民编号", help="以本机库里这位居民的身份对话")
    args = parser.parse_args()
    try:
        asyncio.run(main(args.agent, args.question, args.tools, args.resident))
    except KeyboardInterrupt:
        sys.exit(0)
