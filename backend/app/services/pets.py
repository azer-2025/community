"""宠物管家（D-131，docs/rules/pets.md）：宠物档案、疫苗驱虫记录与下次时间、到期提醒、健康问答、附近宠物店和宠物医院。

按户共享（D-109）。健康问答用 DeepSeek（agent/llm.py），模型调用由路由传进来，测试里换成假的。
附近的店用附近商圈（D-118）里「宠物」分类的店，不另建商户表。
"""

import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.nearby import NearbyShop
from ..models.pets import Pet, PetCare, PetQuestion
from ..rules import pets as rules
from ..timeutil import cn_today, utcnow
from . import household, nearby, photos

SERVICE = "pets"
Complete = Callable[[list[dict], list[dict]], Awaitable[dict]]


class ModelError(RuntimeError):
    """模型没按要求回。"""


def uploader_of(me: Resident) -> str:
    return f"resident:{me.id}"


def home_of(me: Resident) -> tuple[int, str]:
    return me.house_id, household.group_of(me)


# ---- 档案 ----


@dataclass
class PetIn:
    name: str
    species: str
    breed: str = ""
    gender: str = ""
    birthday: date | None = None
    weight_kg: float | None = None
    note: str = ""


def _check(body: PetIn) -> PetIn:
    body.name, body.breed, body.note = body.name.strip(), body.breed.strip(), body.note.strip()
    if not 1 <= len(body.name) <= rules.NAME_MAX:
        raise HTTPException(400, f"名字 1～{rules.NAME_MAX} 个字")
    if body.species not in rules.SPECIES:
        raise HTTPException(400, "种类只能选猫、狗、其他")
    if body.gender not in rules.GENDERS:
        raise HTTPException(400, "性别选公、母或不知道")
    if len(body.breed) > rules.BREED_MAX:
        raise HTTPException(400, f"品种不超过 {rules.BREED_MAX} 个字")
    if body.birthday and body.birthday > cn_today():
        raise HTTPException(400, "生日不能是明天以后")
    if body.weight_kg is not None and not 0 < body.weight_kg <= rules.WEIGHT_MAX_KG:
        raise HTTPException(400, f"体重要大于 0、不超过 {rules.WEIGHT_MAX_KG} kg")
    if len(body.note) > 100:
        raise HTTPException(400, "备注不超过 100 个字")
    return body


def pets(db: Session, me: Resident) -> list[Pet]:
    house_id, group = home_of(me)
    stmt = select(Pet).where(Pet.house_id == house_id, Pet.house_group == group, Pet.removed_at.is_(None))
    return list(db.scalars(stmt.order_by(Pet.id)))


def pet_of(db: Session, me: Resident, pet_id: int) -> Pet:
    pet = db.get(Pet, pet_id)
    if pet is None or pet.removed_at is not None or (pet.house_id, pet.house_group) != home_of(me):
        raise HTTPException(404, "没有这只宠物")
    return pet


def _photo(db: Session, me: Resident, pet: Pet, file_id: int | None) -> None:
    if file_id is None:
        return
    shrunk = photos.from_upload(db, SERVICE, file_id, uploader_of(me))
    pet.photo_id, pet.thumb_id = shrunk.large.id, shrunk.thumb.id


def add(db: Session, me: Resident, body: PetIn, photo_file_id: int | None) -> Pet:
    body = _check(body)
    if len(pets(db, me)) >= rules.PETS_MAX:
        raise HTTPException(400, f"一户最多记 {rules.PETS_MAX} 只")
    house_id, group = home_of(me)
    pet = Pet(house_id=house_id, house_group=group, created_by=me.id, **body.__dict__)
    _photo(db, me, pet, photo_file_id)
    db.add(pet)
    db.commit()
    return pet


def update(db: Session, me: Resident, pet_id: int, body: PetIn, photo_file_id: int | None) -> Pet:
    pet = pet_of(db, me, pet_id)
    for k, v in _check(body).__dict__.items():
        setattr(pet, k, v)
    _photo(db, me, pet, photo_file_id)
    db.commit()
    return pet


def remove(db: Session, me: Resident, pet_id: int) -> None:
    pet_of(db, me, pet_id).removed_at = utcnow()
    db.commit()


def age_days(pet: Pet, on: date) -> int | None:
    return (on - pet.birthday).days if pet.birthday else None


def age_text(pet: Pet, today: date) -> str:
    days = age_days(pet, today)
    if days is None:
        return ""
    months = days // 30
    if months < 1:
        return f"{days} 天"
    if months < 12:
        return f"{months} 个月"
    years, rest = divmod(months, 12)
    return f"{years} 岁" + (f" {rest} 个月" if rest else "")


# ---- 疫苗驱虫 ----


def default_next(pet: Pet, kind: str, done_on: date) -> date:
    """按规则排下次时间：做的那天不满 YOUNG_DAYS 天的按幼宠间隔，不知道生日的按成年。"""
    days = age_days(pet, done_on)
    young = days is not None and days < rules.YOUNG_DAYS
    interval = (rules.YOUNG_INTERVAL_DAYS if young else rules.CARE_INTERVAL_DAYS)[kind]
    return done_on + timedelta(days=interval)


@dataclass
class CareIn:
    kind: str
    done_on: date
    name: str = ""
    next_on: date | None = None
    note: str = ""


