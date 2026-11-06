"""营销内容（B）：违禁词检查（B2-59）、按渠道生成文案（B2-58）。

文案由「营销文案」智能体（agents/marketing-copy/）写：店名、地址、商品和价格从商户资料和商品表取，商户这次填的「这次推」
「卖点」照原话给，拼成一条用户消息，一次并发要 3 稿。模型写完、商户改完都用 check() 再查一遍违禁词。
"""

import asyncio
import re
from dataclasses import dataclass, field

import httpx

from ..agent.definition import load_agent
from ..agent.llm import complete
from ..models.merchant import Merchant, MerchantStore
from ..models.shop import ShopProduct
from ..rules.marketing import ALLOWED, BANNED, CHANNELS, DRAFTS_PER_RUN

AGENT = "marketing-copy"
HINT = "提示："  # 稿子最后一行「提示：」是写给商户看的，不是稿子（prompt.md「输出」）


def check(text: str) -> list[dict]:
    """违禁词：[{word, start, end, category}]，按位置排；同一位置长短两个词都命中时只标长的。"""
    allowed = [(m.start(), m.end()) for w in ALLOWED for m in re.finditer(re.escape(w), text)]
    hits = sorted(
        (m.start(), -len(word), word, category)
        for category, words in BANNED.items()
        for word in words
        for m in re.finditer(re.escape(word), text)
        if not any(a <= m.start() and m.end() <= b for a, b in allowed)
    )
    flags: list[dict] = []
    for start, neg_len, word, category in hits:
        if flags and start < flags[-1]["end"]:
            continue
        flags.append({"word": word, "start": start, "end": start - neg_len, "category": category})
    return flags


@dataclass
class Brief:
    """商户这次填的要求。"""

    channel: str
    tone: str = "亲切"
    promo: str = ""  # 这次推：新品、活动、到货，价格和时间
    points: str = ""  # 卖点
    product_ids: list[int] = field(default_factory=list)


def _yuan(fen: int) -> str:
    return f"{fen / 100:g} 元"


def message(merchant: Merchant, stores: list[MerchantStore], products: list[ShopProduct], brief: Brief) -> str:
    """拼给模型的用户消息，格式和评测集（agents/evals/marketing-copy.toml）一样。没有的项不写，模型会写〔待补：…〕。"""
    parts = [
        f"渠道：{CHANNELS[brief.channel]}",
        f"风格：{brief.tone}",
        f"店名：{stores[0].name if len(stores) == 1 else merchant.name}",
        f"经营类别：{merchant.category}",
    ]
    if products:
        parts.append("商品：" + "、".join(p.name + (f" {_yuan(p.price_fen)}" if p.price_fen else "") for p in products))
    if brief.promo:
        parts.append(f"这次推：{brief.promo}")
    if brief.points:
        parts.append(f"卖点：{brief.points}")
    if addresses := [s.address for s in stores if s.address]:
        parts.append("地址：" + "；".join(addresses))
    if hours := {s.hours for s in stores if s.hours}:
        parts.append("营业时间：" + "、".join(sorted(hours)))
    return "。".join(parts) + "。"


def draft(text: str) -> dict:
    """模型的一稿 → 稿子正文、给商户的提示、违禁词。"""
    lines = text.strip().splitlines()
    hint = lines.pop().removeprefix(HINT).strip() if lines and lines[-1].startswith(HINT) else ""
    body = "\n".join(lines).strip()
    return {"body": body, "hint": hint, "flagged": check(body)}


async def generate(http: httpx.AsyncClient, user_message: str, n: int = DRAFTS_PER_RUN) -> list[dict]:
    """并发要 n 稿。模型接口出错直接抛出（httpx.HTTPError、没配密钥时 RuntimeError），由接口转成给商户看的话。"""
    messages = [{"role": "system", "content": load_agent(AGENT).prompt}, {"role": "user", "content": user_message}]
    replies = await asyncio.gather(*(complete(http, messages, []) for _ in range(n)))
    return [draft(r["content"] or "") for r in replies]
