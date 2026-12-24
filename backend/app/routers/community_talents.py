"""邻居达人接口（D-249）：入驻、列表、档期、预约、确认/拒绝/完成。"""

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import DEV_MODE
from ..db import get_db
from ..deps import current_resident, require
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import community as rules
from ..services import community_money
from ..services import community_talents as svc
from ..timeutil import iso

router = APIRouter(prefix="/api/community/talents", tags=["邻居达人"])
managers = require("manager")


class ApplyIn(BaseModel):
    skills: list[str] = Field(default_factory=list)
    intro: str = ""
    price_fen: int = Field(0, ge=0, le=10000000)
    price_unit: str = "次"
    service_area: str = ""
    accepts_home: bool = False


class SlotsIn(BaseModel):
    slots: list[dict]  # [{"start_at": iso, "end_at": iso}]


class BookIn(BaseModel):
    slot_id: int
    note: str = Field("", max_length=200)


class ReviewIn(BaseModel):
    ok: bool = True


def talent_out(t) -> dict:
    return {
        "id": t.id,
        "resident_id": t.resident_id,
        "skills": t.skills or [],
        "skill_names": [rules.TALENT_SKILLS.get(s) or rules.LEGACY_TALENT_SKILLS.get(s) or s for s in (t.skills or [])],
        "intro": t.intro,
        "price_fen": t.price_fen,
        "price_unit": t.price_unit,
        "service_area": t.service_area,
        "accepts_home": t.accepts_home,
        "status": t.status,
        "status_name": rules.TALENT_STATUS.get(t.status, t.status),
        "service_count": t.service_count,
        "rating": round(t.rating_sum / t.rating_count, 2) if t.rating_count else None,
    }


def slot_out(s) -> dict:
    return {
        "id": s.id,
        "start_at": iso(s.start_at),
        "end_at": iso(s.end_at),
        "state": s.state,
        "state_name": rules.SLOT_STATE.get(s.state, s.state),
    }


def order_out(o) -> dict:
    return {
        "id": o.id,
        "talent_id": o.talent_id,
        "slot_id": o.slot_id,
        "resident_id": o.resident_id,
        "status": o.status,
        "price_fen": o.price_fen or 0,
        "service": o.service or "",
        "note": o.note,
        "pay_status": o.pay_status,
        "pay_status_name": rules.ORDER_PAY_STATUS.get(o.pay_status, o.pay_status),
        "pay_no": o.pay_no,
        "paid_fen": o.paid_fen,
        "refunded_fen": o.refunded_fen,
        "need_pay": o.pay_status == "unpaid",
        "paid_at": iso(o.paid_at),
        "at": iso(o.created_at),
    }


@router.post("/apply")
def apply(body: ApplyIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请成为达人：提交后是 pending，需要人工审核（物业在达人审核中处理）。"""
    return talent_out(
        svc.apply(
            db,
            me,
            skills=body.skills,
            intro=body.intro,
            price_fen=body.price_fen,
            price_unit=body.price_unit,
            service_area=body.service_area,
            accepts_home=body.accepts_home,
        )
    )


@router.get("/pending")
def pending(db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """后台：待审核的达人（运营端/管理后台用）。"""
    return [
        {**talent_out(x), "applicant": r.name if (r := db.get(Resident, x.resident_id)) else ""}
        for x in svc.list_status(db, "pending")
    ]


@router.post("/{talent_id}/review")
def review(talent_id: int, body: ReviewIn, db: Session = Depends(get_db), staff: Staff = Depends(managers)):
    """后台：通过 / 驳回。只有物业主管能操作。"""
    return talent_out(svc.review(db, talent_id, ok=body.ok, reviewer=staff.id))


@router.get("/my")
def my_orders(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我的预约：我约别人的、别人约我的。"""
    return svc.my_orders(db, me)


@router.get("")
def list_talents(
    skill: str = "",
    q: str = Query(default="", max_length=40),
    sort: str = Query(default="latest", pattern="^(latest|cheap|expensive|rating)$"),
    cursor: int | None = None,
    limit: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
):
    return [talent_out(t) for t in svc.list_active(db, skill=skill, q=q, sort=sort, cursor=cursor, limit=limit)]


@router.get("/{talent_id}/slots")
def slots(talent_id: int, db: Session = Depends(get_db)):
    return [slot_out(s) for s in svc.slots_of(db, talent_id)]


@router.get("/me")
def my_talent(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我的达人档案（没申请过就是 null）。档期页要拿 id 和状态。"""
    talent = svc.my_talent(db, me)
    return talent_out(talent) if talent else None


@router.delete("/me/slots/{slot_id}")
def remove_slot(slot_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """删掉一个还空着的时段。"""
    svc.remove_slot(db, me, slot_id)
    return {"ok": True}


@router.post("/me/slots")
def add_slots(body: SlotsIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """达人自己排班：一次传多个时段。"""
    pairs = [(datetime.fromisoformat(s["start_at"]), datetime.fromisoformat(s["end_at"])) for s in body.slots]
    return {"added": svc.add_slots(db, me, pairs)}


@router.post("/{talent_id}/book")
def book(talent_id: int, body: BookIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """约：锁档期（free → held），被别人抢走的返回 409。"""
    try:
        return order_out(svc.book(db, me, talent_id, body.slot_id, note=body.note))
    except HTTPException:
        raise
    except Exception as e:  # noqa: BLE001 - DEV_MODE 下把原因回给前端，便于定位
        if DEV_MODE:
            raise HTTPException(500, f"预约失败：{type(e).__name__}: {e}") from e
        raise


@router.get("/orders/{order_id}/payment")
def order_payment(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """买家取这单的收银台；免费 / 已经付过返回 need_pay=false。"""
    order = svc.buyer_order(db, me, order_id)
    return community_money.payment_info(db, order)


@router.post("/orders/{order_id}/cancel")
def cancel_order(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """买家取消预约（档期放回可约）。"""
    return order_out(svc.cancel(db, me, order_id))


@router.post("/orders/{order_id}/accept")
def accept(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.accept(db, me, order_id))


@router.post("/orders/{order_id}/decline")
def decline(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.decline(db, me, order_id))


@router.post("/orders/{order_id}/done")
def done(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.finish(db, me, order_id))


class TalentMessageIn(BaseModel):
    body: str = Field(min_length=1, max_length=300)


@router.get("/orders/{order_id}/messages")
def list_order_messages(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """预约双方聊天记录（D-289）。"""
    return svc.order_messages(db, me, order_id)


@router.post("/orders/{order_id}/messages")
def send_order_message(
    order_id: int,
    body: TalentMessageIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """给预约的另一方发消息。"""
    return svc.send_order_message(db, me, order_id, body.body)
