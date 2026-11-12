"""写作翻译（A，D-136）：写作、翻译、润色校对三种模式，拍照取字，用量记录。

另有几样私人助理、求职也在用的小工具：
- `chat`：调一次文字大模型（DeepSeek），成功失败都在 ai_call 记一条（capability=text），Token 按字数估算
  （DeepSeek 接口这里只回消息不回用量，rules.TOKENS_PER_CHAR），运营端「Token 与算力」能看到；
- `json_reply`：从模型回复里取出 JSON 对象（模型有时会包一层 ```json）；
- `ocr_photo`：拍的照片交给千问文字识别，照片只放临时目录，识别完就删。
"""

import difflib
import json
import re
import tempfile
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..ai import client as ai
from ..ai import vision
from ..config import DEEPSEEK_MODEL
from ..models.ai import AiCall
from ..rules import writing as rules
from ..rules.ai_label import TEXT_FOOTER

# 模型调用：(消息, 工具定义) → 模型这一轮的消息。正式用 agent.llm.complete，测试换成假的
Complete = Callable[[list[dict[str, Any]], list[dict[str, Any]]], Awaitable[dict[str, Any]]]

BUSY = "AI 这会儿有点忙，请稍后再试"
PHOTO_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".bmp"}


def tokens_of(text: str) -> int:
    return round(len(text) * rules.TOKENS_PER_CHAR)


async def chat(db: Session, complete: Complete, caller: str, messages: list[dict[str, Any]]) -> tuple[str, int]:
    """调一次文字模型，返回（回复文字，估算 Token）。出错记一条失败的 ai_call，再抛给居民一句话。"""
    started = time.monotonic()
    tokens_in = sum(tokens_of(str(m.get("content") or "")) for m in messages)
    call = AiCall(capability="text", model=DEEPSEEK_MODEL, caller=caller, input_tokens=tokens_in)
    try:
        reply = ((await complete(messages, [])).get("content") or "").strip()
        call.ok = True
    except (httpx.HTTPError, RuntimeError, KeyError, ValueError) as e:  # 超时、限流、密钥错……只给居民一句话
        call.ok, call.error = False, f"{type(e).__name__}: {e}"[:300]
        reply = ""
    call.output_tokens = tokens_of(reply)
    call.elapsed_ms = int((time.monotonic() - started) * 1000)
    db.add(call)
    db.commit()
    if not call.ok or not reply:
        raise HTTPException(502, BUSY)
    return reply, call.input_tokens + call.output_tokens


def json_reply(text: str) -> dict[str, Any]:
    """模型回复里的 JSON 对象；取不出来抛 ValueError。"""
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        raise ValueError("回复里没有 JSON")
    data = json.loads(match.group(0))
    if not isinstance(data, dict):
        raise ValueError("回复不是 JSON 对象")
    return data


def ocr_photo(db: Session, data: bytes, filename: str, caller: str) -> str:
    """一张照片里的全部文字。照片只写到临时目录，识别完目录连照片一起删。"""
    if len(data) > rules.PHOTO_MAX_MB * 1024 * 1024:
        raise HTTPException(400, f"照片不能超过 {rules.PHOTO_MAX_MB} MB")
    suffix = Path(filename or "photo.jpg").suffix.lower()
    if suffix not in PHOTO_SUFFIXES:
        suffix = ".jpg"
    with tempfile.TemporaryDirectory() as tmp, ai.new_http() as http:
        path = Path(tmp) / f"photo{suffix}"
        path.write_bytes(data)
        try:
            text = vision.ocr(http, db, path, caller=caller).text.strip()
        except Exception as e:
            raise HTTPException(502, "照片里的字没认出来，请稍后再试或直接打字") from e
    if not text:
        raise HTTPException(400, "照片里没认出字，换一张清楚点的试试")
    return text


# ---- 三种模式的提示词 ----


def write_messages(scene: str, tone: str, length: str, to: str, points: str) -> list[dict[str, str]]:
    system = (
        f"你是汉阳澍社区居民端「写作翻译」里的写作助手，帮居民写一篇「{rules.SCENES[scene]}」。\n"
        f"- 语气{rules.TONES[tone]}，大约 {rules.LENGTHS[length]} 字，用简体中文，格式按这类文书的常见写法（称呼、正文、落款等）。\n"
        "- 只用居民给的要点，不编造具体的人名、日期、数字、单位名称；缺的信息用【】留空，如【姓名】【日期】。\n"
        "- 只输出写好的正文，不要解释，不要加标题「好的」之类的话，不要用 Markdown。"
    )
    user = (f"写给：{to}\n" if to else "") + f"要点：{points}"
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def translate_messages(text: str, source: str, target: str) -> list[dict[str, str]]:
    src = "自动识别原文语言" if source == "auto" else f"原文是{rules.LANGUAGES[source]}"
    system = (
        f"你是专业翻译。{src}，把用户给的文字翻译成{rules.LANGUAGES[target]}。\n"
        "- 意思准确、读起来自然；人名、地名、品牌照常用译法，数字和单位不改。\n"
        "- 保留原文的分段和换行。只输出译文，不要解释，不要加引号。"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": text}]


POLISH_SYSTEM = """你是中文编辑，帮居民润色校对一段文字。
- 改错别字、标点、语病和不通顺的地方，用词更准确；不改原意，不加原文没有的内容，不改变口吻和格式。
- 没毛病的地方不要改。
只输出一个 JSON 对象，不要任何别的文字：
{"text": "改好的全文", "changes": [{"from": "原文里改掉的那几个字", "to": "改成的字", "why": "为什么改，十个字以内"}]}"""


def polish_messages(text: str) -> list[dict[str, str]]:
    return [{"role": "system", "content": POLISH_SYSTEM}, {"role": "user", "content": text}]


def parse_polish(reply: str, original: str) -> tuple[str, list[dict[str, str]]]:
    """润色结果：改好的全文和改动说明。模型没按 JSON 回的，把整段回复当改好的全文。"""
    try:
        data = json_reply(reply)
        text = str(data.get("text") or "").strip()
        changes = [
            {"from": str(c.get("from", "")), "to": str(c.get("to", "")), "why": str(c.get("why", ""))}
            for c in data.get("changes") or []
            if isinstance(c, dict) and (c.get("from") or c.get("to"))
        ]
    except (ValueError, json.JSONDecodeError):
        text, changes = reply.strip(), []
    return text or original, changes


def diff(before: str, after: str) -> list[dict[str, str]]:
    """逐字比对润色前后，标出删掉的（del）和加上的（ins），页面上划线 / 高亮。"""
    out: list[dict[str, str]] = []
    matcher = difflib.SequenceMatcher(None, before, after, autojunk=False)
    for op, i1, i2, j1, j2 in matcher.get_opcodes():
        if op == "equal":
            out.append({"op": "eq", "text": before[i1:i2]})
            continue
        if i2 > i1:
            out.append({"op": "del", "text": before[i1:i2]})
        if j2 > j1:
            out.append({"op": "ins", "text": after[j1:j2]})
    return out


def with_label(text: str) -> str:
    """复制出去的文字末尾带 AI 生成标识（docs/rules/ai_label.md）。"""
    return f"{text}\n{TEXT_FOOTER}"
