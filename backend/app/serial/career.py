from ..models.career import CareerApplication, CareerInterview, CareerJob, CareerResume, CareerReview
from ..models.enterprise import Enterprise
from ..rules import career as rules
from ..rules.ai_label import LABEL_TEXT
from ..timeutil import iso


def salary_text(job: CareerJob) -> str:
    lo, hi = job.salary_min, job.salary_max
    if not lo and not hi:
        return "面议"
    if lo and hi and lo != hi:
        return f"{lo / 1000:g}-{hi / 1000:g}K"
    return f"{(lo or hi) / 1000:g}K"


def job_out(job: CareerJob, ent: Enterprise, applied: CareerApplication | None = None, full: bool = False) -> dict:
    out = {
        "id": job.id,
        "title": job.title,
        "category": job.category,
        "salary": salary_text(job),
        "headcount": job.headcount,
        "education": job.education,
        "experience": job.experience,
        "tags": job.tags,
        "open": job.open,
        "enterprise": {"id": ent.id, "name": ent.name, "address": ent.address, "industry": ent.industry},
        "applied": application_brief(applied) if applied else None,
        "created_at": iso(job.created_at),
    }
    if full:
        out |= {"description": job.description, "requirements": job.requirements, "headcount_ent": ent.headcount}
    return out


def application_brief(a: CareerApplication) -> dict:
    return {"id": a.id, "status": a.status, "status_name": rules.APPLICATION_STATUS[a.status], "at": iso(a.created_at)}


def application_out(a: CareerApplication, job: CareerJob, ent: Enterprise) -> dict:
    return application_brief(a) | {
        "note": a.note,
        "job": {"id": job.id, "title": job.title, "salary": salary_text(job), "enterprise": ent.name},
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
