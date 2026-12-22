"""宠物管家转 JSON（D-131）。照片给临时链接，只在同户成员能调的接口里给。"""

from datetime import date

from sqlalchemy.orm import Session

from ..models.pets import Pet, PetCare, PetQuestion
from ..rules import pets as rules
from ..rules.ai_label import LABEL_TEXT
from ..services import pets as pets_service
from ..services import photos
from ..timeutil import cn_today, iso


def pet_out(pet: Pet, links: dict[int, str], due: list[dict] | None = None) -> dict:
    today = cn_today()
    return {
        "id": pet.id,
        "name": pet.name,
        "species": pet.species,
        "species_name": rules.SPECIES.get(pet.species, pet.species),
        "breed": pet.breed,
        "gender": pet.gender,
        "birthday": pet.birthday.isoformat() if pet.birthday else None,
        "age": pets_service.age_text(pet, today),
        "weight_kg": pet.weight_kg,
        "note": pet.note,
        "photo": links.get(pet.photo_id) if pet.photo_id else None,
        "thumb": links.get(pet.thumb_id) if pet.thumb_id else None,
        "due": due or [],
    }


def pets_out(db: Session, rows: list[Pet]) -> list[dict]:
    links = photos.link_map(db, pets_service.SERVICE, [p.thumb_id for p in rows if p.thumb_id])
    today = cn_today()
    return [pet_out(p, links, pets_service.due_of(p, pets_service.cares(db, p), today)) for p in rows]


def care_out(c: PetCare, today: date | None = None) -> dict:
    today = today or cn_today()
    return {
        "id": c.id,
        "kind": c.kind,
        "kind_name": rules.CARE_KINDS.get(c.kind, c.kind),
        "name": c.name,
        "done_on": c.done_on.isoformat(),
        "next_on": c.next_on.isoformat() if c.next_on else None,
        "days_left": (c.next_on - today).days if c.next_on else None,
        "note": c.note,
    }


def pet_detail(db: Session, pet: Pet) -> dict:
    ids = [i for i in (pet.photo_id, pet.thumb_id) if i]
    links = photos.link_map(db, pets_service.SERVICE, ids)
    rows = pets_service.cares(db, pet)
    today = cn_today()
    return {
        **pet_out(pet, links, pets_service.due_of(pet, rows, today)),
        "cares": [care_out(c, today) for c in rows],
    }


def question_out(q: PetQuestion, names: dict[int, str]) -> dict:
    return {
        "id": q.id,
        "pet_id": q.pet_id,
        "pet_name": names.get(q.pet_id, "") if q.pet_id else "",
        "question": q.question,
        "answer": q.answer,
        "urgent": q.urgent,
        "created_at": iso(q.created_at),
        "label": LABEL_TEXT,
        "disclaimer": rules.DISCLAIMER,
    }
