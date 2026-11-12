"""口语陪练（D-135）：给孩子和家长看的 JSON。"""

from ..models.speaking import SpeakingPractice, SpeakingScene, SpeakingTurn
from ..timeutil import iso


def scene_out(s: SpeakingScene) -> dict:
    return {
        "id": s.id,
        "level": s.level,
        "title": s.title,
        "title_en": s.title_en,
        "role": s.role,
        "goal": s.goal,
        "words": s.words,
    }


def turn_out(t: SpeakingTurn) -> dict:
    return {
        "id": t.id,
        "role": t.role,
        "text": t.text,
        "text_zh": t.text_zh,
        "sample": t.sample,
        "expected": t.expected,
        "via": t.via,
        "words": t.words,
        "errors": t.errors,
        "better": t.better,
        "score": t.score,
        "blocked": t.guard == "blocked",
        "at": iso(t.created_at),
    }


def practice_out(p: SpeakingPractice, turns: bool = False) -> dict:
    out = {
        "id": p.id,
        "scene": scene_out(p.scene),
        "level": p.level,
        "status": p.status,
        "score": p.score,
        "band": p.band,
        "said": sum(t.role == "child" and t.guard != "blocked" for t in p.turns),
        "created_at": iso(p.created_at),
        "finished_at": iso(p.finished_at) if p.finished_at else None,
    }
    if turns:
        out["turns"] = [turn_out(t) for t in p.turns]
    return out
