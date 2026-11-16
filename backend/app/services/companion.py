"""老人陪伴（D-134，docs/rules/companion.md）：晚辈口吻陪聊并给情绪打标、连着低落告诉家属、读报稿、子女留言、家属看情绪周报。

模型调用都经过本文件的 complete() 和 transcribe()，测试里整个换成假的。
"""

import json
import re
import tempfile
from datetime import timedelta
from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..ai import asr
from ..ai import client as ai_client
from ..models.companion import CompanionAlert, CompanionMessage, CompanionPaper, CompanionTurn
from ..models.houses import Resident
from ..models.notices import Notice
from ..rules import companion as rules
from ..timeutil import cn_date, cn_day_start, cn_today, utcnow
from . import elders, household, notify

SERVICE = "companion"
LLM_TIMEOUT = 60


class ModelError(RuntimeError):
    """模型没按要求回。"""


async def complete(messages: list[dict]) -> str:
    """一次 DeepSeek 调用，返回文字。测试里换成假的。"""
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "陪伴聊天暂时不能用，请稍后再试")
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        message = await llm.complete(http, messages, [])
    return (message.get("content") or "").strip()


def transcribe(db: Session, data: bytes, content_type: str) -> str:
    """录音转文字（百炼 paraformer）。测试里换成假的。"""
    if not config.DASHSCOPE_API_KEY:
        raise HTTPException(503, "语音识别暂时不能用，请打字说")
    with tempfile.TemporaryDirectory(prefix="companion-") as tmp:
        audio = Path(tmp) / f"voice{rules.AUDIO_SUFFIX[content_type]}"
        audio.write_bytes(data)
        with ai_client.new_http() as http:
            return asr.transcribe(http, db, audio, caller=SERVICE).text.strip()


def check_audio(data: bytes, content_type: str) -> str:
    """录音的类型和大小。content_type 可能带 ;codecs=opus，只看前半截。"""
    kind = content_type.split(";")[0].strip().lower()
    if kind not in rules.AUDIO_TYPES:
        raise HTTPException(400, "这段录音的格式不认识，换个浏览器或打字试试")
    if not data:
        raise HTTPException(400, "没录到声音，请按住按钮再说一次")
    if len(data) > rules.VOICE_MB_MAX * 1024 * 1024:
        raise HTTPException(400, f"录音太长了，一次说 {rules.VOICE_SECONDS_MAX} 秒以内")
    return kind


def parse_json(text: str) -> dict:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict):
        raise ModelError(f"模型没有按 JSON 回：{(text or '')[:200]}")
    return data


# ---- 谁能照看谁 ----


def family_of(db: Session, elder: Resident) -> list[Resident]:
    """老人的家属：同户成员（除本人）和老人档案里签了授权书、在居民端绑定过的家属联系人（D-109、D-208）。"""
    found = [r for r in household.members(db, elder) if r.id != elder.id]
    seen = {r.id for r in found} | {elder.id}
    phones = [c.phone for c in elders.family_contacts(db, elder.id)]
    record = elders.elder_of(db, elder.id)
    if phones and record is not None and record.consent_at is not None:
        bound = db.scalars(select(Resident).where(Resident.phone.in_(phones), Resident.activated).order_by(Resident.id))
        found += [r for r in bound if r.id not in seen]
    return found


def elders_of(db: Session, me: Resident) -> list[tuple[Resident, str]]:
    """我能照看的老人：同户成员（household）和我是授权家属的老人（authorized）。"""
    found = [(r, "household") for r in household.members(db, me) if r.id != me.id]
    seen = {r.id for r, _ in found} | {me.id}
    found += [(r, "authorized") for r in elders.authorized_elders(db, me.id) if r.id not in seen]
    return found


def elder_for(db: Session, me: Resident, elder_id: int) -> Resident:
    """家属要看、要留言的老人；不是同户也没授权的和不存在一样 404。"""
    for r, _ in elders_of(db, me):
        if r.id == elder_id:
            return r
    raise HTTPException(404, "没有这位家人")


# ---- 陪伴聊天 ----

