"""AI 店长 · 销售数据导入（B2-56，docs/rules/shop.md）：店长上传收银系统导出的 Excel / CSV，先预览再导入。商户令牌，店长。

一期不存原文件（file_id 为空），只存认出来的数据；要留原文件时再接对象存储。日报、补货、排班在 W3～W4。
"""

import io
from datetime import date

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.merchant import MerchantStore, MerchantUser
from ..models.shop import ShopSalesPeriod
from ..rules.shop import FIELDS, FORMATS, IMPORT_MAX_MB
from ..services import shop
from ..services.merchant import require_merchant
from ..timeutil import iso

router = APIRouter(prefix="/api/merchant/shop", tags=["AI 店长"])
owner = require_merchant("owner")
PREVIEW_ROWS = 50


def _store(user: MerchantUser, store_id: int) -> MerchantStore:
    store = next((s for s in user.merchant.stores if s.id == store_id), None)
    if not store:
        raise HTTPException(404, "没有这家门店")
    return store


@router.get("/meta")
def meta(user: MerchantUser = Depends(owner)):
    return {
        "formats": FORMATS,
        "stores": [{"id": s.id, "name": s.name} for s in user.merchant.stores],
        "max_mb": IMPORT_MAX_MB,
    }


TEMPLATE_HEADERS = [name for name, _, aliases in FIELDS.values() if "template" in aliases]  # 标准模板的列，按规则顺序


@router.get("/import-template")
def template(_: MerchantUser = Depends(owner)):
    """标准模板：没有美团收银、银豹，但能自己整理 Excel 的商户用。一天一行一个商品；示例行导入前删掉。"""
    wb = Workbook()
    ws = wb.active
    ws.title = "销售数据"
    ws.append(TEMPLATE_HEADERS)
    ws.append(["2026-11-08", "（示例）热干面", "", "面食", 120, 840, 7, None])
    ws.append(["2026-11-08", "（示例）豆皮", "", "小吃", 60, 480, 8, None])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": "attachment; filename*=UTF-8''%E9%94%80%E5%94%AE%E6%95%B0%E6%8D%AE%E6%A8%A1%E6%9D%BF.xlsx"
        },
    )


async def _plan(db, user, file, store_id, start, end):
    store = _store(user, store_id)
    raw = await file.read()
    return store, raw, *shop.plan(db, store, raw, file.filename or "", start, end)


def _period_out(p: shop.Period) -> dict:
    return {
        "start": p.start.isoformat(),
        "end": p.end.isoformat(),
        "items": len(p.lines),
        "quantity": sum(x.quantity for x in p.lines),
        "amount_fen": sum(x.amount_fen for x in p.lines),
        "replaces": p.replaces is not None,
    }


@router.post("/import/preview")
async def preview(
    file: UploadFile = File(...),
    store_id: int = Form(...),
    start_date: date | None = Form(None),
    end_date: date | None = Form(None),
    user: MerchantUser = Depends(owner),
    db: Session = Depends(get_db),
):
    """认格式、认列、按统计期汇总，不写库。返回的 digest 确认导入时带上。"""
    _, raw, header, periods, new, notes = await _plan(db, user, file, store_id, start_date, end_date)
    lines = [x for p in periods for x in p.lines]
    return {
        "format": header.format,
        "format_name": FORMATS[header.format],
        "header_line": header.line,
        "columns": [FIELDS[k][0] for k in header.columns],
        "periods": [_period_out(p) for p in periods],
        "new_products": new,
        "notes": notes,
        "rows": [
            {
                "line": x.line,
                "day": x.day.isoformat() if x.day else None,
                "name": x.name,
                "category": x.category,
                "quantity": x.quantity,
                "amount_fen": x.amount_fen,
                "stock": x.stock,
            }
            for x in lines[:PREVIEW_ROWS]
        ],
        "total_rows": len(lines),
        "digest": shop.digest(raw),
    }


@router.post("/import")
async def confirm(
    file: UploadFile = File(...),
    store_id: int = Form(...),
    digest: str = Form(...),
    start_date: date | None = Form(None),
    end_date: date | None = Form(None),
    user: MerchantUser = Depends(owner),
    db: Session = Depends(get_db),
):
    """确认导入：文件指纹要和预览时一样。"""
    store, raw, header, periods, _, _ = await _plan(db, user, file, store_id, start_date, end_date)
    if shop.digest(raw) != digest:
        raise HTTPException(400, "文件和预览时的不一样，请重新预览")
    created = shop.apply(db, store, header, periods, user.id)
    db.commit()
    return {"periods": len(created), "rows": sum(len(p.lines) for p in periods)}


@router.get("/periods")
def periods(store_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """这家门店导入过的统计期，新的在前。"""
    store = _store(user, store_id)
    rows = db.scalars(
        select(ShopSalesPeriod).where(ShopSalesPeriod.store_id == store.id).order_by(ShopSalesPeriod.start_date.desc())
    )
    return [
        {
            "id": p.id,
            "start": p.start_date.isoformat(),
            "end": p.end_date.isoformat(),
            "source": FORMATS.get(p.source, p.source),
            "items": len(p.sales),
            "quantity": sum(s.quantity for s in p.sales),
            "amount_fen": sum(s.amount_fen for s in p.sales),
            "created_at": iso(p.created_at),
        }
        for p in rows
    ]
