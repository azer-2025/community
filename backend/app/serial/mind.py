"""心理陪伴（D-134）给页面的 JSON。陪伴回复标「AI 生成」。"""

from ..models.mind import MindReferral, MindTest, MindTurn
from ..rules import mind as rules
from ..rules.ai_label import LABEL_TEXT
from ..timeutil import cn_iso


def turn_out(t: MindTurn) -> dict:
    return {
        "id": t.id,
        "role": t.role,
        "text": t.text,
        "risk": t.risk,
        "label": LABEL_TEXT if t.role == "ai" else "",
        "created_at": cn_iso(t.created_at),
    }


def test_out(t: MindTest) -> dict:
    questions = rules.QUESTIONS[t.scale]
    return {
        "id": t.id,
        "scale": t.scale,
        "scale_name": rules.SCALES.get(t.scale, t.scale),
        "score": t.score,
        "max": len(questions) * (len(rules.OPTIONS) - 1),
        "level": t.level,
        "advice": rules.ADVICE.get(t.level, ""),
        "high_risk": t.high_risk,
        "refer": t.high_risk or t.score >= rules.REFER_FROM,
        "answers": t.answers,
        "created_at": cn_iso(t.created_at),
    }


def referral_out(r: MindReferral) -> dict:
    return {
        "id": r.id,
        "source": r.source,
        "source_name": rules.REFERRAL_FROM.get(r.source, r.source),
        "phone": r.phone,
        "prefer": r.prefer,
        "note": r.note,
        "status": r.status,
        "status_name": rules.REFERRAL_STATUS.get(r.status, r.status),
        "created_at": cn_iso(r.created_at),
    }
