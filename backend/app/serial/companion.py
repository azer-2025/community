"""老人陪伴（D-134）给页面的 JSON。陪伴回复、读报稿标「AI 生成」（rules/ai_label.py）。"""

from ..models.companion import CompanionMessage, CompanionOpera, CompanionPaper, CompanionTurn
from ..models.houses import Resident
from ..rules.ai_label import LABEL_TEXT
from ..rules.companion import MOODS
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_iso

BUCKET = BUCKETS["companion"]


def turn_out(t: CompanionTurn) -> dict:
    return {
        "id": t.id,
        "role": t.role,
        "text": t.text,
        "source": t.source,
        "mood": t.mood,
        "mood_name": MOODS.get(t.mood, ""),
        "label": LABEL_TEXT if t.role == "ai" else "",
        "created_at": cn_iso(t.created_at),
    }


def paper_out(p: CompanionPaper) -> dict:
    return {"day": p.day.isoformat(), "text": p.text, "label": LABEL_TEXT, "created_at": cn_iso(p.created_at)}


def opera_out(o: CompanionOpera) -> dict:
    return {"id": o.id, "title": o.title, "genre": o.genre, "intro": o.intro, "link": o.link}


def message_out(m: CompanionMessage, sender: Resident | None, elder: Resident | None = None) -> dict:
    return {
        "id": m.id,
        "from": {"id": m.from_id, "name": sender.name if sender else ""},
        "elder": {"id": m.elder_id, "name": elder.name} if elder else None,
        "text": m.text,
        "voice": bool(m.audio_key),
        "audio_url": storage.temp_link(BUCKET, m.audio_key) if m.audio_key else None,
        "seconds": m.seconds,
        "played": m.played_at is not None,
        "played_at": cn_iso(m.played_at),
        "created_at": cn_iso(m.created_at),
    }
