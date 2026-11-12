"""健身教练（D-133，规则见 docs/rules/fitness.md）。

问卷（目标、基础、每次多久、每周几天、有什么器械、伤病）→ DeepSeek 排 4 周计划（`make_plan`，中台核对周数、天数、动作数、时长，
不合格的重排一次，再不行报错）→ 每天练完打卡 → 拍 1～3 张动作照片，千问看图给姿势纠正建议（`form_check`，照片看完就删）。
端侧实时姿态识别（摄像头连续跟踪关节点）一期不做（D-133）。社区健身房、球馆是演示数据。只看自己的。
"""

import asyncio
from datetime import date, timedelta

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..ai import vision
from ..ai.client import AiError
from ..models.fitness import FitnessCheckin, FitnessForm, FitnessPlan, FitnessProfile, FitnessVenue
from ..models.houses import Resident
from ..rules import fitness as rules
from ..timeutil import cn_today, utcnow
from . import scan_photos

SERVICE = "fitness"
LLM_TIMEOUT = 120


# ---- 问卷 ----


def profile_of(db: Session, me: Resident) -> FitnessProfile | None:
    return db.scalar(select(FitnessProfile).where(FitnessProfile.resident_id == me.id))


def save_profile(
    db: Session, me: Resident, goal: str, level: str, minutes: int, days: int, equipment: list[str], limits: str
) -> FitnessProfile:
    if goal not in rules.GOALS:
        raise HTTPException(400, "请选一个目标")
    if level not in rules.LEVELS:
        raise HTTPException(400, "请选现在的运动基础")
    if minutes not in rules.MINUTES:
        raise HTTPException(400, "请选每次能练多久")
    if days not in rules.DAYS_PER_WEEK:
        raise HTTPException(400, "请选每周练几天")
    equipment = list(dict.fromkeys(equipment)) or ["none"]
    if any(e not in rules.EQUIPMENT for e in equipment):
        raise HTTPException(400, "器械选项不对，请刷新再试")
    row = profile_of(db, me) or FitnessProfile(resident_id=me.id)
    row.goal, row.level, row.minutes, row.days_per_week = goal, level, minutes, days
    row.equipment, row.limits, row.updated_at = equipment, limits.strip()[: rules.LIMITS_MAX], utcnow()
    db.add(row)
    db.commit()
    return row


def profile_text(p: FitnessProfile) -> str:
    gear = "、".join(rules.EQUIPMENT[e] for e in p.equipment)
    return (
        f"目标：{rules.GOALS[p.goal]}；基础：{rules.LEVELS[p.level]}；每次 {p.minutes} 分钟；每周 {p.days_per_week} 天；"
        f"器械：{gear}；伤病和注意：{p.limits or '没有'}"
    )


# ---- 排计划 ----


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次 DeepSeek 调用。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def ask(messages: list[dict]) -> str:
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "健身教练暂时不能用，请稍后再试")
    try:
        reply = asyncio.run(_complete(messages, []))
    except httpx.HTTPError as e:
        raise HTTPException(502, "教练暂时连不上，请稍后再试") from e
    return (reply.get("content") or "").strip()


PLAN_PROMPT = """你是社区居民端「健身教练」，给普通居民排在家或社区健身房就能练的训练计划。按居民填的问卷排 {weeks} 周计划，
只输出一个 JSON 对象，不要任何别的文字：
{"summary": "两三句话说这个计划怎么安排、为什么这样排",
 "weeks": [{"week": 1, "focus": "这周练什么，10 个字以内",
            "days": [{"day": 1, "title": "下肢力量", "minutes": 30,
                      "items": [{"name": "徒手深蹲", "amount": "3组×12次", "tip": "膝盖对着脚尖，蹲到大腿和地面平行"}]}]}]}

要求：
- 正好 {weeks} 周；每周正好 {days} 天（day 从 1 编到 {days}），每天 {items_min}～{items_max} 个动作，含热身和拉伸。
- 每天的 minutes 不超过 {minutes} 分钟太多（最多多 {over} 分钟）。
- 只用居民有的器械；没有器械的全用徒手动作。
- 按基础循序渐进：后面的周比前面稍加量，刚开始练的第 1 周要轻松。
- 有伤病的避开会加重的动作，在 tip 里提醒；不要安排高风险动作（如负重深蹲到底、倒立）。
- amount 写「3组×12次」「2组×30秒」「慢跑 10 分钟」这样居民看得懂的；tip 一句话 30 个字以内。"""


