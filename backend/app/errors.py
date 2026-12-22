"""接口错误的统一格式（A3-09，docs/resident-api.md「错误码」）：所有端的接口出错都返回

    {"code": "not_found", "message": "没有这位居民", "detail": ...}

- `code`：英文错误码，按 HTTP 状态码定（`CODES`）；业务上要单独区分的（如还没绑定房屋）用 `Fail(..., code=...)` 另给，
  只能用 `CODES` 里有的码。
- `message`：给人看的一句中文。接口里 `HTTPException(404, "没有这位居民")` 写的就是它；字段校验没过（422）的由这里翻成中文。
- `detail`：和以前一样（字符串，或 FastAPI 校验错误的列表），老代码照旧能读。

各接口照常 `raise HTTPException(状态码, "中文提示")`，不自己拼错误返回。
"""

from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

# HTTP 状态码 → (错误码, 什么时候用, 没写提示时的默认中文)
CODES: dict[int, tuple[str, str, str]] = {
    400: ("invalid_argument", "参数不合规则：超出范围、状态不允许这样操作", "请求有误"),
    401: ("unauthorized", "没登录、令牌过期或无效，要重新登录", "请先登录"),
    403: ("forbidden", "登录了但没有权限；还没绑定房屋用 not_bound", "没有权限"),
    404: ("not_found", "没有这条记录，或者看不了（看不了的和不存在一样返回）", "没有找到"),
    405: ("method_not_allowed", "接口不支持这个请求方法", "请求方式不对"),
    409: ("conflict", "和现有数据冲突：重复提交、名额满了、已经处理过", "操作冲突，请刷新后再试"),
    410: ("gone", "之前的访问已永久失效", "该链接已失效"),
    413: ("too_large", "上传的文件或内容太大", "内容太大了"),
    415: ("unsupported_type", "文件类型不支持", "文件类型不支持"),
    422: ("invalid_argument", "字段校验没过：少填、类型不对、超长", "填写的内容有误"),
    423: ("locked", "证件箱需要解锁后才能操作", "请先解锁机密证件箱"),
    429: ("too_many_requests", "太频繁：验证码冷却、催单限频", "操作太频繁，请稍后再试"),
    500: ("server_error", "中台自己出错", "服务暂时出了点问题，请稍后再试"),
    502: ("upstream_error", "调用的外部服务（模型、存储、短信）出错", "服务暂时出了点问题，请稍后再试"),
    503: ("unavailable", "功能暂时不能用（没配密钥、维护中）", "服务暂时不能用，请稍后再试"),
}
# 按业务另给的码（状态码 → 能用的码）
EXTRA_CODES: dict[str, tuple[int, str, str]] = {
    "points_confirm": (428, "使用 AI 前须确认价格", "请确认积分费用"),
    "points_low": (402, "居民积分不足", "可用积分不足"),
    "not_bound": (403, "居民还没绑定房屋，要先去绑定", "请先绑定房屋"),
    "pilot_not_open": (403, "家庭守护或家庭私档在当前楼栋未开放", "本楼栋暂未开放家庭守护试点"),
    "vault_passcode_incorrect": (403, "机密证件箱二次口令不正确", "二次口令不正确"),
    "vault_passcode_backoff": (429, "机密证件箱口令尝试暂时锁定", "请等待锁定结束后重试"),
}


class Fail(HTTPException):
    """要单独区分错误码时用：raise Fail(403, "请先绑定房屋", code="not_bound")。"""

    def __init__(self, status_code: int, message: str, *, code: str, details: dict[str, Any] | None = None) -> None:
        if code not in EXTRA_CODES or EXTRA_CODES[code][0] != status_code:
            raise ValueError(f"错误码 {code} 不能配状态码 {status_code}，见 errors.EXTRA_CODES")
        super().__init__(status_code, message)
        self.code = code
        self.details = details


def code_of(status: int) -> str:
    if status in CODES:
        return CODES[status][0]
    return "server_error" if status >= 500 else "invalid_argument"


def default_message(status: int) -> str:
    if status in CODES:
        return CODES[status][2]
    return CODES[500][2] if status >= 500 else CODES[400][2]


def body(status: int, detail: Any, code: str = "") -> dict[str, Any]:
    message = detail if isinstance(detail, str) and detail else default_message(status)
    return {"code": code or code_of(status), "message": message, "detail": detail}


# ---- 字段校验（422）翻成中文 ----


def _field(loc: tuple) -> str:
    """('body', 'items', 0, 'name') → items[0].name；请求体本身是 body。"""
    parts = [p for p in loc if p not in ("body", "query", "path", "header", "cookie")]
    out = ""
    for p in parts:
        out += f"[{p}]" if isinstance(p, int) else (f".{p}" if out else str(p))
    return out or "请求内容"


def validation_message(errors: list[dict]) -> str:
    """取第一条校验错误，说成一句中文。"""
    if not errors:
        return CODES[422][2]
    e = errors[0]
    name, kind, ctx = _field(tuple(e.get("loc", ()))), e.get("type", ""), e.get("ctx") or {}
    if kind == "missing":
        return f"缺少 {name}"
    if kind in ("string_too_long", "too_long"):
        return f"{name} 太长了，最多 {ctx['max_length']} 个字" if ctx.get("max_length") else f"{name} 太长了"
    if kind in ("string_too_short", "too_short"):
        return f"{name} 太短了" if not ctx.get("min_length") else f"{name} 至少 {ctx['min_length']} 个字"
    if kind.startswith(("int_", "float_", "decimal_")):
        return f"{name} 要填数字"
    if kind.startswith(("date", "datetime", "time")):
        return f"{name} 的日期时间格式不对"
    if kind.startswith("bool"):
        return f"{name} 要填是或否"
    if kind in ("greater_than", "greater_than_equal", "less_than", "less_than_equal"):
        return f"{name} 超出范围"
    if kind in ("literal_error", "enum"):
        return f"{name} 只能选：{ctx.get('expected', '')}"
    if kind == "string_pattern_mismatch":
        return f"{name} 的格式不对"
    if kind == "value_error":
        return str(e.get("msg", "")).removeprefix("Value error, ") or f"{name} 填得不对"
    return f"{name} 填得不对"


def install(app: FastAPI) -> None:
    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        payload = body(exc.status_code, exc.detail, getattr(exc, "code", ""))
        if isinstance(exc, Fail) and exc.details is not None:
            payload["detail"] = exc.details
        return JSONResponse(payload, status_code=exc.status_code, headers=getattr(exc, "headers", None))

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        errors = list(exc.errors())
        detail = [{k: v for k, v in e.items() if k in ("type", "loc", "msg")} for e in errors]
        return JSONResponse({"code": CODES[422][0], "message": validation_message(errors), "detail": detail}, 422)
