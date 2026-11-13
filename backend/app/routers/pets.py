"""宠物管家（D-131，docs/rules/pets.md）：居民端接口，用居民会话令牌，按户共享（D-109）。

宠物档案（带照片）；疫苗驱虫记录，下次时间按规则排好；快到期、过期的提醒；宠物健康问答（大模型，严重症状提示尽快就医）；
附近宠物店和宠物医院（附近商圈「宠物」分类，D-118）。
"""

from datetime import date

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import pets as rules
from ..serial.nearby import shop_cards
from ..serial.pets import care_out, pet_detail, pets_out, question_out
from ..services import pets as pets_service
from ..services.storage import start_upload

router = APIRouter(prefix="/api/pets", tags=["宠物管家"])
LLM_TIMEOUT = 60


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _day(text: str | None, what: str, required: bool = False) -> date | None:
    if not text:
        if required:
            raise HTTPException(400, f"要填{what}")
        return None
    try:
        return date.fromisoformat(text)
    except ValueError as e:
        raise HTTPException(400, f"{what}要写成 2026-11-12 这样") from e


@router.get("/meta")
def meta(me: Resident = Depends(current_resident)):
    return {
        "species": rules.SPECIES,
        "genders": rules.GENDERS,
        "care_kinds": rules.CARE_KINDS,
        "intervals": rules.CARE_INTERVAL_DAYS,
        "young_intervals": rules.YOUNG_INTERVAL_DAYS,
        "young_days": rules.YOUNG_DAYS,
        "remind_before_days": rules.REMIND_BEFORE_DAYS,
        "limits": {"pets": rules.PETS_MAX, "name": rules.NAME_MAX, "question": rules.QUESTION_MAX},
        "disclaimer": rules.DISCLAIMER,
    }


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张宠物照片（docs/storage.md「前端直传」），建档、改档案时带上 photo_file_id。"""
    return start_upload(
        db, pets_service.SERVICE, body.filename, body.content_type, body.size, pets_service.uploader_of(me)
    )


class PetBody(BaseModel):
    name: str = Field(max_length=50)
    species: str
    breed: str = Field("", max_length=50)
    gender: str = ""
    birthday: str | None = None
    weight_kg: float | None = None
    note: str = Field("", max_length=200)
    photo_file_id: int | None = Field(None, description="传好的照片；不换照片不传")


def _pet_in(body: PetBody) -> pets_service.PetIn:
    return pets_service.PetIn(
        name=body.name,
        species=body.species,
        breed=body.breed,
        gender=body.gender,
        birthday=_day(body.birthday, "生日"),
        weight_kg=body.weight_kg,
        note=body.note,
    )


@router.get("/pets")
def list_pets(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """这一户的宠物，每只带快到期、过期的疫苗驱虫。"""
    return pets_out(db, pets_service.pets(db, me))


@router.post("/pets")
def add_pet(body: PetBody, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    pet = pets_service.add(db, me, _pet_in(body), body.photo_file_id)
    return pet_detail(db, pet)


@router.get("/pets/{pet_id}")
def get_pet(pet_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return pet_detail(db, pets_service.pet_of(db, me, pet_id))


@router.put("/pets/{pet_id}")
def update_pet(pet_id: int, body: PetBody, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return pet_detail(db, pets_service.update(db, me, pet_id, _pet_in(body), body.photo_file_id))


@router.delete("/pets/{pet_id}", status_code=204)
def delete_pet(pet_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    pets_service.remove(db, me, pet_id)


class CareBody(BaseModel):
    kind: str
    done_on: str
    name: str = Field("", max_length=50)
    next_on: str | None = Field(None, description="下次时间；不传按规则的间隔排")
    note: str = Field("", max_length=200)


@router.post("/pets/{pet_id}/cares")
def add_care(pet_id: int, body: CareBody, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """记一次疫苗或驱虫，返回记录（带排好的下次时间）。"""
    care = pets_service.CareIn(
        kind=body.kind,
        done_on=_day(body.done_on, "哪天做的", required=True),
        name=body.name,
        next_on=_day(body.next_on, "下次时间"),
        note=body.note,
    )
    return care_out(pets_service.add_care(db, me, pet_id, care))


@router.get("/pets/{pet_id}/next")
def next_date(
    pet_id: int, kind: str, done_on: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """记录前预览：按规则下次该在哪天（页面上先填好，居民可改）。"""
    pet = pets_service.pet_of(db, me, pet_id)
    if kind not in rules.CARE_KINDS:
        raise HTTPException(400, "只能记疫苗、体内驱虫、体外驱虫")
    done = _day(done_on, "哪天做的", required=True)
    return {"next_on": pets_service.default_next(pet, kind, done).isoformat()}


@router.delete("/cares/{care_id}", status_code=204)
def delete_care(care_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    pets_service.remove_care(db, me, care_id)


@router.get("/reminders")
def reminders(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """快到期（7 天内）和过了没做的疫苗驱虫，快到的在前；给宠物管家首页和居民首页提醒用。"""
    return pets_service.reminders(db, me)


@router.get("/places")
def places(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """附近宠物店和宠物医院（附近商圈「宠物」分类），按距离排；店铺页在 /s/community/shop/{id}。"""
    rows = pets_service.places(db)
    return [
        {**card, "hospital": "医院" in s.sub or "医院" in s.name, "phone": s.phone, "hours": s.hours}
        for s, card in zip(rows, shop_cards(db, rows), strict=True)
    ]


class AskIn(BaseModel):
    pet_id: int | None = None
    question: str = Field(max_length=1000)


@router.post("/ask")
async def ask(body: AskIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """宠物健康问答（十几秒）。说到紧急症状的，回答最上面提示尽快去宠物医院，并带上附近的宠物医院。"""
    pet = pets_service.pet_of(db, me, body.pet_id) if body.pet_id else None
    pets_service.check_question(body.question)
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "健康问答暂时不能用；宠物情况不好请直接去宠物医院")
    try:
        row = await pets_service.ask(_complete, db, me, pet, body.question)
    except (pets_service.ModelError, httpx.HTTPError) as e:
        raise HTTPException(502, "这次没答上来，请稍后再试；情况不好请直接去宠物医院") from e
    names = {pet.id: pet.name} if pet else {}
    out = question_out(row, names)
    if row.urgent:
        out["hospitals"] = shop_cards(db, pets_service.hospitals(db))
    return out


@router.get("/questions")
def list_questions(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """这一户最近问过的问题。"""
    names = {p.id: p.name for p in pets_service.pets(db, me)}
    return [question_out(q, names) for q in pets_service.questions(db, me)]
