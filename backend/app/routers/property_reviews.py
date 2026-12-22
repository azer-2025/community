"""物业审核工作台。"""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.community import CommunityItem
from ..models.houses import House, HouseApplication, Resident
from ..models.staff import Staff
from ..services import notify, photos
from ..timeutil import iso, utcnow
from .community_items import out

router = APIRouter(prefix="/api/property", tags=["物业审核"])
manager = require("manager")


class Review(BaseModel):
    ok: bool
    note: str = Field("", max_length=200)
    relation: str = Field("家属", pattern="^(业主|家属|租户)$")
    version: int = 0


def reason(body):
    if not body.ok and not body.note.strip():
        raise HTTPException(400, "请填写驳回原因")
    return body.note.strip()


@router.get("/houses")
def applications(_: Staff = Depends(manager), db: Session = Depends(get_db)):
    return [
        dict(
            id=a.id,
            name=a.name,
            phone=a.phone,
            house=h.label,
            status=a.status,
            review_note=a.reason,
            created_at=iso(a.created_at),
        )
        for a, h in db.execute(
            select(HouseApplication, House)
            .join(House, HouseApplication.house_id == House.id)
            .order_by(HouseApplication.id.desc())
        )
    ]


@router.post("/houses/{key}")
def review_house(key: int, body: Review, staff: Staff = Depends(manager), db: Session = Depends(get_db)):
    a = db.get(HouseApplication, key, with_for_update=True)
    if not a or a.status != "pending":
        raise HTTPException(409, "申请不存在或已审核")
    a.reason = reason(body)
    if body.ok:
        db.get(House, a.house_id, with_for_update=True)
        rows = db.scalars(
            select(Resident).where(Resident.house_id == a.house_id, Resident.phone == a.phone).with_for_update()
        ).all()
        if rows:
            if len(rows) != 1 or rows[0].name.strip() != a.name:
                raise HTTPException(409, "台账信息冲突，请先核实")
            rows[0].activated = True
        else:
            db.add(Resident(house_id=a.house_id, phone=a.phone, name=a.name, relation=body.relation, activated=True))
    a.status = "approved" if body.ok else "rejected"
    a.reviewed_by = staff.id
    a.reviewed_at = utcnow()
    db.commit()
    return {"status": a.status}


@router.get("/items")
def listings(_: Staff = Depends(manager), db: Session = Depends(get_db)):
    rows = db.execute(
        select(CommunityItem, Resident.name)
        .join(Resident, CommunityItem.owner_id == Resident.id)
        .order_by(CommunityItem.id.desc())
    ).all()
    urls = (
        photos.link_map(db, "community", [int(x) for i, _ in rows for x in i.photos if str(x).isdigit()])
        if rows
        else {}
    )
    return [
        dict(
            out(i, [urls[int(x)] for x in i.photos if str(x).isdigit() and int(x) in urls]),
            name=name,
            version=i.review_version or 0,
        )
        for i, name in rows
    ]


@router.post("/items/{key}")
def review_item(key: int, body: Review, staff: Staff = Depends(manager), db: Session = Depends(get_db)):
    i = db.get(CommunityItem, key, with_for_update=True)
    if not i or i.status != "pending" or (i.review_version or 0) != body.version:
        raise HTTPException(409, "商品已变化，请刷新重审")
    i.reviewed_by = staff.id
    i.review_note = reason(body)
    i.status = "available" if body.ok else "rejected"
    notify.send(
        db,
        biz="community",
        title="商品已上架" if body.ok else "商品审核未通过",
        body=i.title + " " + i.review_note,
        resident=db.get(Resident, i.owner_id),
    )
    db.commit()
    return {"status": i.status}
