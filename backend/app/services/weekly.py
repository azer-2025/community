"""学情周报（D-135，docs/rules/kids_learning.md「学情周报」）：给家长汇总孩子一周在成长伙伴、口语陪练、作文批改、绘本伴读里的学习，
模型写一段家长看得懂的点评和下周建议，按年龄和薄弱点推荐社区托管与兴趣班。

成长伙伴的数字用 study 已有的 week_summary（只读，不改成长伙伴的表）；时长是儿童模式的总时长（几个儿童服务共用一份）。
"""

import json
import re
from collections import Counter
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.essay import EssayReview
from ..models.picturebook import Picturebook
from ..models.speaking import SpeakingPractice
from ..models.study import ChildProfile
from ..models.weekly import WeeklyOrg
from ..rules import kids_learning as rules
from ..rules.children import GRADES
from ..timeutil import cn_day_start
from .study import Complete, blocked_category, week_summary


class ModelError(RuntimeError):
    """模型没按格式回。"""


def week_start_of(day: date) -> date:
    return day - timedelta(days=day.weekday())


def age_of(child: ChildProfile) -> int:
    """按年级估年龄：一年级 7 岁，往上一年加一岁。"""
    return 7 + GRADES.index(child.grade) if child.grade in GRADES else 9


def summary(db: Session, child: ChildProfile, week_start: date) -> dict:
    """一周（周一到周日，北京时间）的汇总。"""
    start, end = cn_day_start(week_start), cn_day_start(week_start + timedelta(days=7))
    s = week_summary(db, child, week_start)

    practices = list(
        db.scalars(
            select(SpeakingPractice).where(
                SpeakingPractice.child_id == child.id,
                SpeakingPractice.created_at >= start,
                SpeakingPractice.created_at < end,
            )
        )
    )
    scored = [p.score for p in practices if p.score is not None]
    said = [t for p in practices for t in p.turns if t.role == "child" and t.guard != "blocked"]
    mistakes = Counter(e["right"] for t in said for e in t.errors if e.get("right"))
    speaking = {
        "practices": len(practices),
        "sentences": len(said),
        "avg": round(sum(scored) / len(scored)) if scored else None,
        "scenes": list(dict.fromkeys(p.scene.title for p in practices)),
        "fix": [k for k, _ in mistakes.most_common(3)],
    }

    reviews = list(
        db.scalars(
            select(EssayReview).where(
                EssayReview.child_id == child.id,
                EssayReview.created_at >= start,
                EssayReview.created_at < end,
                EssayReview.status == "done",
            )
        )
    )
    escores = [r.score for r in reviews if r.score is not None]
    essay = {
        "count": len(reviews),
        "avg": round(sum(escores) / len(escores)) if escores else None,
        "items": [{"title": r.title, "score": r.score, "band": r.band} for r in reviews],
        "typos": sum(len(r.typos) for r in reviews),
    }

    books = list(
        db.scalars(
            select(Picturebook).where(
                Picturebook.child_id == child.id, Picturebook.created_at >= start, Picturebook.created_at < end
            )
        )
    )
    answered = [b for b in books if b.read_at and b.answers]
    right = sum(a == q["answer"] for b in answered for a, q in zip(b.answers, b.questions, strict=False))
    total = sum(len(b.questions) for b in answered)
    picturebook = {
        "books": len([b for b in books if b.status == "done"]),
        "read": len(answered),
        "titles": [b.title for b in books if b.status == "done"],
        "quiz": f"{right}/{total}" if total else "",
    }

    weak = list(s["weak"])
    if speaking["avg"] is not None and speaking["avg"] < rules.SPEAKING_BANDS["不错"]:
        weak.append("英语口语")
    if essay["avg"] is not None and essay["avg"] < rules.ESSAY_BANDS["二类文"]:
        weak.append("作文")
    return {
        "week_start": s["week_start"],
        "week_end": s["week_end"],
        "minutes": s["minutes"],
        "total_minutes": s["total_minutes"],
        "days_used": s["days_used"],
        "study": {k: s[k] for k in ("questions", "solved", "subjects", "weak", "explained", "blocked")},
        "speaking": speaking,
        "essay": essay,
        "picturebook": picturebook,
        "weak": weak,
    }


# 薄弱点 / 用得少的 → 兴趣班的擅长标签
NEEDS = {"英语口语": "英语", "作文": "作文", "阅读": "阅读"}


def needs_of(data: dict) -> list[str]:
    """推荐机构要对上的标签：薄弱点对应的、这周没怎么练的、成长伙伴里问得最多的科目。"""
    tags = [NEEDS.get(w, w) for w in data["weak"]]
    if not data["speaking"]["practices"]:
        tags.append("英语")
    if not data["picturebook"]["books"]:
        tags.append("阅读")
    tags.extend(data["study"]["subjects"].keys())
    tags.append("作业辅导")
    return list(dict.fromkeys(tags))


def pick_orgs(db: Session, child: ChildProfile, data: dict) -> list[WeeklyOrg]:
    """按年龄筛，按对上的标签多少排（标签越靠前越要紧），最多 3 家；托管至少留一家。"""
    age = age_of(child)
    needs = needs_of(data)
    rows = db.scalars(
        select(WeeklyOrg).where(WeeklyOrg.active, WeeklyOrg.age_min <= age, WeeklyOrg.age_max >= age)
    ).all()

    def score(o: WeeklyOrg) -> tuple:
        hits = [needs.index(t) for t in o.tags if t in needs]
        return (-len(hits), min(hits) if hits else 99, o.id)

    ranked = sorted(rows, key=score)
    picked = ranked[: rules.ORGS_MAX]
    if picked and not any(o.kind == "托管" for o in picked):
        care = next((o for o in ranked if o.kind == "托管"), None)
        if care:
            picked[-1] = care
    return picked


PROMPT = """你是社区的儿童学习顾问，给家长写孩子这一周的学情点评。孩子称呼：{nickname}，{grade}。
下面是这一周孩子在社区居民端几个儿童学习服务里的使用数据（JSON）。请：
- 写一段 120～200 字的点评（comment），先肯定进步和亮点，再说需要关注的地方，用家长看得懂的大白话，不用术语，不制造焦虑。
  没用过的服务不要编造数据；用得少就温和地提一句。
- 给下周 {advice} 条具体可做的建议（advice），每条一句话，家长在家就能做（比如每天睡前读一本绘本、周末陪孩子练一次点餐英语）。
- 不推荐任何具体的商家、课程、产品，不出现网址。
只输出一个 JSON 对象：{{"comment": "", "advice": ["", "", ""]}}"""


async def comment(complete: Complete, child: ChildProfile, data: dict) -> tuple[str, list[str]]:
    messages = [
        {
            "role": "system",
            "content": PROMPT.format(nickname=child.nickname, grade=child.grade, advice=rules.ADVICE_COUNT),
        },
        {"role": "user", "content": json.dumps(data, ensure_ascii=False)},
    ]
    text = (await complete(messages, [])).get("content") or ""
    match = re.search(r"\{.*\}", text, re.S)
    try:
        got = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        got = None
    if not isinstance(got, dict) or not str(got.get("comment") or "").strip():
        raise ModelError(f"周报点评不是要的格式：{text[:200]}")
    words = str(got["comment"]).strip()
    advice = [str(a).strip() for a in got.get("advice") or [] if str(a).strip()][: rules.ADVICE_COUNT]
    if blocked_category(words + " ".join(advice)):
        raise ModelError("周报点评里有不该出现的内容")
    return words, advice
