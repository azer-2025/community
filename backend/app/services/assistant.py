"""私人助理（A，D-136）：一句话解析成日程 / 提醒 / 待办草稿，存事项时算提醒时间，到点发站内信，起草邮件和消息。

一句话建事项：大模型只出草稿（kind、标题、日期、时间、提前多久提醒），居民在确认页核对改好才存（POST /items）。
到点提醒：定时任务 assistant.remind 每分钟看一次到点的事项，发站内信（notify.send，渠道 app），链到事项详情。
"""

import json
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.assistant import AssistantItem
from ..models.houses import Resident
from ..rules import assistant as rules
from ..timeutil import CN, cn_date
from . import jobs, notify
from .writing import json_reply

SERVICE = "assistant"
WEEKDAYS = "一二三四五六日"


def to_utc(day: date, hhmm: str) -> datetime:
    """北京日期 + HH:MM → 库里用的不带时区 UTC。"""
    hh, mm = (int(x) for x in hhmm.split(":"))
    return datetime.combine(day, time(hh, mm), CN).astimezone(UTC).replace(tzinfo=None)


def cn_hhmm(value: datetime | None) -> str:
    return value.replace(tzinfo=UTC).astimezone(CN).strftime("%H:%M") if value else ""


def valid_hhmm(text: str) -> bool:
    try:
        hh, mm = text.split(":")
        return len(hh) == len(mm) == 2 and 0 <= int(hh) < 24 and 0 <= int(mm) < 60
    except ValueError:
        return False


# ---- 一句话解析 ----

PARSE_SYSTEM = """你帮居民把一句话整理成私人助理里的一条事项。现在是北京时间 {now}（星期{weekday}）。
只输出一个 JSON 对象，不要任何别的文字：
{{"kind": "event 或 reminder 或 todo", "title": "简短标题", "date": "YYYY-MM-DD，没说就空字符串",
 "time": "HH:MM 24 小时制，没说就空字符串", "end_time": "HH:MM，没说就空字符串",
 "remind_before": 提前几分钟提醒（整数，没说就 null）, "note": "补充说明，没有就空字符串"}}

判断：
- 有具体时间要去做、要参加的事（看病、开会、聚餐、接孩子）是 event；只是到点叫一声的（吃药、关火、交费）是 reminder；
  要办但没定几点的（买菜、交材料、打电话给谁）是 todo。
- 「明天」「后天」「下周三」按现在换算成日期；「下午三点」是 15:00，「晚上八点」是 20:00；「早上」没说几点不要猜。
- 「提前半小时提醒我」是 30，「提前一天」是 1440。
- 标题不超过 {title_max} 个字，保留谁、做什么，如「带妈妈去医院」；地点、要带的东西写进 note。"""


@dataclass
class Parsed:
    kind: str
    title: str
    day: date | None
    time: str
    end_time: str
    remind_before: int | None
    note: str
    missing: list[str]


