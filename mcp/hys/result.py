"""统一返回格式（CLAUDE.md 第 4 节）：

    {"ok": true, "data": ...}
    {"ok": false, "error": {"code": "...", "message": "给居民看的一句话"}}

业务上的失败（查不到、没权限、状态不对）用 `error()` 返回，不要抛异常：抛异常在 MCP 里是「工具出错」，
模型拿到的是一段英文报错，不知道该怎么跟居民说。契约测试的 `assert_ok` / `assert_error` 按这个格式严格检查。
"""

import re
from typing import Any

CODE = re.compile(r"[a-z][a-z0-9_]*")


def ok(data: Any = None) -> dict[str, Any]:
    return {"ok": True, "data": data}


def error(code: str, message: str) -> dict[str, Any]:
    if not CODE.fullmatch(code):
        raise ValueError(f"错误码要用小写字母、数字和下划线，如 not_found：{code!r}")
    if not message.strip():
        raise ValueError("错误要写一句给居民看的话")
    return {"ok": False, "error": {"code": code, "message": message}}
