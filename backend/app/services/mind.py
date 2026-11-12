"""心理陪伴（D-134，docs/rules/mind.md）：共情倾诉、关键词 + 模型识别高风险、量表计分分级、转专业咨询师。

模型调用都经过本文件的 complete()，测试里整个换成假的。
"""

import json
import re

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..models.houses import Resident
from ..models.mind import MindTurn
from ..rules import mind as rules

LLM_TIMEOUT = 60

CHAT_PROMPT = """你是汉阳澍社区居民端「心理陪伴」里的倾听者，陪居民说说心里话。
说话要求：
- 先共情：用自己的话复述对方的感受，让对方觉得被听见；再轻轻问一句，帮对方多说一点。
- 不说教、不评判、不下诊断，不说「想开点」「别想太多」「你要坚强」这类话；不给药物建议。
- 每次 2～4 句、120 字以内，口语、温和。
- 对方情绪持续低落、影响睡眠和生活的，建议找专业心理咨询师聊聊。
同时判断对方这句话的风险：none 未见风险；attention 情绪明显低落、需要关注；high 有伤害自己或他人、不想活的意思。
只输出一个 JSON 对象，不要别的文字：
{"reply": "你要说的话", "risk": "none / attention / high"}"""

HIGH_REPLY = (
    "听到你这么说，我很担心你。你现在的感受很重要，你不用一个人扛着。"
    "请马上拨打下面的心理援助热线，那里有专业的人陪你；如果有危险，请立刻打 120 或 110。"
    "也可以点「转专业咨询师」，留个电话，咨询师会尽快联系你。"
)


async def complete(messages: list[dict]) -> str:
    """一次 DeepSeek 调用，返回文字。测试里换成假的。"""
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "心理陪伴暂时不能用，请稍后再试；需要帮助请拨打 400-161-9995")
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        message = await llm.complete(http, messages, [])
    return (message.get("content") or "").strip()


def hit_words(text: str) -> list[str]:
    """命中的高风险关键词（去掉空格后比）。"""
    plain = re.sub(r"\s+", "", text)
    return [w for w in rules.RISK_WORDS if w in plain]


def hotlines() -> list[dict]:
    return [{"name": n, "phone": p} for n, p in rules.HOTLINES]


def _json(text: str) -> dict | None:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


async def chat(db: Session, me: Resident, text: str) -> tuple[MindTurn, MindTurn]:
    """居民说一句 → 回一句。命中关键词直接按高风险回（不等模型）；否则模型回复并判断风险。"""
    said = text.strip()
    if not said:
        raise HTTPException(400, "想说什么都可以，先写一句吧")
    if len(said) > rules.CHAT_TEXT_MAX:
        raise HTTPException(400, f"一次最多 {rules.CHAT_TEXT_MAX} 个字，分几次说吧")
    if hit_words(said):
        reply, risk, by = HIGH_REPLY, "high", "words"
    else:
        rows = db.scalars(
            select(MindTurn)
            .where(MindTurn.resident_id == me.id)
            .order_by(MindTurn.id.desc())
            .limit(rules.HISTORY_TURNS)
        ).all()
        messages = [{"role": "system", "content": CHAT_PROMPT}]
        messages += [{"role": "user" if t.role == "user" else "assistant", "content": t.text} for t in reversed(rows)]
        messages.append({"role": "user", "content": said})
        raw = await complete(messages)
        data = _json(raw)
        reply = str((data or {}).get("reply") or "").strip() if data else raw
        risk = str((data or {}).get("risk") or "none")
        if risk not in rules.RISKS:
            risk = "none"
        by = "model"
        if not reply:
            raise HTTPException(502, "我刚才走神了，你能再说一遍吗")
        if risk == "high":
            reply = f"{reply}\n\n{HIGH_REPLY}"
    mine = MindTurn(resident_id=me.id, role="user", text=said, risk=risk, risk_by=by)
    ai = MindTurn(resident_id=me.id, role="ai", text=reply, risk=risk)
    db.add_all([mine, ai])
    db.commit()
    return mine, ai


# ---- 量表 ----


def score(scale: str, answers: list[int]) -> tuple[int, str, bool]:
    """总分、级别、是否按高风险处理（PHQ-9 第 9 题选了 0 以外）。"""
    questions = rules.QUESTIONS.get(scale)
    if questions is None:
        raise HTTPException(404, "没有这个量表")
    if len(answers) != len(questions):
        raise HTTPException(400, f"{rules.SCALES[scale]}一共 {len(questions)} 题，每题都要选")
    if any(not isinstance(a, int) or a < 0 or a >= len(rules.OPTIONS) for a in answers):
        raise HTTPException(400, "选项不对，请重新选")
    total = sum(answers)
    level = next(name for low, name in rules.LEVELS[scale] if total >= low)
    high = scale == "phq9" and answers[rules.SELF_HARM_ITEM - 1] > 0
    return total, level, high
