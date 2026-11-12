"""法律咨询（D-134，docs/rules/legal.md）：按场景给初步意见、按模板起草文书、约社区律师。

模型调用都经过本文件的 complete()，测试里整个换成假的。
"""

import json
import re
from datetime import date, timedelta

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..models.houses import Resident
from ..models.legal import LegalBooking, LegalCase, LegalTurn
from ..rules import legal as rules
from ..timeutil import cn_today, utcnow

LLM_TIMEOUT = 90
AI_DOC_NOTE = f"（本文书由 AI 生成，{rules.DISCLAIMER}）"

CONSULT_PROMPT = """你是汉阳澍社区居民端「法律咨询」里的法律助手，居民咨询的是「{scene}」方面的问题。
按中华人民共和国现行法律给出初步意见：
- 用居民听得懂的大白话，先说结论，再说理由；信息不够就在意见里说明还需要了解什么。
- laws 只写法律法规的名称和条文号（如「《中华人民共和国民法典》第七百二十二条」），拿不准条文号的只写法律名称，不要编条文。
- steps 写居民下一步可以怎么做，2～4 条，具体可操作（收集什么证据、找哪个部门、打什么电话、时效多久）。
- 涉及人身安全的，steps 第一条写立即报警（110）。
- 案情复杂、金额大或要上法庭的，建议约社区律师当面谈。
只输出一个 JSON 对象，不要别的文字：
{{"opinion": "初步意见，300 字以内", "laws": ["依据的法律"], "steps": ["下一步怎么做"]}}"""

DOC_PROMPT = """你是社区法律助手，按下面居民填的内容起草一份「{name}」。
要求：
- 用通行的格式：标题、正文、落款（签名处和日期留空让居民手写，写成「签名：＿＿＿＿」「日期：＿＿年＿＿月＿＿日」）。
- 只用居民填的内容，没给的信息用「＿＿＿＿」留空，不要编造姓名、身份证号、金额、日期。
- 金额同时写大写和小写。
- 只输出文书正文（纯文本），不要解释、不要 Markdown 符号。

居民填的内容：
{fields}"""


class ModelError(RuntimeError):
    """模型没按要求回。"""


async def complete(messages: list[dict]) -> str:
    """一次 DeepSeek 调用，返回文字。测试里换成假的。"""
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "法律咨询暂时不能用，可以先约社区律师")
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        message = await llm.complete(http, messages, [])
    return (message.get("content") or "").strip()


def is_urgent(text: str) -> bool:
    plain = re.sub(r"\s+", "", text)
    return any(w in plain for w in rules.URGENT_WORDS)


def _json(text: str) -> dict | None:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def _strings(value, limit: int) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(v).strip() for v in value if str(v).strip()][:limit]


def own_case(db: Session, me: Resident, case_id: int) -> LegalCase:
    case = db.get(LegalCase, case_id)
    if case is None or case.resident_id != me.id:
        raise HTTPException(404, "没有这次咨询")
    return case


async def ask(db: Session, me: Resident, scene: str, question: str, case_id: int | None) -> LegalCase:
    """问一句：新开一次咨询（不带 case_id）或接着问。模型给初步意见、依据、下一步。"""
    said = question.strip()
    if not said:
        raise HTTPException(400, "先把遇到的事说一说")
    if len(said) > rules.QUESTION_MAX:
        raise HTTPException(400, f"一次最多 {rules.QUESTION_MAX} 个字，分几次说吧")
    if case_id is not None:
        case = own_case(db, me, case_id)
    else:
        if scene not in rules.SCENES:
            raise HTTPException(400, "先选一个场景")
        case = LegalCase(resident_id=me.id, scene=scene, title=said[:60])
        db.add(case)
        db.flush()
    messages = [{"role": "system", "content": CONSULT_PROMPT.format(scene=rules.SCENES[case.scene])}]
    for t in case.turns[-rules.HISTORY_TURNS :]:
        messages.append({"role": "user" if t.role == "user" else "assistant", "content": t.text})
    messages.append({"role": "user", "content": said})
    raw = await complete(messages)
    data = _json(raw)
    opinion = str(data.get("opinion") or "").strip() if data else raw
    if not opinion:
        raise HTTPException(502, "这个问题没答上来，换个说法再问一次")
    urgent = is_urgent(said)
    steps = _strings((data or {}).get("steps"), 6)
    if urgent and not any(rules.URGENT_PHONE in s for s in steps):
        steps.insert(0, f"人身安全受到威胁时，立即拨打 {rules.URGENT_PHONE} 报警")
    case.turns.append(LegalTurn(role="user", text=said, urgent=urgent))
    case.turns.append(
        LegalTurn(role="ai", text=opinion, laws=_strings((data or {}).get("laws"), 8), steps=steps, urgent=urgent)
    )
    case.updated_at = utcnow()
    db.commit()
    return case


