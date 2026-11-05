import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.staff import Staff
from ..models.workers import Worker
from ..rules.tickets import SKILLS
from ..serial.workers import worker_out
from ..services.tickets import open_ticket_counts

router = APIRouter(prefix="/api/workers", tags=["师傅"])


class WorkerIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    phone: str = Field(pattern=r"^1\d{10}$")
    skills: list[str]
    area: str = ""
    shift_days: str = "12345"
    on_duty: bool = True

    @field_validator("skills")
    @classmethod
    def check_skills(cls, v: list[str]) -> list[str]:
        unknown = [s for s in v if s not in SKILLS]
        if unknown or not v:
            raise ValueError(f"技能需从 {SKILLS} 中选择")
        return v

    @field_validator("shift_days")
    @classmethod
    def check_days(cls, v: str) -> str:
        if not re.fullmatch(r"[1-7]{0,7}", v):
            raise ValueError("排班用 1-7 表示周一到周日")
        return "".join(sorted(set(v)))


def _apply(worker: Worker, body: WorkerIn) -> None:
    worker.name, worker.phone, worker.area = body.name, body.phone, body.area
    worker.skills = ",".join(body.skills)
    worker.shift_days, worker.on_duty = body.shift_days, body.on_duty


@router.get("")
def list_workers(db: Session = Depends(get_db), _: Staff = Depends(require("supervisor", "manager"))):
    counts = open_ticket_counts(db)
    return [worker_out(w, counts.get(w.id, 0)) for w in db.scalars(select(Worker).order_by(Worker.id)).all()]


@router.post("")
def add_worker(body: WorkerIn, db: Session = Depends(get_db), _: Staff = Depends(require("supervisor"))):
    worker = Worker()
    _apply(worker, body)
    db.add(worker)
    db.commit()
    return worker_out(worker)


@router.put("/{worker_id}")
def update_worker(
    worker_id: int, body: WorkerIn, db: Session = Depends(get_db), _: Staff = Depends(require("supervisor"))
):
    worker = db.get(Worker, worker_id)
    if not worker:
        raise HTTPException(404, "师傅不存在")
    _apply(worker, body)
    db.commit()
    return worker_out(worker, open_ticket_counts(db).get(worker.id, 0))