def _check_plan(data: dict | None, p: FitnessProfile) -> list[dict] | None:
    """核对模型排的计划，合格的整理好返回，不合格返回 None。"""
    if not data or not isinstance(data.get("weeks"), list) or len(data["weeks"]) != rules.PLAN_WEEKS:
        return None
    weeks = []
    for n, w in enumerate(data["weeks"], 1):
        days = w.get("days") if isinstance(w, dict) else None
        if not isinstance(days, list) or len(days) != p.days_per_week:
            return None
        out_days = []
        for d_no, d in enumerate(days, 1):
            items = d.get("items") if isinstance(d, dict) else None
            if not isinstance(items, list) or not rules.ITEMS_MIN <= len(items) <= rules.ITEMS_MAX:
                return None
            try:
                minutes = int(d.get("minutes") or p.minutes)
            except (TypeError, ValueError):
                return None
            if minutes > p.minutes + rules.MINUTES_OVER or minutes <= 0:
                return None
            clean = [
                {
                    "name": str(i.get("name") or "").strip()[:30],
                    "amount": str(i.get("amount") or "").strip()[:30],
                    "tip": str(i.get("tip") or "").strip()[:60],
                }
                for i in items
                if isinstance(i, dict) and str(i.get("name") or "").strip()
            ]
            if len(clean) != len(items):
                return None
            out_days.append(
                {"day": d_no, "title": str(d.get("title") or "训练").strip()[:20], "minutes": minutes, "items": clean}
            )
        weeks.append({"week": n, "focus": str(w.get("focus") or "").strip()[:20], "days": out_days})
    return weeks


def make_plan(db: Session, me: Resident) -> FitnessPlan:
    """按问卷排计划（十几秒到几十秒）。不合格的重排一次；旧计划停用，打卡记录还在。"""
    p = profile_of(db, me)
    if p is None:
        raise HTTPException(400, "先填一下问卷，再排计划")
    prompt = (
        PLAN_PROMPT.replace("{weeks}", str(rules.PLAN_WEEKS))
        .replace("{days}", str(p.days_per_week))
        .replace("{items_min}", str(rules.ITEMS_MIN))
        .replace("{items_max}", str(rules.ITEMS_MAX))
        .replace("{minutes}", str(p.minutes))
        .replace("{over}", str(rules.MINUTES_OVER))
    )
    messages = [{"role": "system", "content": prompt}, {"role": "user", "content": profile_text(p)}]
    for _ in range(2):
        data = scan_photos.json_of(ask(messages))
        weeks = _check_plan(data, p)
        if weeks is not None:
            break
    else:
        raise HTTPException(502, "这次计划没排好，请稍后再试")
    for old in db.scalars(select(FitnessPlan).where(FitnessPlan.resident_id == me.id, FitnessPlan.active)):
        old.active = False
    plan = FitnessPlan(
        resident_id=me.id,
        summary=str(data.get("summary") or "").strip()[:300],
        weeks=weeks,
        profile={
            "goal": p.goal,
            "level": p.level,
            "minutes": p.minutes,
            "days_per_week": p.days_per_week,
            "equipment": p.equipment,
            "limits": p.limits,
        },
        start_date=cn_today(),
    )
    db.add(plan)
    db.commit()
    return plan


def active_plan(db: Session, me: Resident) -> FitnessPlan | None:
    return db.scalars(
        select(FitnessPlan).where(FitnessPlan.resident_id == me.id, FitnessPlan.active).order_by(FitnessPlan.id.desc())
    ).first()


def checkins(db: Session, plan: FitnessPlan) -> list[FitnessCheckin]:
    return list(db.scalars(select(FitnessCheckin).where(FitnessCheckin.plan_id == plan.id).order_by(FitnessCheckin.id)))


