"""调用百炼的公共部分（A1-46）：超时、重试、异步任务轮询、临时文件上传，以及每次调用写一条用量（A1-47）。

重试只在「请求肯定没被处理」时做，避免重复扣费：连不上（ConnectError、ConnectTimeout）、限流 429、服务不可用 503。
读超时等「不知道对方处理没有」的情况直接报错，不重试。查询任务状态是只读的，网络错误和 5xx 都重试。
"""

import base64
import math
import mimetypes
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy.orm import Session

from ..config import DASHSCOPE_API_KEY, DASHSCOPE_BASE_URL
from ..models.ai import AiCall

TIMEOUT = httpx.Timeout(60.0, connect=10.0)  # 单次 HTTP 请求；异步任务的总等待时间另算
ATTEMPTS = 3
BACKOFF_SECONDS = (1.0, 2.0)  # 第 2、3 次之前各等多久
RETRY_STATUS = {429, 503}
sleep: Callable[[float], None] = time.sleep  # 测试里换掉，不真等


class AiError(RuntimeError):
    """百炼返回错误或任务失败。消息里带百炼的错误码，方便查文档。"""


def new_http() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT)


def _headers(*, async_task: bool = False, oss: bool = False) -> dict[str, str]:
    if not DASHSCOPE_API_KEY:
        raise RuntimeError("未设置环境变量 DASHSCOPE_API_KEY（密钥不进仓库，见 docs/environments.md）")
    headers = {"Authorization": f"Bearer {DASHSCOPE_API_KEY}"}
    if async_task:
        headers["X-DashScope-Async"] = "enable"
    if oss:
        headers["X-DashScope-OssResourceResolve"] = "enable"  # 参数里有 oss:// 临时地址时必须带
    return headers


def _error(response: httpx.Response) -> AiError:
    try:
        body = response.json()
        detail = f"{body.get('code', '')}: {body.get('message', '')}"
    except ValueError:
        detail = response.text[:200]
    return AiError(f"百炼返回 HTTP {response.status_code}（{detail}）")


def _send(request: Callable[[], httpx.Response], *, idempotent: bool) -> dict[str, Any]:
    retry_errors = (httpx.TransportError,) if idempotent else (httpx.ConnectError, httpx.ConnectTimeout)
    for attempt in range(ATTEMPTS):
        last = attempt == ATTEMPTS - 1
        try:
            response = request()
        except retry_errors:
            if last:
                raise
            sleep(BACKOFF_SECONDS[attempt])
            continue
        if response.status_code in RETRY_STATUS or (idempotent and response.status_code >= 500):
            if last:
                raise _error(response)
            sleep(BACKOFF_SECONDS[attempt])
            continue
        if response.status_code >= 400:
            raise _error(response)
        return response.json()
    raise AssertionError("unreachable")


def post(
    http: httpx.Client, path: str, body: dict[str, Any], *, async_task: bool = False, oss: bool = False
) -> dict[str, Any]:
    headers = _headers(async_task=async_task, oss=oss)
    return _send(lambda: http.post(f"{DASHSCOPE_BASE_URL}{path}", json=body, headers=headers), idempotent=False)


def get(http: httpx.Client, path: str, params: dict[str, str] | None = None) -> dict[str, Any]:
    headers = _headers()
    return _send(lambda: http.get(f"{DASHSCOPE_BASE_URL}{path}", params=params, headers=headers), idempotent=True)


def submit_and_wait(
    http: httpx.Client, path: str, body: dict[str, Any], *, timeout: float, interval: float, oss: bool = False
) -> dict[str, Any]:
    """提交异步任务并轮询到结束 → 整个任务结果（含 output、usage）。失败或超时抛 AiError。"""
    task_id = post(http, path, body, async_task=True, oss=oss)["output"]["task_id"]
    for _ in range(math.ceil(timeout / interval)):
        sleep(interval)
        result = get(http, f"/api/v1/tasks/{task_id}")
        status = result["output"]["task_status"]
        if status == "SUCCEEDED":
            return result
        if status in ("FAILED", "CANCELED", "UNKNOWN"):
            output = result["output"]
            raise AiError(f"任务 {task_id} {status}（{output.get('code', '')}: {output.get('message', '')}）")
    raise AiError(f"任务 {task_id} 超过 {timeout:.0f} 秒还没完成（可稍后在百炼控制台查看）")


def upload(http: httpx.Client, model: str, path: Path) -> str:
    """本地文件 → 百炼临时存储的 oss:// 地址（48 小时有效，只能给同一个模型用）。只用于开发测试，正式环境换成对象存储。"""
    policy = get(http, "/api/v1/uploads", {"action": "getPolicy", "model": model})["data"]
    key = f"{policy['upload_dir']}/{path.name}"
    form = {
        "OSSAccessKeyId": policy["oss_access_key_id"],
        "Signature": policy["signature"],
        "policy": policy["policy"],
        "key": key,
        "x-oss-object-acl": policy["x_oss_object_acl"],
        "x-oss-forbid-overwrite": policy["x_oss_forbid_overwrite"],
        "success_action_status": "200",
    }
    with path.open("rb") as f:
        response = http.post(policy["upload_host"], data=form, files={"file": (path.name, f)})
    if response.status_code != 200:
        raise AiError(f"上传到百炼临时存储失败：HTTP {response.status_code} {response.text[:200]}")
    return f"oss://{key}"


def image_data_uri(path: Path) -> str:
    """本地图片 → data:image/...;base64,...（千问 VL、万相图生图、图生视频都收这种格式，免上传）。"""
    mime = mimetypes.guess_type(path.name)[0]
    if not mime or not mime.startswith("image/"):
        raise ValueError(f"不是图片文件：{path.name}")
    return f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"


def download(http: httpx.Client, url: str) -> bytes:
    """下载中转/百炼返回的结果地址。`data:` 地址（中转回 b64_json 时转的）直接解码，不发请求。"""
    if url.startswith("data:"):
        _, _, payload = url.partition(",")
        return base64.b64decode(payload)
    response = http.get(url)
    if response.status_code != 200:
        raise AiError(f"下载结果失败：HTTP {response.status_code}")
    return response.content


@dataclass
class Usage:
    """一次调用的用量，调用过程中填好；费用由各模块按 pricing 估算。"""

    input_tokens: int = 0
    output_tokens: int = 0
    images: int = 0
    seconds: float = 0.0
    cost_yuan: float = 0.0
    extra: dict[str, Any] = field(default_factory=dict)


@contextmanager
def metered(db: Session, capability: str, model: str, caller: str) -> Iterator[Usage]:
    """包住一次调用：成功失败都写一条 ai_call，失败照常抛出。"""
    usage = Usage()
    started = time.monotonic()
    call = AiCall(capability=capability, model=model, caller=caller)
    try:
        yield usage
        call.ok = True
    except BaseException as exc:  # 含 Ctrl+C：中断的调用也记一条
        call.ok = False
        call.error = f"{type(exc).__name__}: {exc}"[:300]
        raise
    finally:
        call.elapsed_ms = int((time.monotonic() - started) * 1000)
        call.input_tokens, call.output_tokens = usage.input_tokens, usage.output_tokens
        call.images, call.seconds, call.cost_yuan = usage.images, usage.seconds, round(usage.cost_yuan, 6)
        db.add(call)
        db.commit()
