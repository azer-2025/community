"""家庭守护的一句话简报，只请求社区内网模型。"""

from collections import OrderedDict
from collections.abc import Hashable
from dataclasses import dataclass
from datetime import datetime
from ipaddress import ip_address, ip_network
from threading import Lock
from time import monotonic

from httpx import URL, Client, HTTPError, InvalidURL

from .. import config
from ..rules import family_care as rules
from ..timeutil import iso

LOCAL_NETWORKS = tuple(ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"))


@dataclass(frozen=True)
class Brief:
    text: str
    local_compute: bool
    updated_at: str

    def response(self) -> dict:
        return {"text": self.text, "local_compute": self.local_compute, "updated_at": self.updated_at}


_cache: OrderedDict[tuple, tuple[float, Brief]] = OrderedDict()
_cache_lock = Lock()


def facts(
    checkin: str | None, medication: tuple[int, int] | None, chronic: str | None, security: str | None
) -> tuple[tuple[str, ...], ...]:
    """从已授权摘要中取计数和分级。药名与任意居民文本不进入模型。"""
    parts = []
    if checkin:
        parts.append(rules.BRIEF_CHECKIN_PHRASES[checkin])
    if medication is not None:
        completed, total = medication
        if total:
            parts.append((f"今日计划服药 {total} 次，已完成 {completed} 次", f"今日服药已完成 {completed}/{total} 次"))
        else:
            parts.append(("今日暂无服药计划",))
    if chronic:
        parts.append((f"近 {rules.CHRONIC_SUMMARY_DAYS} 日{rules.CHRONIC_SUMMARY_LABELS[chronic]}",))
    if security:
        parts.append((rules.SECURITY_SUMMARY_LABELS[security],))
    return tuple(parts)


def _local_endpoint(value: str) -> URL | None:
    try:
        url = URL(value)
        host = ip_address(url.host)
    except (InvalidURL, ValueError):
        return None
    if (
        url.scheme in ("http", "https")
        and not (url.userinfo or url.query or url.fragment)
        and url.raw_path == b"/v1/chat/completions"
        and (host.is_loopback or any(host in network for network in LOCAL_NETWORKS))
    ):
        return url
    return None


def _model_text(url: URL, model: str, choices: tuple[tuple[str, ...], ...]) -> str | None:
    """只接受模型给出的候选编号顺序，输出仍由服务端限定在已授权事实内。"""
    options = [phrase for group in choices for phrase in group]
    groups = [[options.index(phrase) + 1 for phrase in group] for group in choices]
    instructions = (
        "你负责把已授权的家庭照护状态排成自然温和的一句话。"
        "为下列每组挑选一个短句，决定适合家属阅读的顺序，仅回复用英文逗号隔开的短句编号。"
        "每组必须恰好出现一个编号，无需解释。"
    )
    prompt = "\n".join(f"{index}. {phrase}" for index, phrase in enumerate(options, start=1))
    headers = {"Authorization": f"Bearer {config.CARE_BRIEF_MODEL_TOKEN}"} if config.CARE_BRIEF_MODEL_TOKEN else {}
    try:
        with Client(timeout=rules.BRIEF_MODEL_TIMEOUT_SECONDS, trust_env=False, follow_redirects=False) as client:
            response = client.post(
                url,
                headers=headers,
                json={
                    "model": model,
                    "messages": [
                        {"role": "system", "content": instructions},
                        {"role": "user", "content": f"候选短句：\n{prompt}\n每组选一条：{groups}"},
                    ],
                    "max_tokens": 96,
                    "temperature": 0,
                },
            )
            response.raise_for_status()
            content = response.json()["choices"][0]["message"]["content"]
        if not isinstance(content, str):
            return None
        selected = [int(item) for item in content.split(",")]
    except (HTTPError, ValueError, KeyError, IndexError, TypeError):
        return None
    if len(selected) != len(groups) or any(sum(index in group for index in selected) != 1 for group in groups):
        return None
    return "，".join(options[index - 1] for index in selected) + "。"


def build(scope: tuple[Hashable, ...], choices: tuple[tuple[str, ...], ...], now: datetime) -> dict | None:
    if not choices:
        return None
    model, url = config.CARE_BRIEF_MODEL, _local_endpoint(config.CARE_BRIEF_MODEL_URL)
    key = (scope, choices, url, model)
    started = monotonic()
    with _cache_lock:
        for item in [item for item, (expiry, _) in _cache.items() if expiry <= started]:
            del _cache[item]
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key][1].response()

    text = _model_text(url, model, choices) if url is not None and model else None
    brief = Brief(text or "，".join(group[0] for group in choices) + "。", text is not None, iso(now))
    ttl = rules.BRIEF_RETRY_SECONDS if url is not None and model and text is None else rules.BRIEF_CACHE_SECONDS
    with _cache_lock:
        _cache[key] = (monotonic() + ttl, brief)
        _cache.move_to_end(key)
        if len(_cache) > rules.BRIEF_CACHE_LIMIT:
            _cache.popitem(last=False)
    return brief.response()
