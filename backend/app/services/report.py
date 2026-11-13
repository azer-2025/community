"""报告解读（D-133，规则见 docs/rules/report.md）。

拍照 / 上传 1～6 页 → 每页用千问文字识别（vision.ocr）认出全文 → DeepSeek 把全文抽成结构化指标（名称、结果、单位、参考范围、偏高偏低），
每项用大白话解释，标出要复查的和建议看哪个科 → 中台再核一遍：结果和参考范围都是数的按范围重算偏高偏低，科室只认 rules.DEPARTMENTS
→ 存一份报告，照片删掉。解读是 AI 生成的，页面标「AI 生成」和「仅供参考，不替代医生诊断」。

谁能看（`patient_of`）：本人、老人档案里签了授权书的家属（D-208）；同户成员也不能看，别人和不存在一样 404。
"""

import asyncio
import re
from datetime import date

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..ai import vision
from ..ai.client import AiError
from ..models.houses import Resident
from ..models.report import Report
from ..rules import report as rules
from . import elders, scan_photos

SERVICE = "report"
LLM_TIMEOUT = 90


# ---- 谁能看 ----


def can_see(db: Session, me: Resident, patient: Resident) -> bool:
    return patient.id == me.id or elders.is_authorized_family(db, patient.id, me.id)


def patient_of(db: Session, me: Resident, resident_id: int | None) -> Resident:
    patient = me if resident_id is None else db.get(Resident, resident_id)
    if patient is None or not can_see(db, me, patient):
        raise HTTPException(404, "没有这位居民")
    return patient


def people(db: Session, me: Resident) -> list[tuple[Resident, str]]:
    """能看的人：自己、我是授权家属的老人。"""
    return [(me, "me")] + [(r, "authorized") for r in elders.authorized_elders(db, me.id) if r.id != me.id]


# ---- 模型 ----


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次 DeepSeek 调用。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def ask(messages: list[dict]) -> str:
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "报告解读暂时不能用，请稍后再试")
    try:
        reply = asyncio.run(_complete(messages, []))
    except httpx.HTTPError as e:
        raise HTTPException(502, "解读服务暂时连不上，请稍后再试") from e
    return (reply.get("content") or "").strip()


INTERPRET_PROMPT = """你是社区居民端「报告解读」助手，给不懂医学的居民（很多是老人）解释体检报告、化验单。
下面是居民拍的报告用文字识别认出来的全文（可能有错字、表格错位）。请把报告里的检查指标整理出来，只输出一个 JSON 对象，不要任何别的文字：
{"readable": true, "kind": "lab", "title": "血常规", "hospital": "医院名，没有写空", "report_date": "2026-11-02 或空",
 "items": [{"name": "白细胞计数", "value": "11.2", "unit": "10^9/L", "range": "3.5-9.5", "flag": "high",
            "plain": "白细胞是身体里抵抗细菌的兵，偏高常见于近期有炎症或感冒", "recheck": true}],
 "rechecks": [{"item": "白细胞计数", "why": "比正常高一些，过 1～2 周再查一次看看降没降", "department": "全科"}],
 "summary": "用两三句大白话总的说一说：大部分正常，哪几项要留意，下一步怎么办",
 "urgent": false}

要求：
- kind：体检报告写 checkup，化验单写 lab，B 超、CT、心电图这类检查报告写 imaging。
- items 照报告上的顺序，一项指标一条；value、unit、range 照报告上印的抄，不要换算；没有参考范围的 range 写空字符串。
- flag：报告上标了↑或 H、或结果高于参考范围写 high；标了↓或 L、或低于参考范围写 low；阳性、检出、影像所见异常写 abnormal；其他写 normal。
- plain：每项一句大白话，30～60 个字，先说这项是看什么的，异常的再说可能和什么有关；不要下诊断，不要说「你得了某某病」。
- recheck：偏高偏低明显、或有临床意义的写 true；轻微波动、一般不用管的写 false。
- rechecks：要复查或要看医生的项目，最要紧的排前面，最多 8 条；department 只能从这些里选一个：{departments}。
- urgent：有明显危险的结果（如血钾、血糖、血红蛋白严重异常，危急值，影像提示占位）写 true，summary 里说清楚「建议尽快到医院就诊」。
- 看不出是医疗报告、或者认出来的字太乱整理不出指标的，readable 写 false，items 写空列表。
- 只根据报告上的内容说，不要编报告上没有的指标。"""


def _text(value: object, limit: int) -> str:
    return str(value or "").strip()[:limit]


NUM = r"-?\d+(?:\.\d+)?"


def range_flag(value: str, ref: str) -> str | None:
    """结果和参考范围都是数的，按范围算偏高偏低；算不出来（阴性、<5、没写范围）返回 None，照模型标的。"""
    v = re.fullmatch(rf"\s*({NUM})\s*", value or "")
    if not v:
        return None
    x = float(v.group(1))
    both = re.fullmatch(rf"\s*({NUM})\s*(?:-|－|~|～|—|至)\s*({NUM})\s*", ref or "")
    if both:
        low, high = float(both.group(1)), float(both.group(2))
        return "high" if x > high else "low" if x < low else "normal"
    upper = re.fullmatch(rf"\s*(?:<|＜|≤|<=)\s*({NUM})\s*", ref or "")
    if upper:
        return "high" if x > float(upper.group(1)) else "normal"
    lower = re.fullmatch(rf"\s*(?:>|＞|≥|>=)\s*({NUM})\s*", ref or "")
    if lower:
        return "low" if x < float(lower.group(1)) else "normal"
    return None


