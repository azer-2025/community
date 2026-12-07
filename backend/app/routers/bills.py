"""物业缴费 · 后台（A2-58、A2-59，D-107、D-130）：账单导入（模板、预览、确认）、导入记录、账单列表。

只给平台管理员和物业财务（`finance`）；物业管家只看收缴统计（A5-57，以后做）。

居民端（`mine`，/api/bills/mine，居民令牌，A3-51～A3-53，D-137）：本户账单、合并缴费（建支付单，金额中台算）、缴费记录与电子收据。
内部接口（`internal`，/api/internal/bills，只认服务令牌）：缴费 MCP `query_bills`（mcp/hys_bills/，A3-55，只查不付）。
"""

import csv
import io
from datetime import date
from urllib.parse import quote

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import current_resident, require
from ..models.bills import Bill, BillImport
from ..models.houses import Building, House, Resident
from ..models.staff import Staff
from ..rules.bills import BILL_STATUS, FEE_TYPES, PAID_VIA
from ..serial.bills import bill_out, import_out, mine_out, payment_out
from ..serial.payments import order_out
from ..services import bills_pay, household, payments
from ..services.bills import (
    IMPORT_MAX_MB,
    TEMPLATE_NAME,
    ImportPlan,
    build_template,
    digest,
    money,
    period_label,
    read_table,
)
from ..services.staff import log_operation
from ..timeutil import cn_iso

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


# ---- 居民端（A3-51～A3-53，D-137）----

mine = APIRouter(prefix="/mine")


def _bill_out(db: Session, b: Bill) -> dict:
    receipt = bills_pay.receipt_of(db, b) if b.paid_via == "online" else None
    return mine_out(b, receipt.id if receipt else None)


@mine.get("")
def my_bills(
    status: str = Query("", description="unpaid 待缴 / paid 已缴，不填全部"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """本户账单：待缴的按到期日先后，已缴的新的在前；summary 是待缴几笔、合计多少分。"""
    bills = bills_pay.house_bills(db, me, status)
    every = bills if not status else bills_pay.house_bills(db, me)
    s = bills_pay.summary(every)
    return {
        "house": me.house.label,
        "summary": {**s, "next_due": s["next_due"] and s["next_due"].isoformat()},
        "items": [_bill_out(db, b) for b in bills],
    }


@mine.get("/bill/{bill_id}")
def my_bill(bill_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一笔账单的明细：费用、周期、怎么算的、前台已收、还要缴多少；线上缴的带电子收据编号。"""
    return _bill_out(db, bills_pay.get_bill(db, me, bill_id))


class PayIn(BaseModel):
    bill_ids: list[int] = Field(min_length=1, description="勾选的账单；金额由中台按账单算，不收前端金额")


@mine.post("/pay")
def pay(body: PayIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """勾选几笔合并缴：返回缴费单和支付单（前端按 pay.prepay 去付钱，付好了轮询缴费单）。"""
    payment, order = bills_pay.start(db, me, body.bill_ids)
    return {"payment": payment_out(payment), "pay": {**order_out(order), "prepay": payments.prepay(order)}}


@mine.get("/payments")
def my_payments(
    start: date | None = None,
    end: date | None = None,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """本户线上缴费记录，按支付日期筛选；未指定日期时取最近 50 笔。"""
    return [payment_out(p) for p in bills_pay.my_payments(db, me, start, end)]


@mine.get("/payments/export")
def export_my_payments(
    start: date | None = None,
    end: date | None = None,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """导出与缴费记录相同的线上支付，每张账单一行。"""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "账单编号",
            "缴费项目",
            "账期",
            "应缴金额（元）",
            "实付金额（元）",
            "支付状态",
            "入账状态",
            "支付时间（北京时间）",
            "电子收据号",
        ]
    )
    for p in bills_pay.my_payments(db, me, start, end):
        for item in p.items:
            bill = item.bill
            writer.writerow(
                [
                    bill.id,
                    bill.fee_type,
                    period_label(bill.period_start, bill.period_end),
                    f"{bill.amount_fen / 100:.2f}",
                    f"{item.amount_fen / 100:.2f}",
                    "已支付",
                    "已入账" if item.applied else "待对账",
                    cn_iso(p.paid_at) or "",
                    p.receipt_no or "",
                ]
            )
    return Response(
        buf.getvalue().encode("utf-8-sig"),
        media_type="text/csv",
        headers={
            "Content-Disposition": f"attachment; filename=bill-payments.csv; filename*=UTF-8''{quote('生活缴费报表.csv')}",
            "Cache-Control": "private, no-store",
        },
    )


@mine.get("/payments/{payment_id}")
def my_payment(payment_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一张缴费单 / 电子收据。还没付的带支付单（接着付）。"""
    p = bills_pay.get_payment(db, me, payment_id)
    out = payment_out(p)
    if p.status == "unpaid" and bills_pay.payment_group(db, p) == household.group_of(me):
        order = payments.by_no(db, p.pay_no)
        out["pay"] = {**order_out(order), "prepay": payments.prepay(order)}
    return out


router.include_router(mine)

# ---- 内部接口：缴费 MCP（A3-55，只查不付，D-107）----

internal = APIRouter(prefix="/bills", tags=["内部：物业缴费"])


@internal.get("/query")
def internal_query(resident_id: int, status: str = "", db: Session = Depends(get_db)):
    """query_bills：本户待缴几笔、合计多少、每笔一句话，最近缴过的；附一张进缴费页的服务卡（付款只在页面里）。"""
    me = db.get(Resident, resident_id)
    if me is None or not me.activated:
        raise HTTPException(403, "要先在居民端登录绑定，才能查账单")
    bills = bills_pay.house_bills(db, me, status)
    s = bills_pay.summary(bills_pay.house_bills(db, me))
    unpaid = [b for b in bills if b.status == "unpaid"]
    paid = [b for b in bills if b.status == "paid"][:5]
    return {
        "house": me.house.label,
        "unpaid_count": s["unpaid"],
        "unpaid_fen": s["unpaid_fen"],
        "unpaid_yuan": money(s["unpaid_fen"]),
        "next_due": s["next_due"] and s["next_due"].isoformat(),
        "unpaid": [
            {
                "fee_type": b.fee_type,
                "period": period_label(b.period_start, b.period_end),
                "due_fen": b.due_fen,
                "due_date": b.due_date.isoformat(),
                "calc": b.calc,
                "text": bills_pay.bill_brief(b),
            }
            for b in unpaid
        ],
        "recent_paid": [{"fee_type": b.fee_type, "text": bills_pay.bill_brief(b)} for b in paid],
        "card": {
            "type": "service",
            "service": "bills",
            "title": f"待缴 {s['unpaid']} 笔，共 {money(s['unpaid_fen'])} 元" if s["unpaid"] else "物业费都缴清了",
            "desc": "在缴费页勾选账单、看清金额后再付；管家不在对话里付款",
            "button": "去缴费" if s["unpaid"] else "看缴费记录",
            "link": "/s/bills/" if s["unpaid"] else "/s/bills/records",
        },
    }