def week_now(plan: FitnessPlan, today: date | None = None) -> int:
    """今天是计划的第几周（过了 4 周按第 4 周）。"""
    days = ((today or cn_today()) - plan.start_date).days
    return min(rules.PLAN_WEEKS, days // 7 + 1)


def next_day(plan: FitnessPlan, done: set[tuple[int, int]], today: date | None = None) -> dict | None:
    """该练哪一天：这周（及以前）还没打卡的第一天；都练完了返回 None。"""
    week = week_now(plan, today)
    for w in plan.weeks[:week]:
        for d in w["days"]:
            if (w["week"], d["day"]) not in done:
                return {"week": w["week"], **d}
    return None


def checkin(db: Session, me: Resident, week: int, day: int, feel: str, minutes: int) -> FitnessCheckin:
    plan = active_plan(db, me)
    if plan is None:
        raise HTTPException(404, "还没有训练计划，先排一个")
    if feel not in rules.FEELS:
        raise HTTPException(400, "选一下练完感觉怎样")
    target = next((d for w in plan.weeks if w["week"] == week for d in w["days"] if d["day"] == day), None)
    if target is None:
        raise HTTPException(400, "计划里没有这一天")
    if week > week_now(plan):
        raise HTTPException(400, f"第 {week} 周还没到，先练这周的")
    done = db.scalar(
        select(FitnessCheckin).where(
            FitnessCheckin.plan_id == plan.id, FitnessCheckin.week == week, FitnessCheckin.day == day
        )
    )
    if done is not None:
        raise HTTPException(409, "这一天已经打过卡了")
    row = FitnessCheckin(
        plan_id=plan.id,
        resident_id=me.id,
        week=week,
        day=day,
        on_date=cn_today(),
        feel=feel,
        minutes=max(0, min(minutes or target["minutes"], 240)),
    )
    db.add(row)
    db.commit()
    return row


def stats(plan: FitnessPlan, rows: list[FitnessCheckin], today: date | None = None) -> dict:
    total = sum(len(w["days"]) for w in plan.weeks)
    due = sum(len(w["days"]) for w in plan.weeks[: week_now(plan, today)])
    return {
        "total": total,
        "done": len(rows),
        "due": due,
        "rate": round(len(rows) * 100 / due) if due else 0,
        "minutes": sum(r.minutes for r in rows),
        "week": week_now(plan, today),
        "trained_today": any(r.on_date == (today or cn_today()) for r in rows),
        "too_hard": sum(r.feel == "hard" for r in rows[-rules.HARD_RECENT :]) >= rules.HARD_HINT,
    }


# ---- 拍照纠正动作 ----

FORM_PROMPT = """你是社区居民端「健身教练」。这是居民自己拍的正在做「{exercise}」的照片（{n} 张，可能是不同角度或动作的不同阶段）。
看照片里的身体姿势，给出纠正建议，只输出一个 JSON 对象，不要任何别的文字：
{"visible": true, "exercise": "你看到的动作", "good": ["做得好的地方，一句话"],
 "fixes": [{"problem": "哪里不对，一句话", "how": "怎么改，一句话，说身体哪个部位往哪动"}],
 "safety": "一句安全提醒，没有写空"}

要求：
- 只根据照片里看得到的姿势说，看不清的部位不要评价；照片里没有人、看不清全身动作的，visible 写 false，fixes 写空列表，在 safety 里说怎么拍（侧面、全身入镜）。
- fixes 最多 {tips} 条，最要紧的（容易受伤的）排前面；没有问题写空列表。
- 用居民听得懂的话，不用「髋铰链」「骨盆前倾」这类术语，非要用就加一句解释。
- 不要评价长相、身材，不要说和动作无关的话。"""


def _strs(value: object, limit: int, n: int) -> list[str]:
    return [str(x).strip()[:limit] for x in (value if isinstance(value, list) else []) if str(x).strip()][:n]


def parse_form(text: str) -> dict:
    data = scan_photos.json_of(text)
    if data is None:
        raise HTTPException(502, "这次没看出来，请换个角度再拍一张")
    fixes = [
        {"problem": str(f.get("problem") or "").strip()[:60], "how": str(f.get("how") or "").strip()[:80]}
        for f in (data.get("fixes") if isinstance(data.get("fixes"), list) else [])
        if isinstance(f, dict) and str(f.get("problem") or "").strip()
    ][: rules.FORM_TIPS_MAX]
    visible = bool(data.get("visible", True))
    return {
        "visible": visible,
        "exercise": str(data.get("exercise") or "").strip()[:20],
        "good": _strs(data.get("good"), 60, 3) if visible else [],
        "fixes": fixes if visible else [],
        "safety": str(data.get("safety") or "").strip()[:80],
    }


def form_check(http: httpx.Client, db: Session, me: Resident, exercise: str, file_ids: list[int]) -> FitnessForm:
    if exercise not in rules.FORM_EXERCISES:
        raise HTTPException(400, "先选是哪个动作")
    prompt = (
        FORM_PROMPT.replace("{exercise}", exercise if exercise != "其他" else "健身动作")
        .replace("{n}", str(len(set(file_ids))))
        .replace("{tips}", str(rules.FORM_TIPS_MAX))
    )
    uploader = scan_photos.uploader_of(me.id)
    with scan_photos.downloaded(db, SERVICE, uploader, file_ids, rules.FORM_PHOTOS_MAX) as paths:
        try:
            if len(paths) == 1:
                result = vision.describe(http, db, paths[0], prompt, caller="fitness-form")
            else:
                result = vision.describe_many(http, db, paths, prompt, caller="fitness-form")
        except AiError as e:
            raise HTTPException(502, "看图服务暂时连不上，请稍后再试") from e
        n = len(paths)
    row = FitnessForm(
        resident_id=me.id, exercise=exercise, photos=n, advice=parse_form(result.text), cost_yuan=result.cost_yuan
    )
    db.add(row)
    db.commit()
    return row


def forms(db: Session, me: Resident) -> list[FitnessForm]:
    return list(
        db.scalars(
            select(FitnessForm).where(FitnessForm.resident_id == me.id).order_by(FitnessForm.id.desc()).limit(30)
        )
    )


def form_of(db: Session, me: Resident, form_id: int) -> FitnessForm:
    row = db.get(FitnessForm, form_id)
    if row is None or row.resident_id != me.id:
        raise HTTPException(404, "没有这次记录")
    return row


# ---- 场馆 ----


def venues(db: Session, kind: str | None) -> list[FitnessVenue]:
    q = select(FitnessVenue)
    if kind:
        if kind not in rules.VENUE_KINDS:
            raise HTTPException(400, "没有这种场馆")
        q = q.where(FitnessVenue.kind == kind)
    return list(db.scalars(q.order_by(FitnessVenue.distance_m, FitnessVenue.id)))


def venue_of(db: Session, venue_id: int) -> FitnessVenue:
    row = db.get(FitnessVenue, venue_id)
    if row is None:
        raise HTTPException(404, "没有这个场馆")
    return row


def plan_end(plan: FitnessPlan) -> date:
    return plan.start_date + timedelta(days=rules.PLAN_WEEKS * 7 - 1)