def _date(value: object) -> date | None:
    try:
        return date.fromisoformat(str(value or "").strip()[:10])
    except ValueError:
        return None


def normalize(data: dict) -> dict:
    """模型回的 JSON → 存库的样子；偏高偏低按参考范围重算，科室不在清单里的按全科。"""
    items = []
    for raw in data.get("items") or []:
        if not isinstance(raw, dict) or not _text(raw.get("name"), rules.ITEM_NAME_MAX):
            continue
        value, ref = _text(raw.get("value"), 40), _text(raw.get("range"), 40)
        flag = raw.get("flag") if raw.get("flag") in rules.FLAGS else "normal"
        flag = range_flag(value, ref) or flag
        items.append(
            {
                "name": _text(raw.get("name"), rules.ITEM_NAME_MAX),
                "value": value,
                "unit": _text(raw.get("unit"), 20),
                "range": ref,
                "flag": flag,
                "plain": _text(raw.get("plain"), rules.PLAIN_MAX),
                "recheck": bool(raw.get("recheck")) and flag != "normal",
            }
        )
    items = items[: rules.ITEMS_MAX]
    rechecks = []
    for raw in data.get("rechecks") or []:
        if not isinstance(raw, dict):
            continue
        item = _text(raw.get("item"), rules.ITEM_NAME_MAX)
        dept = raw.get("department") if raw.get("department") in rules.DEPARTMENTS else rules.DEFAULT_DEPARTMENT
        if item:
            rechecks.append({"item": item, "why": _text(raw.get("why"), rules.PLAIN_MAX), "department": dept})
    # 模型标了要复查、却没写进 rechecks 的，补上（建议先看全科）
    listed = {r["item"] for r in rechecks}
    rechecks += [
        {"item": i["name"], "why": f"结果{rules.FLAGS[i['flag']]}，建议复查", "department": rules.DEFAULT_DEPARTMENT}
        for i in items
        if i["recheck"] and i["name"] not in listed
    ]
    kind = data.get("kind") if data.get("kind") in rules.KINDS else "lab"
    return {
        "readable": bool(data.get("readable", True)) and bool(items),
        "kind": kind,
        "title": _text(data.get("title"), 60) or rules.KINDS[kind],
        "hospital": _text(data.get("hospital"), 60),
        "report_date": _date(data.get("report_date")),
        "items": items,
        "rechecks": rechecks[: rules.RECHECK_MAX],
        "summary": _text(data.get("summary"), 400),
        "urgent": bool(data.get("urgent")),
    }


def interpret(text: str) -> dict:
    prompt = INTERPRET_PROMPT.replace("{departments}", "、".join(rules.DEPARTMENTS))
    messages = [{"role": "system", "content": prompt}, {"role": "user", "content": f"报告全文：\n{text}"}]
    data = scan_photos.json_of(ask(messages))
    if data is None:
        raise HTTPException(502, "这次没解读出来，请稍后再试")
    return normalize(data)


def create(http: httpx.Client, db: Session, me: Resident, patient: Resident, file_ids: list[int], note: str) -> Report:
    """识别、解读、存一份报告（几十秒）。照片认完就删；认不出指标的不存，提示重拍。"""
    uploader = scan_photos.uploader_of(me.id)
    pages, cost = [], 0.0
    with scan_photos.downloaded(db, SERVICE, uploader, file_ids, rules.PAGES_MAX) as paths:
        for path in paths:
            try:
                got = vision.ocr(http, db, path, caller="report-ocr")
            except AiError as e:
                raise HTTPException(502, "文字识别服务暂时连不上，请稍后再试") from e
            pages.append(got.text)
            cost += got.cost_yuan
    text = "\n\n".join(f"【第 {n} 页】\n{t}" for n, t in enumerate(pages, 1))
    if len(text.strip()) < 10:
        raise HTTPException(422, "照片上没认出字，请把报告放平、拍清楚再试")
    out = interpret(text)
    if not out.pop("readable"):
        raise HTTPException(422, "没认出这是体检报告或化验单，请拍清楚有指标和结果的那几页")
    row = Report(
        resident_id=patient.id, uploaded_by=me.id, pages=len(pages), cost_yuan=round(cost, 4), note=note[:200], **out
    )
    db.add(row)
    db.commit()
    return row


def reports(db: Session, patient: Resident) -> list[Report]:
    return list(
        db.scalars(
            select(Report).where(Report.resident_id == patient.id).order_by(Report.created_at.desc(), Report.id.desc())
        )
    )


def report_of(db: Session, me: Resident, report_id: int) -> Report:
    row = db.get(Report, report_id)
    if row is None or not can_see(db, me, db.get(Resident, row.resident_id)):
        raise HTTPException(404, "没有这份报告")
    return row


def remove(db: Session, me: Resident, report_id: int) -> None:
    """删报告：本人或传的人能删。"""
    row = report_of(db, me, report_id)
    if me.id not in (row.resident_id, row.uploaded_by):
        raise HTTPException(403, "只有本人或上传的人能删")
    db.delete(row)
    db.commit()
