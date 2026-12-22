"""法律咨询（D-134）：居民端接口，用居民会话令牌。规则见 docs/rules/legal.md。

选场景问答（初步意见、依据的法律、下一步，注明仅供参考）、按模板起草文书。只有本人看得到。
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.legal import LegalBooking, LegalCase, LegalDoc
from ..rules import legal as rules
from ..serial.legal import booking_out, case_out, doc_out
from ..services import legal as service
from ..services.resident_points import charge

router = APIRouter(prefix="/api/legal", tags=["法律咨询"])


@router.get("/meta")
def meta(_: Resident = Depends(current_resident)):
    """咨询场景、文书模板与表单限制。"""
    return {
        "scenes": [{"key": k, "name": n} for k, n in rules.SCENES.items()],
        "templates": [
            {"key": k, "name": name, "fields": [{"key": f, "label": label} for f, label in fields]}
            for k, (name, fields) in rules.TEMPLATES.items()
        ],
        "disclaimer": rules.DISCLAIMER,
        "lawyer": {
            "weekdays": [],
            "slots": [],
            "place": "",
        },
        "field_max": rules.FIELD_MAX,
        "question_max": rules.QUESTION_MAX,
    }


# ---- 咨询 ----


@router.get("/cases")
def cases(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(LegalCase).where(LegalCase.resident_id == me.id).order_by(LegalCase.updated_at.desc()).limit(30)
    )
    return [case_out(c) for c in rows]


@router.get("/cases/{case_id}")
def case(case_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return case_out(service.own_case(db, me, case_id), turns=True)


@router.delete("/cases/{case_id}", status_code=204)
def delete_case(case_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    db.delete(service.own_case(db, me, case_id))
    db.commit()


class AskIn(BaseModel):
    scene: str = ""
    question: str = Field(max_length=rules.QUESTION_MAX * 2)
    case_id: int | None = Field(None, description="接着问哪次咨询；不传是新开一次")


@router.post("/ask")
async def ask(body: AskIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """问一句（十几秒）：返回这次咨询的全部问答，最后一条是初步意见。"""
    c = await service.ask(db, me, body.scene, body.question, body.case_id)
    return case_out(c, turns=True)


# ---- 文书 ----


class DocIn(BaseModel):
    template: str
    fields: dict[str, str]


@router.post("/docs")
async def draft(
    request: Request,
    response: Response,
    body: DocIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """按模板起草文书（十几秒）。"""
    _, fields = service.check_fields(body.template, body.fields)
    with charge(request, response, me, "legal"):
        text = await service.draft(body.template, fields)
        row = LegalDoc(resident_id=me.id, template=body.template, fields=fields, text=text)
        db.add(row)
        db.commit()
        return doc_out(row)


@router.get("/docs")
def docs(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(select(LegalDoc).where(LegalDoc.resident_id == me.id).order_by(LegalDoc.id.desc()).limit(30))
    return [doc_out(d, full=False) for d in rows]


def _own_doc(db: Session, me: Resident, doc_id: int) -> LegalDoc:
    row = db.get(LegalDoc, doc_id)
    if row is None or row.resident_id != me.id:
        raise HTTPException(404, "没有这份文书")
    return row


@router.get("/docs/{doc_id}")
def doc(doc_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return doc_out(_own_doc(db, me, doc_id))


@router.delete("/docs/{doc_id}", status_code=204)
def delete_doc(doc_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    db.delete(_own_doc(db, me, doc_id))
    db.commit()


# ---- 历史律师预约 ----


@router.get("/slots")
@router.post("/bookings")
def booking_unavailable(_: Resident = Depends(current_resident)):
    raise HTTPException(410, "社区律师预约已下线，请返回法律咨询")


@router.get("/bookings")
def bookings(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(LegalBooking).where(LegalBooking.resident_id == me.id).order_by(LegalBooking.day.desc()).limit(30)
    )
    return [booking_out(b) for b in rows]


@router.post("/bookings/{booking_id}/cancel")
def cancel(booking_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    row = db.get(LegalBooking, booking_id)
    if row is None or row.resident_id != me.id:
        raise HTTPException(404, "没有这个预约")
    if row.status != "booked":
        raise HTTPException(409, f"这个预约{rules.BOOKING_STATUS[row.status]}，不能取消")
    row.status = "cancelled"
    db.commit()
    return booking_out(row)
