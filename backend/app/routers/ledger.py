"""家庭账本（D-131，docs/rules/ledger.md）：居民端接口，用居民会话令牌，账本按户共享（D-109）。

记一笔、改、删；拍小票（直传照片 → 看图识别 → 居民核对后记一笔）；支持自由填写事项；
按月看收支和分类占比、和上月比；大模型按本月账目给 3 条节省建议。
"""

from datetime import date

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..ai import vision
from ..ai.client import new_http
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import ledger as rules
from ..serial.ledger import advice_out, entry_out, names_of, receipt_out
from ..services import household
from ..services import ledger as ledger_service
from ..services.resident_points import charge
from ..services.storage import start_upload

router = APIRouter(prefix="/api/ledger", tags=["家庭账本"])
LLM_TIMEOUT = 60


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _names(db: Session, me: Resident) -> dict[int, str]:
    return names_of(household.members(db, me))


@router.get("/meta")
def meta(me: Resident = Depends(current_resident)):
    return {
        "kinds": rules.KINDS,
        "expense_categories": rules.EXPENSE_CATEGORIES,
        "income_categories": rules.INCOME_CATEGORIES,
        "sources": rules.SOURCES,
        "limits": {
            "amount_max_fen": rules.AMOUNT_MAX_FEN,
            "merchant": rules.MERCHANT_MAX,
            "note": rules.NOTE_MAX,
            "advice_min": rules.ADVICE_MIN_ENTRIES,
        },
    }


class EntryBody(BaseModel):
    kind: str = "expense"
    amount_fen: int
    category: str | None = Field(None, description="兼容旧客户端的分类，新版直接填写事项")
    spent_on: str = Field(description="北京日期 2026-11-12")
    merchant: str = Field("", max_length=200)
    note: str = Field("", max_length=200)


class NewEntry(EntryBody):
    receipt_id: int | None = Field(None, description="从哪张小票来的；手工记的不传")


def _entry_in(body: EntryBody) -> ledger_service.EntryIn:
    try:
        day = date.fromisoformat(body.spent_on)
    except ValueError as e:
        raise HTTPException(400, "日期要写成 2026-11-12 这样") from e
    return ledger_service.EntryIn(
        kind=body.kind,
        amount_fen=body.amount_fen,
        category=body.category,
        spent_on=day,
        merchant=body.merchant,
        note=body.note,
    )


@router.get("/entries")
def list_entries(
    month: str | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """这个月的流水，新的在前。"""
    _, start, end = ledger_service.month_range(month)
    names = _names(db, me)
    return [entry_out(e, names) for e in ledger_service.entries(db, me, start, end)]


@router.post("/entries")
def add_entry(body: NewEntry, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """记一笔：手工记，或拍小票核对后记（带 receipt_id）。"""
    entry = ledger_service.add(db, me, _entry_in(body), body.receipt_id)
    return entry_out(entry, _names(db, me))


@router.get("/entries/{entry_id}")
def get_entry(entry_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    entry = ledger_service.entry_of(db, me, entry_id)
    path = ledger_service.purchase_order_path(db, entry.pay_order, me)
    return entry_out(entry, _names(db, me), order_path=path)


@router.put("/entries/{entry_id}")
def update_entry(
    entry_id: int, body: EntryBody, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    return entry_out(ledger_service.update(db, me, entry_id, _entry_in(body)), _names(db, me))


@router.delete("/entries/{entry_id}", status_code=204)
def delete_entry(entry_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    ledger_service.remove(db, me, entry_id)


@router.get("/month")
def month_summary(
    month: str | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """月度分析：收入、支出、结余、各分类占比、和上月比。"""
    return ledger_service.summary(db, me, month)


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


def _require_receipt_vision() -> None:
    if not vision.available():
        raise HTTPException(503, "识别服务还没开通，请先手动记一笔")


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张小票照片（docs/storage.md「前端直传」）。"""
    _require_receipt_vision()
    return start_upload(
        db, ledger_service.SERVICE, body.filename, body.content_type, body.size, ledger_service.uploader_of(me)
    )


class ReceiptIn(BaseModel):
    file_id: int


@router.post("/receipts")
def scan_receipt(body: ReceiptIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """识别小票（几秒到十几秒）：返回草稿给居民核对，照片认完就删；不入账，核对后 POST /entries 带 receipt_id 才记。"""
    _require_receipt_vision()
    with new_http() as http:
        row = ledger_service.scan_receipt(http, db, me, body.file_id)
    return receipt_out(row)


@router.get("/receipts/{receipt_id}")
def get_receipt(receipt_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return receipt_out(ledger_service.receipt_of(db, me, receipt_id))


@router.post("/import")
def import_removed(_: Resident = Depends(current_resident)) -> None:
    """兼容旧客户端，给账单导入的旧请求返回明确提示。"""
    raise HTTPException(410, rules.IMPORT_REMOVED_MESSAGE)


@router.get("/advice")
def get_advice(
    month: str | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """这个月生成过的节省建议，没生成过是 null。"""
    month, _, _ = ledger_service.month_range(month)
    return {"advice": advice_out(ledger_service.advice_of(db, me, month))}


@router.post("/advice")
async def make_advice(
    request: Request,
    response: Response,
    month: str | None = Query(None),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """大模型按本月账目给 3 条节省建议（十几秒），存起来；再点就重新生成。"""
    month, _, _ = ledger_service.month_range(month)
    prompt, count = ledger_service.advice_prompt(db, me, month)
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "节省建议暂时不能用，请稍后再试")
    with charge(request, response, me, "advice"):
        try:
            tips = await ledger_service.make_advice(_complete, prompt)
        except (ledger_service.ModelError, httpx.HTTPError) as e:
            raise HTTPException(502, "这次没生成出来，请稍后再试") from e
        return {"advice": advice_out(ledger_service.save_advice(db, me, month, tips, count))}