def parse_messages(said: str, now: datetime) -> list[dict[str, str]]:
    local = now.replace(tzinfo=UTC).astimezone(CN)
    system = PARSE_SYSTEM.format(
        now=local.strftime("%Y-%m-%d %H:%M"), weekday=WEEKDAYS[local.weekday()], title_max=rules.TITLE_MAX
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": said}]


def nearest_remind(minutes: int) -> int:
    return min(rules.REMIND_BEFORE, key=lambda m: abs(m - minutes))


def parse(reply: str, said: str) -> Parsed:
    """模型回复 → 草稿。认不出的字段留空让居民补，不硬猜；回复不是 JSON 抛 ValueError。"""
    data = json_reply(reply)
    kind = data.get("kind") if data.get("kind") in rules.KINDS else "todo"
    title = str(data.get("title") or "").strip()[: rules.TITLE_MAX] or said[: rules.TITLE_MAX]
    try:
        day = date.fromisoformat(str(data.get("date") or "")) if data.get("date") else None
    except ValueError:
        day = None
    at = str(data.get("time") or "")
    at = at if valid_hhmm(at) else ""
    end = str(data.get("end_time") or "")
    end = end if valid_hhmm(end) and at and end > at else ""
    before = data.get("remind_before")
    if isinstance(before, int | float) and not isinstance(before, bool) and before >= 0 and at:
        remind = nearest_remind(int(before))
    else:
        remind = rules.DEFAULT_REMIND_BEFORE[kind] if at else None
    missing = []
    if kind in ("event", "reminder") and not day:
        missing.append("day")
    if kind == "reminder" and not at:
        missing.append("time")
    note = str(data.get("note") or "").strip()[: rules.NOTE_MAX]
    return Parsed(kind, title, day, at, end, remind, note, missing)


# ---- 存事项 ----


def apply(item: AssistantItem, fields: dict, now: datetime) -> None:
    """校验并写入居民确认 / 修改后的字段，重算提醒时间。时间已经过了的不提醒（不补发）。"""
    kind, day, at, end = fields["kind"], fields["day"], fields["time"], fields["end_time"]
    if kind not in rules.KINDS:
        raise HTTPException(400, "选日程、提醒或待办")
    title = fields["title"].strip()
    if not title:
        raise HTTPException(400, "标题要写")
    if len(title) > rules.TITLE_MAX or len(fields["note"]) > rules.NOTE_MAX:
        raise HTTPException(400, f"标题最多 {rules.TITLE_MAX} 个字，备注最多 {rules.NOTE_MAX} 个字")
    if kind in ("event", "reminder") and not day:
        raise HTTPException(400, "选一下哪天")
    if kind == "reminder" and not at:
        raise HTTPException(400, "提醒要选几点")
    for t in (at, end):
        if t and not valid_hhmm(t):
            raise HTTPException(400, "时间要写成 HH:MM")
    if at and not day:
        raise HTTPException(400, "定了几点也要选哪天")
    if end and (not at or end <= at):
        raise HTTPException(400, "结束时间要晚于开始时间")
    before = fields["remind_before"]
    if before is not None and before not in rules.REMIND_BEFORE:
        raise HTTPException(400, "提前提醒的时间选得不对")
    item.kind, item.title, item.note, item.day = kind, title, fields["note"].strip(), day
    item.start_at = to_utc(day, at) if at else None
    item.end_at = to_utc(day, end) if end else None
    item.remind_before = before if at else None
    remind_at = item.start_at - timedelta(minutes=before) if item.start_at and before is not None else None
    item.remind_at = remind_at if remind_at and remind_at > now else None
    item.reminded_at = None
    item.updated_at = now


def today_of(db: Session, me: Resident, now: datetime) -> dict[str, list[AssistantItem]]:
    """今天：今天的日程和提醒（按时间排），没做完的待办（今天及以前的、没定日子的），今天勾掉的待办。"""
    today = cn_date(now)
    rows = list(db.scalars(select(AssistantItem).where(AssistantItem.resident_id == me.id)))
    sched = sorted(
        (r for r in rows if r.kind != "todo" and r.day == today),
        key=lambda r: (r.start_at is not None, cn_hhmm(r.start_at)),
    )
    todos = [r for r in rows if r.kind == "todo" and not r.done and (r.day is None or r.day <= today)]
    todos.sort(key=lambda r: (r.day or date.max, cn_hhmm(r.start_at) or "99:99", r.id))
    done = [r for r in rows if r.kind == "todo" and r.done and r.done_at and cn_date(r.done_at) == today]
    later = sorted(
        (r for r in rows if r.day and r.day > today and not r.done),
        key=lambda r: (r.day, cn_hhmm(r.start_at)),
    )
    return {"schedule": sched, "todos": todos, "done": done, "upcoming": later[:5]}


# ---- 到点提醒 ----


def remind_text(item: AssistantItem) -> tuple[str, str]:
    title = f"{rules.KINDS[item.kind]}：{item.title}"
    at = cn_hhmm(item.start_at)
    when = f"{item.day.month} 月 {item.day.day} 日 {at}" if item.day else at
    body = f"{when}，{item.title}" + (f"。{item.note}" if item.note else "")
    return title, body


@jobs.every("assistant.remind", minutes=rules.REMIND_EVERY_MINUTES)
def remind(db: Session, now: datetime) -> int:
    """私人助理到点提醒：发站内信。"""
    since = now - timedelta(minutes=rules.REMIND_LATE_MAX_MINUTES)
    due = db.scalars(
        select(AssistantItem).where(
            AssistantItem.remind_at <= now,
            AssistantItem.remind_at >= since,
            AssistantItem.reminded_at.is_(None),
            AssistantItem.done.is_(False),
        )
    ).all()
    for item in due:
        who = db.get(Resident, item.resident_id)
        if who is None or not who.activated:
            continue
        title, body = remind_text(item)
        notify.send(
            db,
            biz=SERVICE,
            title=title,
            body=body,
            link=f"/s/assistant/i/{item.id}",
            channels=rules.REMIND_CHANNELS,
            resident=who,
        )
        item.reminded_at = now
    return len(due)


# ---- 起草 ----


def draft_messages(kind: str, scene: str, tone: str, to: str, points: str) -> list[dict[str, str]]:
    shape = (
        '{"subject": "邮件主题，二十个字以内", "content": "邮件正文，带称呼和落款"}'
        if kind == "email"
        else '{"subject": "", "content": "一条微信消息，口语一些，分成两三小段"}'
    )
    system = (
        f"你帮居民起草一封{rules.DRAFT_KINDS[kind]}，用途是「{rules.DRAFT_SCENES[scene]}」，语气{rules.DRAFT_TONES[tone]}。\n"
        "- 只用居民给的要点，不编造具体的日期、数字、人名；缺的用【】留空，如【日期】。\n"
        "- 用简体中文，不用 Markdown。\n"
        f"只输出一个 JSON 对象，不要任何别的文字：{shape}"
    )
    user = (f"发给：{to}\n" if to else "") + f"要点：{points}"
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def parse_draft(reply: str) -> tuple[str, str]:
    try:
        data = json_reply(reply)
        return str(data.get("subject") or "").strip()[:100], str(data.get("content") or "").strip()
    except (ValueError, json.JSONDecodeError):
        return "", reply.strip()