def add_care(db: Session, me: Resident, pet_id: int, body: CareIn) -> PetCare:
    pet = pet_of(db, me, pet_id)
    if body.kind not in rules.CARE_KINDS:
        raise HTTPException(400, "只能记疫苗、体内驱虫、体外驱虫")
    if body.done_on > cn_today():
        raise HTTPException(400, "做的日子不能是明天以后")
    if pet.birthday and body.done_on < pet.birthday:
        raise HTTPException(400, "做的日子不能早于生日")
    name, note = body.name.strip(), body.note.strip()
    if len(name) > rules.CARE_NAME_MAX or len(note) > 60:
        raise HTTPException(400, f"名称不超过 {rules.CARE_NAME_MAX} 个字、备注不超过 60 个字")
    next_on = body.next_on or default_next(pet, body.kind, body.done_on)
    if next_on <= body.done_on:
        raise HTTPException(400, "下次时间要在这次之后")
    row = PetCare(
        pet_id=pet.id,
        kind=body.kind,
        name=name,
        done_on=body.done_on,
        next_on=next_on,
        note=note,
        created_by=me.id,
    )
    db.add(row)
    db.commit()
    return row


def remove_care(db: Session, me: Resident, care_id: int) -> None:
    row = db.get(PetCare, care_id)
    if row is None:
        raise HTTPException(404, "没有这条记录")
    pet_of(db, me, row.pet_id)
    db.delete(row)
    db.commit()


def cares(db: Session, pet: Pet) -> list[PetCare]:
    stmt = select(PetCare).where(PetCare.pet_id == pet.id).order_by(PetCare.done_on.desc(), PetCare.id.desc())
    return list(db.scalars(stmt))


def due_of(pet: Pet, rows: list[PetCare], today: date) -> list[dict]:
    """每一项最近一次的下次时间；快到了（REMIND_BEFORE_DAYS 天内）或已经过了的才列出来。"""
    latest: dict[str, PetCare] = {}
    for r in rows:  # 已按做的日子倒序
        latest.setdefault(r.kind, r)
    out = []
    for kind, r in latest.items():
        if r.next_on is None:
            continue
        left = (r.next_on - today).days
        if left <= rules.REMIND_BEFORE_DAYS:
            out.append(
                {
                    "pet_id": pet.id,
                    "pet_name": pet.name,
                    "kind": kind,
                    "kind_name": rules.CARE_KINDS[kind],
                    "name": r.name,
                    "next_on": r.next_on.isoformat(),
                    "days_left": left,
                    "overdue": left < 0,
                }
            )
    return out


def reminders(db: Session, me: Resident) -> list[dict]:
    today = cn_today()
    out = [d for p in pets(db, me) for d in due_of(p, cares(db, p), today)]
    return sorted(out, key=lambda d: d["days_left"])


# ---- 附近宠物店、宠物医院 ----


def places(db: Session) -> list[NearbyShop]:
    return nearby.shops(db, category=rules.NEARBY_CATEGORY, sort="near")


def hospitals(db: Session) -> list[NearbyShop]:
    return [s for s in places(db) if "医院" in s.sub or "医院" in s.name]


# ---- 健康问答 ----


def urgent_words(text: str) -> list[str]:
    return [w for w in rules.URGENT_SIGNS if w in text]


def pet_text(pet: Pet | None) -> str:
    if pet is None:
        return "没有说是哪只宠物。"
    parts = [f"宠物：{pet.name}，{rules.SPECIES[pet.species]}"]
    if pet.breed:
        parts.append(f"品种 {pet.breed}")
    age = age_text(pet, cn_today())
    if age:
        parts.append(f"{age}")
    if pet.weight_kg:
        parts.append(f"体重 {pet.weight_kg:g} kg")
    if pet.gender:
        parts.append(rules.GENDERS[pet.gender])
    return "，".join(parts) + "。"


ASK_SYSTEM = (
    "你是社区宠物管家里的健康问答助手，说话亲切、口语、简短（200 字以内），给养宠的居民实用的建议。"
    "不开药、不给药物剂量，要用药就说「请宠物医生看过再用」。"
    "情况可能严重（精神差、不吃不喝超过一天、反复呕吐腹泻、呼吸异常、出血、误食、抽搐等）时，urgent 填 true，叫居民尽快去宠物医院。"
    '只回 JSON：{"urgent": false, "answer": "回答"}'
)


def _json(text: str) -> dict:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict) or not str(data.get("answer") or "").strip():
        raise ModelError(f"模型没有按 JSON 回：{(text or '')[:200]}")
    return data


def check_question(question: str) -> str:
    question = question.strip()
    if not question:
        raise HTTPException(400, "先说说宠物怎么了")
    if len(question) > rules.QUESTION_MAX:
        raise HTTPException(400, f"问题不超过 {rules.QUESTION_MAX} 个字")
    return question


async def ask(complete: Complete, db: Session, me: Resident, pet: Pet | None, question: str) -> PetQuestion:
    question = check_question(question)
    messages = [
        {"role": "system", "content": ASK_SYSTEM},
        {"role": "user", "content": f"{pet_text(pet)}\n问题：{question}"},
    ]
    data = _json((await complete(messages, [])).get("content") or "")
    answer = str(data["answer"]).strip()[:1000]
    urgent = bool(urgent_words(question)) or data.get("urgent") is True
    if urgent:
        answer = f"{rules.URGENT_TEXT}\n\n{answer}"
    house_id, group = home_of(me)
    row = PetQuestion(
        house_id=house_id,
        house_group=group,
        pet_id=pet.id if pet else None,
        asked_by=me.id,
        question=question,
        answer=answer,
        urgent=urgent,
    )
    db.add(row)
    db.commit()
    return row


def questions(db: Session, me: Resident, limit: int = 20) -> list[PetQuestion]:
    house_id, group = home_of(me)
    stmt = (
        select(PetQuestion)
        .where(PetQuestion.house_id == house_id, PetQuestion.house_group == group)
        .order_by(PetQuestion.id.desc())
        .limit(limit)
    )
    return list(db.scalars(stmt))
