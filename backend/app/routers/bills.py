"""物业缴费 · 后台（A2-58、A2-59，D-107、D-130）：账单导入（模板、预览、确认）、导入记录、账单列表。

只给平台管理员和物业财务（`finance`）；物业管家只看收缴统计（A5-57，以后做）。
"""

from datetime import date
from urllib.parse import quote

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import require
from ..models.bills import Bill, BillImport
from ..models.houses import Building, House
from ..models.staff import Staff
from ..rules.bills import BILL_STATUS, FEE_TYPES, PAID_VIA
from ..serial.bills import bill_out, import_out
from ..services.bills import IMPORT_MAX_MB, TEMPLATE_NAME, ImportPlan, build_template, digest, read_table
from ..services.staff import log_operation

router = APIRouter(prefix="/api/bills", tags=["物业缴费：后台"])
finance = require("finance")  # admin 能用全部接口（deps.require）
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/meta")
def meta(_: Staff = Depends(finance)):
    return {"fee_types": FEE_TYPES, "status": BILL_STATUS, "paid_via": PAID_VIA, "import_max_mb": IMPORT_MAX_MB}


@router.get("/import-template")
def import_template(_: Staff = Depends(finance)):
    """账单导入模板：第一张表填数据（两行示例），第二张表是每列的说明。"""
    return Response(
        build_template(),
        media_type=XLSX,
        headers={"Content-Disposition": f"attachment; filename=bills.xlsx; filename*=UTF-8''{quote(TEMPLATE_NAME)}"},
    )


async def _plan(db: Session, file: UploadFile, fee_type: str, due_date: str) -> tuple[bytes, ImportPlan]:
    try:
        due = date.fromisoformat(due_date)
    except ValueError as e:
        raise HTTPException(400, "到期日要写成 2026-11-30") from e
    raw = await file.read(IMPORT_MAX_MB * 1024 * 1024 + 1)
    return raw, ImportPlan(db, read_table(file.filename or "", raw), fee_type, due)


@router.post("/import/preview")
async def import_preview(
    file: UploadFile,
    fee_type: str = Form(description="表里没写费用类型的行按这个"),
    due_date: str = Form(description="表里没写到期日的行按这个，YYYY-MM-DD"),
    db: Session = Depends(get_db),
    _: Staff = Depends(finance),
):
    """导入第一步：逐行校验、对房屋台账，返回每行会怎么处理和原因，不写库。确认导入时带上返回的 digest。"""
    raw, plan = await _plan(db, file, fee_type, due_date)
    return {"file": file.filename, "digest": digest(raw), **plan.summary(), "rows": [r.out() for r in plan.rows]}


@router.post("/import")
async def import_confirm(
    request: Request,
    file: UploadFile,
    fee_type: str = Form(),
    due_date: str = Form(),
    digest_: str = Form(alias="digest"),
    db: Session = Depends(get_db),
    staff: Staff = Depends(finance),
):
    """导入第二步：确认写入预览过的文件。按此刻的数据库重新校验，有错的行不导入，返回这次的导入记录。"""
    raw, plan = await _plan(db, file, fee_type, due_date)
    if digest(raw) != digest_:
        raise HTTPException(409, "上传的文件和预览的不是同一个，请重新预览后再导入")
    record = plan.write(db, staff, file.filename or "", digest_)
    s = plan.summary()
    log_operation(
        db,
        request,
        staff,
        "bill_import",
        (file.filename or "")[:80],
        f"新账单 {s['added']} 笔、更新 {s['updated']} 笔，涉及 {s['houses']} 户；"
        f"没变化 {s['skipped']} 行，有错没导入 {s['failed']} 行",
    )
    db.commit()
    return import_out(db.get(BillImport, record.id), staff.name)


@router.get("/imports")
def list_imports(db: Session = Depends(get_db), _: Staff = Depends(finance)):
    """最近 20 次导入，含没导入的行和原因（「看对不上的」）。"""
    rows = db.execute(select(BillImport, Staff.name).join(Staff).order_by(BillImport.id.desc()).limit(20)).all()
    return [import_out(r, name) for r, name in rows]


@router.get("")
def list_bills(
    status: str = Query("", description="unpaid / paid，不填全部"),
    fee_type: str = "",
    building_id: int | None = None,
    q: str = Query("", max_length=20, description="房号，如 0302"),
    page: int = Query(1, ge=1),
    size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    _: Staff = Depends(finance),
):
    """账单列表：按状态、费用类型、楼栋、房号筛；按到期日、房号排。"""
    if status and status not in BILL_STATUS:
        raise HTTPException(400, f"状态只能是 {' / '.join(BILL_STATUS)}")
    scope = select(Bill).join(House)  # 除状态外的筛选：按它统计待缴、已缴
    if fee_type:
        scope = scope.where(Bill.fee_type == fee_type)
    if building_id:
        scope = scope.where(House.building_id == building_id)
    if q.strip():
        scope = scope.where(House.room.contains(q.strip()))
    stmt = scope.where(Bill.status == status) if status else scope
    counted = scope.subquery()
    by_status = {
        s: (n, fen or 0)
        for s, n, fen in db.execute(
            select(
                counted.c.status,
                func.count(),
                func.sum(counted.c.amount_fen - counted.c.counter_paid_fen),
            ).group_by(counted.c.status)
        )
    }
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = db.scalars(
        stmt.options(selectinload(Bill.house).selectinload(House.building))
        .order_by(Bill.due_date, House.building_id, House.unit, House.room, Bill.id)
        .offset((page - 1) * size)
        .limit(size)
    ).all()
    buildings = db.execute(select(Building.id, Building.name).order_by(Building.id)).all()
    unpaid, paid = by_status.get("unpaid", (0, 0)), by_status.get("paid", (0, 0))
    return {
        "summary": {
            "unpaid": unpaid[0],
            "unpaid_fen": unpaid[1],
            "paid": paid[0],
            "houses": db.scalar(select(func.count(func.distinct(counted.c.house_id)))),
        },
        "total": total,
        "items": [bill_out(b) for b in rows],
        "buildings": [{"id": i, "name": n} for i, n in buildings],
    }
