import csv
import io

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import distinct, func, or_, select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import require
from ..models.houses import Building, House, Resident
from ..models.staff import Staff
from ..serial.houses import house_out, resident_out

router = APIRouter(prefix="/api/houses", tags=["房屋与居民"])
managers = require("manager")
IMPORT_HEADER = ["楼栋", "单元", "房号", "面积", "姓名", "手机号", "关系"]


class ResidentIn(BaseModel):
    house_id: int
    name: str = Field(min_length=1, max_length=40)
    phone: str = Field(pattern=r"^1\d{10}$")
    relation: str = "业主"


@router.get("")
def list_houses(
    building: str = "",
    unit: str = "",
    q: str = "",
    page: int = Query(1, ge=1),
    size: int = Query(30, ge=1, le=200),
    db: Session = Depends(get_db),
    _: Staff = Depends(require("manager", "duty")),
):
    """分页返回房屋；统计数（户数、居民数、已激活户数）按筛选后的全部房屋算，不只算当前页。"""
    match = select(House.id).join(Building)
    if building:
        match = match.where(Building.name == building)
    if unit:
        match = match.where(House.unit == unit)
    if q:
        like = f"%{q}%"
        match = match.where(
            or_(House.room.like(like), House.residents.any(or_(Resident.name.like(like), Resident.phone.like(like))))
        )
    ids = match.subquery()
    total = db.scalar(select(func.count()).select_from(ids))
    residents = db.scalar(select(func.count(Resident.id)).where(Resident.house_id.in_(select(ids.c.id))))
    activated = db.scalar(
        select(func.count(distinct(Resident.house_id))).where(
            Resident.house_id.in_(select(ids.c.id)), Resident.activated.is_(True)
        )
    )
    houses = db.scalars(
        select(House)
        .join(Building)
        .where(House.id.in_(select(ids.c.id)))
        .options(selectinload(House.residents))
        .order_by(Building.name, House.unit, House.room)
        .offset((page - 1) * size)
        .limit(size)
    ).all()
    unit_stmt = select(distinct(House.unit)).join(Building).order_by(House.unit)
    if building:
        unit_stmt = unit_stmt.where(Building.name == building)
    return {
        "buildings": db.scalars(select(Building.name).order_by(Building.name)).all(),
        "units": db.scalars(unit_stmt).all(),
        "total": total,
        "residents": residents,
        "activated": activated,
        "page": page,
        "size": size,
        "items": [{**house_out(h), "residents": [resident_out(r) for r in h.residents]} for h in houses],
    }


@router.get("/options")
def house_options(db: Session = Depends(get_db), _: Staff = Depends(require("manager", "supervisor", "duty", "cs"))):
    """建单、建档时选房屋用：房屋 + 住户姓名，不含手机号以外的敏感信息。"""
    houses = db.scalars(
        select(House)
        .join(Building)
        .options(selectinload(House.residents))
        .order_by(Building.name, House.unit, House.room)
    ).all()
    return [
        {
            "id": h.id,
            "label": h.label,
            "residents": [{"id": r.id, "name": r.name, "relation": r.relation} for r in h.residents],
        }
        for h in houses
    ]


@router.post("/residents")
def add_resident(body: ResidentIn, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    if not db.get(House, body.house_id):
        raise HTTPException(400, "房屋不存在")
    resident = Resident(**body.model_dump())
    db.add(resident)
    db.commit()
    return resident_out(resident)


@router.put("/residents/{resident_id}")
def update_resident(resident_id: int, body: ResidentIn, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    resident = db.get(Resident, resident_id)
    if not resident:
        raise HTTPException(404, "居民不存在")
    for key, value in body.model_dump().items():
        setattr(resident, key, value)
    db.commit()
    return resident_out(resident)


@router.get("/import-template")
def import_template(_: Staff = Depends(managers)):
    return {"header": IMPORT_HEADER, "example": ["1栋", "1", "0301", "89.5", "张三", "13800000000", "业主"]}


@router.post("/import")
async def import_csv(file: UploadFile, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """导入物业的房屋与居民表（CSV，UTF-8 或 GBK）。已存在的房屋不重复建，同一房屋同一手机号不重复加。"""
    raw = await file.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("gbk")
    reader = csv.reader(io.StringIO(text))
    header = [h.strip() for h in next(reader, [])]
    if header[: len(IMPORT_HEADER)] != IMPORT_HEADER:
        raise HTTPException(400, f"表头需为：{'，'.join(IMPORT_HEADER)}")

    buildings = {b.name: b for b in db.scalars(select(Building)).all()}
    houses = {(h.building.name, h.unit, h.room): h for h in db.scalars(select(House)).all()}
    stats = {"houses": 0, "residents": 0, "skipped": 0, "errors": []}
    for line_no, row in enumerate(reader, start=2):
        row = [c.strip() for c in row] + [""] * len(IMPORT_HEADER)
        bname, unit, room, area, name, phone, relation = row[:7]
        if not (bname and unit and room):
            stats["errors"].append(f"第 {line_no} 行：楼栋/单元/房号不能为空")
            continue
        building = buildings.get(bname)
        if not building:
            building = buildings[bname] = Building(name=bname)
            db.add(building)
        house = houses.get((bname, unit, room))
        if not house:
            house = houses[(bname, unit, room)] = House(building=building, unit=unit, room=room, area=float(area or 0))
            db.add(house)
            stats["houses"] += 1
        if not name:
            continue
        if not (len(phone) == 11 and phone.isdigit()):
            stats["errors"].append(f"第 {line_no} 行：手机号「{phone}」格式不对")
            continue
        if any(r.phone == phone for r in house.residents):
            stats["skipped"] += 1
            continue
        house.residents.append(Resident(name=name, phone=phone, relation=relation or "业主"))
        stats["residents"] += 1
    db.commit()
    return stats
