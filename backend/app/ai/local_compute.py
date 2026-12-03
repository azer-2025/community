"""LOCAL_COMPUTE_ONLY：敏感资料的推理请求只能直连配置的本地节点。"""

from ipaddress import ip_address, ip_network
from json import JSONDecodeError, loads
from urllib.parse import urlsplit

import httpx

LOCAL_NETWORKS = tuple(
    ip_network(network)
    for network in ("127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "::1/128", "fc00::/7")
)
MAX_REPLY_BYTES = 64 * 1024


class LocalComputeConfigurationError(ValueError):
    """本地算力未配置或地址不符合本地边界。"""


class LocalComputeUnavailable(RuntimeError):
    """本地算力没有返回可用结果。"""


def require_local_endpoint(value: str) -> httpx.URL:
    """只接受私网或回环 IP 字面量，避免核验和连接间重新解析域名。"""
    try:
        parts = urlsplit(value)
        if (
            parts.scheme not in ("http", "https")
            or not parts.hostname
            or "@" in parts.netloc
            or parts.path != "/v1/chat/completions"
            or "?" in value
            or "#" in value
            or "%" in parts.netloc
            or any(char.isspace() or ord(char) < 32 for char in value)
            or parts.port == 0
        ):
            raise ValueError
        address = ip_address(parts.hostname)
        if not any(address in network for network in LOCAL_NETWORKS):
            raise ValueError
        return httpx.URL(scheme=parts.scheme, host=address.compressed, port=parts.port, path=parts.path)
    except (ValueError, httpx.InvalidURL) as exc:
        raise LocalComputeConfigurationError("本地算力地址必须是受支持的内网或回环 IP") from exc


def chat(endpoint: str, *, model: str, content: list[dict], api_key: str = "") -> str:
    url = require_local_endpoint(endpoint)
    if not model:
        raise LocalComputeConfigurationError("未配置本地算力模型")
    headers = {"Accept-Encoding": "identity"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    body = {
        "model": model,
        "messages": [{"role": "user", "content": content}],
        "temperature": 0,
        "max_tokens": 800,
        "stream": False,
    }
    # 使用单独的直连客户端，环境代理、重定向和通用公网模型均不参与。
    try:
        with (
            httpx.Client(trust_env=False, follow_redirects=False, timeout=httpx.Timeout(45, connect=3)) as http,
            http.stream("POST", url, headers=headers, json=body) as response,
        ):
            response.raise_for_status()
            if response.headers.get("Content-Encoding", "identity").lower() != "identity":
                raise LocalComputeUnavailable
            raw = bytearray()
            for chunk in response.iter_raw():
                if len(raw) + len(chunk) > MAX_REPLY_BYTES:
                    raise LocalComputeUnavailable
                raw.extend(chunk)
        text = loads(raw)["choices"][0]["message"]["content"]
    except (httpx.HTTPError, JSONDecodeError, UnicodeDecodeError, KeyError, IndexError, TypeError) as exc:
        raise LocalComputeUnavailable from exc
    if not isinstance(text, str) or not text.strip():
        raise LocalComputeUnavailable
    return text