# ---- 文书 ----


def check_fields(template: str, fields: dict[str, str]) -> tuple[str, dict[str, str]]:
    if template not in rules.TEMPLATES:
        raise HTTPException(404, "没有这个文书模板")
    name, wanted = rules.TEMPLATES[template]
    clean: dict[str, str] = {}
    for key, label in wanted:
        value = str(fields.get(key) or "").strip()
        if not value:
            raise HTTPException(400, f"请填写「{label}」")
        if len(value) > rules.FIELD_MAX:
            raise HTTPException(400, f"「{label}」最多 {rules.FIELD_MAX} 个字")
        clean[key] = value
    return name, clean


async def draft(template: str, fields: dict[str, str]) -> str:
    name, wanted = rules.TEMPLATES[template]
    listing = "\n".join(f"- {label}：{fields[key]}" for key, label in wanted)
    text = await complete([{"role": "user", "content": DOC_PROMPT.format(name=name, fields=listing)}])
    text = re.sub(r"^```\w*\n?|\n?```$", "", text.strip()).strip()
    if not text:
        raise HTTPException(502, "文书没写出来，请再试一次")
    return f"{text}\n\n{AI_DOC_NOTE}"


# ---- 约社区律师 ----


def open_days(today: date | None = None) -> list[date]:
    """今天往后 BOOK_DAYS 天里律师坐班的日子（今天也算，时段过没过不细分）。"""
    today = today or cn_today()
    return [
        today + timedelta(days=i)
        for i in range(rules.BOOK_DAYS + 1)
        if (today + timedelta(days=i)).weekday() in rules.LAWYER_WEEKDAYS
    ]


def taken(db: Session, days: list[date]) -> set[tuple[date, str]]:
    rows = db.execute(
        select(LegalBooking.day, LegalBooking.slot).where(LegalBooking.day.in_(days), LegalBooking.status == "booked")
    ).all()
    return {(d, s) for d, s in rows}


def book(db: Session, me: Resident, scene: str, day: date, slot: str, phone: str, summary: str, case_id: int | None):
    if scene not in rules.SCENES:
        raise HTTPException(400, "先选一个场景")
    if slot not in rules.LAWYER_SLOTS or day not in open_days():
        raise HTTPException(400, "律师这个时间不坐班，换一个时间吧")
    if not re.fullmatch(r"1\d{10}", phone.strip()):
        raise HTTPException(400, "请填 11 位手机号，律师要联系您")
    if case_id is not None:
        own_case(db, me, case_id)
    mine = db.scalar(
        select(LegalBooking).where(
            LegalBooking.resident_id == me.id, LegalBooking.status == "booked", LegalBooking.day >= cn_today()
        )
    )
    if mine:
        raise HTTPException(409, "您已经约了一次，咨询完或取消后再约")
    if (day, slot) in taken(db, [day]):
        raise HTTPException(409, "这个时段刚被约走了，换一个吧")
    row = LegalBooking(
        resident_id=me.id,
        scene=scene,
        day=day,
        slot=slot,
        phone=phone.strip(),
        summary=summary.strip(),
        case_id=case_id,
    )
    db.add(row)
    db.commit()
    return row