CHAT_PROMPT = """你是汉阳澍社区居民端「老人陪伴」里的陪伴晚辈，陪{name}聊天解闷。
说话要求：
- 像孝顺、耐心的晚辈，温和、亲切，称呼对方「您」；可以接对方的方言说法，但回复用普通话。
- 每次回复 1～3 句、60 字以内，句子短，适合念出来；多问一句对方的生活，让对方愿意接着说。
- 不说教、不讲大道理；不给医疗诊断和用药建议。对方说身体不舒服，劝他告诉家里人；说很严重（胸痛、喘不上气、摔倒起不来）就让他马上打 120。
- 对方说想念子女、觉得孤单，先接住情绪，再建议给子女打个电话或去社区活动室坐坐。
只输出一个 JSON 对象，不要别的文字：
{{"reply": "你要说的话", "mood": "对方这句话的情绪：happy 开心 / calm 平稳 / low 低落 / lonely 孤独"}}"""


def history(db: Session, resident_id: int) -> list[CompanionTurn]:
    rows = db.scalars(
        select(CompanionTurn)
        .where(CompanionTurn.resident_id == resident_id)
        .order_by(CompanionTurn.id.desc())
        .limit(rules.HISTORY_TURNS)
    ).all()
    return list(reversed(rows))


async def chat(db: Session, me: Resident, text: str, source: str) -> tuple[CompanionTurn, CompanionTurn, int]:
    """老人说一句 → 陪伴回一句，给老人这句打情绪；连着低落告诉家属。返回（老人这句、回复、告诉了几位家属）。"""
    said = text.strip()
    if not said:
        raise HTTPException(400, "先说点什么吧")
    if len(said) > rules.CHAT_TEXT_MAX:
        raise HTTPException(400, f"一次最多说 {rules.CHAT_TEXT_MAX} 个字，分几次说吧")
    messages = [{"role": "system", "content": CHAT_PROMPT.format(name=me.name)}]
    for t in history(db, me.id):
        messages.append({"role": "user" if t.role == "elder" else "assistant", "content": t.text})
    messages.append({"role": "user", "content": said})
    raw = await complete(messages)
    try:
        data = parse_json(raw)
        reply = str(data.get("reply") or "").strip()
        mood = str(data.get("mood") or "")
    except ModelError:
        reply, mood = raw, ""  # 没按 JSON 回：整段当回复，情绪按平稳记
    if not reply:
        raise HTTPException(502, "没听清您的话，再说一遍好吗")
    if mood not in rules.MOODS:
        mood = "calm"
    mine = CompanionTurn(resident_id=me.id, role="elder", text=said, source=source, mood=mood)
    ai = CompanionTurn(resident_id=me.id, role="ai", text=reply)
    db.add_all([mine, ai])
    db.flush()
    told = maybe_alert(db, me)
    db.commit()
    return mine, ai, told


def maybe_alert(db: Session, elder: Resident) -> int:
    """最近连着 LOW_STREAK 句都低落或孤独，且 ALERT_GAP_HOURS 内没提醒过，告诉家属。返回告诉了几位。"""
    moods = db.scalars(
        select(CompanionTurn.mood)
        .where(CompanionTurn.resident_id == elder.id, CompanionTurn.role == "elder")
        .order_by(CompanionTurn.id.desc())
        .limit(rules.LOW_STREAK)
    ).all()
    if len(moods) < rules.LOW_STREAK or any(m not in rules.LOW_MOODS for m in moods):
        return 0
    since = utcnow() - timedelta(hours=rules.ALERT_GAP_HOURS)
    recent = db.scalar(
        select(func.count())
        .select_from(CompanionAlert)
        .where(CompanionAlert.resident_id == elder.id, CompanionAlert.created_at >= since)
    )
    if recent:
        return 0
    family = family_of(db, elder)
    word = rules.MOODS[moods[0]]
    for r in family:
        notify.send(
            db,
            biz=SERVICE,
            title=f"{elder.name}最近有点{word}",
            body=f"{elder.name}这几次和陪伴聊天，情绪都比较{word}。方便的话打个电话、回家看看，或者在「老人陪伴」里给他留句话。",
            link=f"/s/companion/family?e={elder.id}",
            channels=rules.FAMILY_CHANNELS,
            resident=r,
        )
    db.add(CompanionAlert(resident_id=elder.id, mood=moods[0], told=len(family)))
    return len(family)


