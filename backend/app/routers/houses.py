from urllib.parse import quote

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import distinct, func, or_, select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import require
from ..models.houses import Building, House, Resident
from ..models.staff import Staff
from ..rules.houses import IMPORT_MAX_MB, RELATIONS
from ..serial.houses import house_out, resident_out
from ..services.houses import XLSX, ImportPlan, build_template, digest, read_table
from ..services.staff import log_operation

router = APIRouter(prefix="/api/houses", tags=["房屋与居民"])
managers = require("manager")
TEMPLATE_NAME = "房屋居民导入模板.xlsx"


class ResidentIn(BaseModel):
    house_id: int
    name: str = Field(min_length=1, max_length=40)
    phone: str = Field(pattern=r"^1\d{10}$")
    relation: str = "业主"

    @field_validator("relation")
    @classmethod
    def known_relation(cls, value: str) -> str:
        if value not in RELATIONS:
            raise ValueError(f"关系只能是 {' / '.join(RELATIONS)}")
        return value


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
    """房屋居民导入模板（B2-12）：第一张表填数据，第二张表是填写说明和示例。"""
    return Response(
        build_template(),
        media_type=XLSX,
        headers={"Content-Disposition": f"attachment; filename=houses.xlsx; filename*=UTF-8''{quote(TEMPLATE_NAME)}"},
    )


async def _read(file: UploadFile) -> tuple[bytes, list]:
    raw = await file.read(IMPORT_MAX_MB * 1024 * 1024 + 1)
    return raw, read_table(file.filename or "", raw)


@router.post("/import/preview")
async def import_preview(file: UploadFile, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """导入第一步（B2-13、B2-14）：逐行校验，返回每行会怎么处理和原因，不写库。确认导入时带上返回的 digest。"""
    raw, rows = await _read(file)
    plan = ImportPlan(db, rows)
    return {"file": file.filename, "digest": digest(raw), **plan.summary(), "rows": [r.out() for r in plan.rows]}


@router.post("/import")
async def import_confirm(
    request: Request,
    file: UploadFile,
    digest_: str = Form(alias="digest"),
    db: Session = Depends(get_db),
    staff: Staff = Depends(managers),
):
    """导入第二步：确认写入预览过的文件。按此刻的数据库重新校验，有错的行不导入，返回结果报告。"""
    raw, rows = await _read(file)
    if digest(raw) != digest_:
        raise HTTPException(409, "上传的文件和预览的不是同一个，请重新预览后再导入")
    plan = ImportPlan(db, rows)
    plan.write(db)
    result = plan.summary()
    log_operation(
        db,
        request,
        staff,
        "house_import",
        (file.filename or "")[:80],
        f"新增房屋 {result['houses']} 户、居民 {result['residents']} 人，"
        f"跳过 {result['skipped']} 行，有错没导入 {result['errors']} 行",
    )
    db.commit()
    return {"file": file.filename, **result, "rows": [r.out() for r in plan.rows if r.status != "add"]}
