"""成长伙伴（B）：给孩子和家长看的 JSON。题目的 answer（讲题前模型解出的最终结果）只给代码检查用，这里一律不输出。"""

from ..models.study import ChildProfile, StudyExplain, StudyQuestion, StudyReport, StudyTurn
from ..timeutil import iso


def child_out(c: ChildProfile) -> dict:
    return {
        "id": c.id,
        "nickname": c.nickname,
        "grade": c.grade,
        "daily_minutes": c.daily_minutes,
        "window": [c.window_start, c.window_end],
    }


def turn_out(t: StudyTurn) -> dict:
    return {"id": t.id, "role": t.role, "content": t.content, "at": iso(t.created_at)}


def question_out(q: StudyQuestion, turns: bool = False) -> dict:
    out = {
        "id": q.id,
        "question": q.question,
        "figure": q.figure,
        "source": q.source,
        "from_id": q.from_id,
        "subject": q.subject,
        "knowledge": q.knowledge,
        "hint": q.hint,
        "solved": q.solved,
        "has_photo": q.photo_file_id is not None,
        "turn_count": sum(t.role == "child" for t in q.turns),
        "created_at": iso(q.created_at),
        "updated_at": iso(q.updated_at or q.created_at),
    }
    if turns:
        out["turns"] = [turn_out(t) for t in q.turns]
    return out


def explain_out(e: StudyExplain) -> dict:
    return {"id": e.id, "topic": e.topic, "content": e.content, "at": iso(e.created_at)}


def report_out(r: StudyReport) -> dict:
    return {"id": r.id, "week_start": r.week_start.isoformat(), "data": r.data, "created_at": iso(r.created_at)}
