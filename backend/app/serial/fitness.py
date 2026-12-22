from ..models.fitness import FitnessCheckin, FitnessForm, FitnessPlan, FitnessProfile, FitnessVenue
from ..rules import fitness as rules
from ..rules.ai_label import LABEL_TEXT
from ..timeutil import cn_iso

DISCLAIMER = "计划和动作建议由 AI 生成，仅供参考；有慢病、伤病或练的时候胸闷头晕，先停下并咨询医生"


def profile_out(row: FitnessProfile) -> dict:
    return {
        "goal": row.goal,
        "level": row.level,
        "minutes": row.minutes,
        "days_per_week": row.days_per_week,
        "equipment": row.equipment,
        "limits": row.limits,
        "updated_at": cn_iso(row.updated_at),
    }


def plan_out(row: FitnessPlan, end: str) -> dict:
    return {
        "id": row.id,
        "summary": row.summary,
        "weeks": row.weeks,
        "start_date": row.start_date.isoformat(),
        "end_date": end,
        "created_at": cn_iso(row.created_at),
        "label": LABEL_TEXT,
    }


def checkin_out(row: FitnessCheckin) -> dict:
    return {
        "week": row.week,
        "day": row.day,
        "on_date": row.on_date.isoformat(),
        "feel": row.feel,
        "feel_name": rules.FEELS.get(row.feel, row.feel),
        "minutes": row.minutes,
    }


def form_out(row: FitnessForm) -> dict:
    return {
        "id": row.id,
        "exercise": row.exercise,
        "photos": row.photos,
        "advice": row.advice,
        "created_at": cn_iso(row.created_at),
        "label": LABEL_TEXT,
        "disclaimer": DISCLAIMER,
    }


def venue_out(row: FitnessVenue) -> dict:
    return {
        "id": row.id,
        "name": row.name,
        "kind": row.kind,
        "kind_name": rules.VENUE_KINDS.get(row.kind, row.kind),
        "address": row.address,
        "hours": row.hours,
        "price": row.price,
        "phone": row.phone,
        "distance_m": row.distance_m,
        "tags": row.tags,
        "intro": row.intro,
    }
