"""命令行和智能体对话（A1-21、A1-22、A1-29 的验收工具）。

先启动 MCP 网关和 hello（见 mcp/README.md），设好 DEEPSEEK_API_KEY，然后在 backend/ 下：

    python -m app.agent.cli hello-test --tools     # 列出智能体能用的工具（经网关）
    python -m app.agent.cli hello-test             # 对话，空行或 Ctrl+C 退出
    python -m app.agent.cli hello-test "现在几点"   # 只问一句
"""

import argparse
import asyncio
import sys

import httpx

from . import llm
from .definition import load_agent
from .runtime import ToolCall, model_tools, run_turn
from .tools import connect_gateway


def show_call(call: ToolCall) -> None:
    print(f"  [调用工具 {call.name} {call.arguments} → {call.result}]")


async def main(key: str, question: str | None, list_only: bool) -> None:
    agent = load_agent(key)
    async with connect_gateway() as gateway, httpx.AsyncClient(timeout=60) as http:
        if list_only:
            for tool in await model_tools(agent, gateway):
                print(f"{tool['function']['name']}：{tool['function']['description']}")
            return

        async def complete(messages, tools):
            return await llm.complete(http, messages, tools)

        history: list = []
        print(f"和「{agent.name}」对话，空行退出。")
        while True:
            text = question or input("你：").strip()
            if not text:
                return
            reply = await run_turn(agent, history, text, gateway=gateway, complete=complete, on_tool_call=show_call)
            history = reply.history
            print(f"{agent.name}：{reply.text}")
            if question:
                return


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="命令行和智能体对话")
    parser.add_argument("agent", help="agents/ 下的目录名，如 hello-test")
    parser.add_argument("question", nargs="?", help="只问这一句，不进入多轮对话")
    parser.add_argument("--tools", action="store_true", help="只列出智能体能用的工具")
    args = parser.parse_args()
    try:
        asyncio.run(main(args.agent, args.question, args.tools))
    except KeyboardInterrupt:
        sys.exit(0)
