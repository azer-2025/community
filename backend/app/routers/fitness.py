"""健身教练（A，D-133）：居民端接口，用居民会话令牌。问卷 → 大模型排 4 周计划 → 每天打卡；拍动作照片，看图模型给姿势纠正建议；
社区健身房、球馆。只看自己的。规则见 docs/rules/fitness.md。
"""

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai.client import new_http
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import fitness as rules
from ..serial.fitness import DISCLAIMER, checkin_out, form_out, plan_out, profile_out, venue_out
from ..services import fitness as svc
from ..services import scan_photos
from ..services.resident_points import charge
from ..services.storage import start_upload

router = APIRouter(prefix="/api/fitness", tags=["健身教练"])


@router.get("/options")
def options(me: Resident = Depends(current_resident)):
    """问卷和打卡的选项。"""
    return {
        "goals": rules.GOALS,
        "levels": rules.LEVELS,
        "minutes": list(rules.MINUTES),
        "days_per_week": list(rules.DAYS_PER_WEEK),
        "equipment": rules.EQUIPMENT,
        "feels": rules.FEELS,
        "form_exercises": list(rules.FORM_EXERCISES),
        "form_photos_max": rules.FORM_PHOTOS_MAX,
        "venue_kinds": rules.VENUE_KINDS,
        "disclaimer": DISCLAIMER,
    }


@router.get("/home")
def home(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """首页：问卷填了没有、在用的计划、今天该练哪天、打卡统计。"""
    p = svc.profile_of(db, me)
    plan = svc.active_plan(db, me)
    out: dict = {"profile": profile_out(p) if p else None, "plan": None, "disclaimer": DISCLAIMER}
    if plan is not None:
        rows = svc.checkins(db, plan)
        out |= {
            "plan": plan_out(plan, svc.plan_end(plan).isoformat()),
            "checkins": [checkin_out(r) for r in rows],
            "next": svc.next_day(plan, {(r.week, r.day) for r in rows}),
            "stats": svc.stats(plan, rows),
        }
    return out


class ProfileIn(BaseModel):
    goal: str
    level: str
    minutes: int
    days_per_week: int
    equipment: list[str] = Field(default_factory=list)
    limits: str = Field("", max_length=100, description="伤病、要注意的")


@router.put("/profile")
def save_profile(body: ProfileIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    row = svc.save_profile(db, me, body.goal, body.level, body.minutes, body.days_per_week, body.equipment, body.limits)
    return profile_out(row)


@router.post("/plan", status_code=201)
def make_plan(
    request: Request, response: Response, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """按问卷排 4 周计划（十几秒到几十秒），旧计划停用。"""
    with charge(request, response, me, "fitness"):
        plan = svc.make_plan(db, me)
        return plan_out(plan, svc.plan_end(plan).isoformat())


class CheckinIn(BaseModel):
    week: int
    day: int
    feel: str = Field(description="easy 轻松、ok 刚好、hard 太累")
    minutes: int = Field(0, ge=0)


@router.post("/checkins", status_code=201)
def checkin(body: CheckinIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """练完打卡。"""
    row = svc.checkin(db, me, body.week, body.day, body.feel, body.minutes)
    return checkin_out(row)


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张动作照片（docs/storage.md「前端直传」）。"""
    return start_upload(db, svc.SERVICE, body.filename, body.content_type, body.size, scan_photos.uploader_of(me.id))


class FormIn(BaseModel):
    exercise: str = Field(description="哪个动作（rules.FORM_EXERCISES）")
    file_ids: list[int] = Field(description=f"传完的照片，1～{rules.FORM_PHOTOS_MAX} 张")


@router.post("/forms", status_code=201)
def form_check(body: FormIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """看动作照片给纠正建议（十几秒）；照片看完就删。"""
    with new_http() as http:
        row = svc.form_check(http, db, me, body.exercise, body.file_ids)
    return form_out(row)


@router.get("/forms")
def list_forms(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return [form_out(r) for r in svc.forms(db, me)]


@router.get("/forms/{form_id}")
def form_detail(form_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return form_out(svc.form_of(db, me, form_id))


@router.get("/venues")
def venues(kind: str | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """社区健身房、球馆，近的在前。"""
    return [venue_out(v) for v in svc.venues(db, kind)]


@router.get("/venues/{venue_id}")
def venue_detail(venue_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return venue_out(svc.venue_of(db, venue_id))
