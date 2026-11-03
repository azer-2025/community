"""本地客户端：连上 hello MCP，列出工具并各调一次（A1-24 的验收）。

先启动服务：cd mcp && python -m hello.server
再另开窗口：cd mcp && python -m hello.client [地址，默认 http://127.0.0.1:8201/mcp]
"""

import asyncio
import json
import sys

from mcp import Client

DEFAULT_URL = "http://127.0.0.1:8201/mcp"


async def main(url: str) -> int:
    """全部调用成功返回 0，有失败返回 1。"""
    failed = 0
    async with Client(url) as client:
        tools = await client.list_tools()
        print("工具：", ", ".join(t.name for t in tools.tools) or "（无）")
        for name, args in [("echo", {"text": "你好，汉阳澍"}), ("now", {})]:
            result = await client.call_tool(name, args)
            if result.is_error:
                failed += 1
                print(f"{name} 调用失败：", " ".join(c.text for c in result.content if c.type == "text"))
            else:
                print(
                    f"{name}({json.dumps(args, ensure_ascii=False)}) →",
                    json.dumps(result.structured_content, ensure_ascii=False),
                )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_URL)))
