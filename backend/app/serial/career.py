from datetime import timedelta

from ..models.career import CareerApplication, CareerIntent, CareerInterview, CareerJob, CareerResume, CareerReview
from ..models.enterprise import Enterprise
from ..rules import career as rules
from ..rules.ai_label import LABEL_TEXT
from ..timeutil import iso, utcnow


def salary_text(job: CareerJob) -> str:
    """按月的写成 4-5.5K；按天、按小时、按次的写成 150 元/天、30-35 元/时。"""
    lo, hi = job.salary_min, job.salary_max
    if not lo and not hi:
        return "面议"
    if job.salary_unit == "月":
        if lo and hi and lo != hi:
            return f"{lo / 1000:g}-{hi / 1000:g}K"
        return f"{(lo or hi) / 1000:g}K"
    amount = f"{lo}-{hi}" if lo and hi and lo != hi else f"{lo or hi}"
    return f"{amount} 元/{job.salary_unit}"


def is_new(job: CareerJob) -> bool:
    return job.created_at >= utcnow() - timedelta(days=rules.NEW_DAYS)


def job_out(
    job: CareerJob, ent: Enterprise | None = None, applied: CareerApplication | None = None, full: bool = False
) -> dict:
    out = {
        "id": job.id,
        "title": job.title,
        "category": job.category,
        "work_type": job.work_type,
        "work_type_name": rules.WORK_TYPES.get(job.work_type, job.work_type),
        "salary": salary_text(job),
        "headcount": job.headcount,
        "education": job.education,
        "experience": job.experience,
        "tags": job.tags,
        "open": job.open,
        "publisher": {
            "kind": job.publisher_kind,
            "kind_name": rules.PUBLISHER_KINDS.get(job.publisher_kind, job.publisher_kind),
            "name": job.publisher,
            "industry": ent.industry if ent else "",
        },
        "place": job.place,
        "distance": job.distance,
        "schedule": job.schedule,
        "verified": job.verified,
        "is_new": is_new(job),
        "applied": application_brief(applied) if applied else None,
        "created_at": iso(job.created_at),
    }
    if full:
        out |= {
            "description": job.description,
            "requirements": job.requirements,
            "verifier": job.verifier,
            "verified_at": iso(job.verified_at),
            "contact": rules.CONTACT_TEXT,
            "resume_required": job.work_type in rules.RESUME_REQUIRED,
        }
    return out


def application_brief(a: CareerApplication) -> dict:
    return {
        "id": a.id,
        "status": a.status,
        "status_name": rules.APPLICATION_STATUS.get(a.status, a.status),
        "at": iso(a.created_at),
    }


def application_out(a: CareerApplication, job: CareerJob, staff_view: bool = False) -> dict:
    out = application_brief(a) | {
        "note": a.note,
        "steps": [
            {
                "status": s["status"],
                "status_name": rules.APPLICATION_STATUS.get(s.get("status", ""), s.get("status", "")),
                "at": s["at"],
                "note": s["note"],
            }
            for s in a.steps or []
        ],
        "updated_at": iso(a.updated_at),
        "next": list(rules.APPLICATION_NEXT.get(a.status, ())),
        "job": {
            "id": job.id,
            "title": job.title,
            "salary": salary_text(job),
            "publisher": job.publisher,
            "publisher_kind": job.publisher_kind,
            "work_type_name": rules.WORK_TYPES.get(job.work_type, job.work_type),
        },
    }
    if staff_view:
        out |= {"resume": a.resume, "resident_id": a.resident_id}
    return out


def intent_out(
    it: CareerIntent | None, jobs: dict[int, tuple[CareerJob, CareerApplication | None]] | None = None
) -> dict:
    """jobs：推荐过的岗位（还开着的），给居民看「社区推荐给您的」。"""
    if it is None:
        return {"registered": False}
    pushed = []
    for p in reversed(it.pushed or []):
        got = (jobs or {}).get(p["job_id"])
        if got:
            pushed.append({"at": p["at"], "note": p.get("note", ""), "job": job_out(got[0], applied=got[1])})
    return {
        "registered": True,
        "id": it.id,
        "wish": it.wish,
        "work_types": it.work_types,
        "times": it.times,
        "reach": it.reach,
        "note": it.note,
        "active": it.active,
        "pushed": pushed,
        "created_at": iso(it.created_at),
        "updated_at": iso(it.updated_at),
    }


def resume_out(r: CareerResume | None) -> dict:
    return {"content": r.content if r else "", "updated_at": iso(r.updated_at) if r else None, "max": rules.RESUME_MAX}


def review_out(r: CareerReview, full: bool = True) -> dict:
    out = {
        "id": r.id,
        "target": r.target,
        "score": r.score,
        "summary": r.summary,
        "adopted": r.adopted,
        "created_at": iso(r.created_at),
        "label": LABEL_TEXT,
    }
    if full:
        out |= {"original": r.original, "suggestions": r.suggestions, "rewritten": r.rewritten}
    return out


def interview_out(iv: CareerInterview, full: bool = True) -> dict:
    answered = sum(1 for t in iv.turns if t.get("answer"))
    out = {
        "id": iv.id,
        "job_id": iv.job_id,
        "title": iv.title,
        "total": len(iv.turns),
        "answered": answered,
        "score": iv.score,
        "finished": iv.finished_at is not None,
        "finished_at": iso(iv.finished_at),
        "created_at": iso(iv.created_at),
        "score_max": rules.SCORE_MAX,
        "label": LABEL_TEXT,
    }
    if full:
        # 没答到的题不提前给看：只给已答的和当前这一道
        shown = iv.turns[: answered + 1] if iv.finished_at is None else iv.turns
        out |= {"turns": shown, "summary": iv.summary}
    return out