# ---- 读报 ----

PAPER_PROMPT = """你是社区「老人陪伴」里给老人读报的晚辈。把下面的社区通知整理成一段念给老人听的话，再讲 {tips} 条和今天时节相关的生活常识（养生、防骗、出行安全这类）。
要求：
- 开头问声好，说今天是 {today}；口语、句子短，一条一段，整篇 400 字以内。
- 社区通知只讲给出的内容，不要编；没有通知就直接讲常识。
- 不要编造时事新闻，不讲具体的新闻事件和数字。
- 只输出要念的正文，不要标题、不要序号符号。

社区通知：
{notices}"""


def notices_for_paper(db: Session) -> list[Notice]:
    return list(
        db.scalars(select(Notice).where(Notice.published).order_by(Notice.created_at.desc()).limit(rules.PAPER_NOTICES))
    )


async def paper(db: Session, me: Resident) -> CompanionPaper:
    """今天的读报稿：已经生成过就直接用，没有就让模型写一份。"""
    today = cn_today()
    row = db.scalar(select(CompanionPaper).where(CompanionPaper.resident_id == me.id, CompanionPaper.day == today))
    if row:
        return row
    notices = notices_for_paper(db)
    listing = "\n".join(f"- {n.title}：{(n.body or '')[:200]}" for n in notices) or "（今天没有通知）"
    weekday = "一二三四五六日"[today.weekday()]
    prompt = PAPER_PROMPT.format(
        tips=rules.PAPER_TIPS, today=f"{today.month} 月 {today.day} 日，星期{weekday}", notices=listing
    )
    text = await complete([{"role": "user", "content": prompt}])
    if not text:
        raise HTTPException(502, "今天的报还没准备好，等会儿再点一下")
    row = CompanionPaper(resident_id=me.id, day=today, text=text)
    db.add(row)
    db.commit()
    return row


# ---- 家属看的情绪周报 ----


def report(db: Session, elder: Resident) -> dict:
    """最近 REPORT_DAYS 天：每天各种情绪几次、聊了几句；提醒过家属几次。不给聊天内容。"""
    today = cn_today()
    first = today - timedelta(days=rules.REPORT_DAYS - 1)
    rows = db.execute(
        select(CompanionTurn.created_at, CompanionTurn.mood).where(
            CompanionTurn.resident_id == elder.id,
            CompanionTurn.role == "elder",
            CompanionTurn.created_at >= cn_day_start(first),
        )
    ).all()
    days = {first + timedelta(days=i): dict.fromkeys(rules.MOODS, 0) for i in range(rules.REPORT_DAYS)}
    for at, mood in rows:
        day = cn_date(at)
        if day in days and mood in rules.MOODS:
            days[day][mood] += 1
    alerts = db.scalar(
        select(func.count())
        .select_from(CompanionAlert)
        .where(CompanionAlert.resident_id == elder.id, CompanionAlert.created_at >= cn_day_start(first))
    )
    total = {m: sum(d[m] for d in days.values()) for m in rules.MOODS}
    talks = sum(total.values())
    low = sum(total[m] for m in rules.LOW_MOODS)
    return {
        "elder": {"id": elder.id, "name": elder.name},
        "days": [{"day": d.isoformat(), "moods": counts, "talks": sum(counts.values())} for d, counts in days.items()],
        "total": total,
        "talks": talks,
        "low_share": round(low / talks, 2) if talks else 0,
        "alerts": alerts or 0,
        "moods": rules.MOODS,
    }


def unplayed(db: Session, elder_id: int) -> int:
    since = utcnow() - timedelta(days=rules.MESSAGE_KEEP_DAYS)
    return (
        db.scalar(
            select(func.count())
            .select_from(CompanionMessage)
            .where(
                CompanionMessage.elder_id == elder_id,
                CompanionMessage.played_at.is_(None),
                CompanionMessage.created_at >= since,
            )
        )
        or 0
    )
