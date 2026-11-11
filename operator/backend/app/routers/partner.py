"""服务商端（/p/，D-230）：服务商用登记的手机号 + 验证码登录，在手机上接单、拒单、上门打卡、完工（B3-43），
看新订单通知（B4-31），看每单分润和月度分润单（B4-37）。

服务商、服务单、分润都在运营端（D-115），所以服务商端由运营端托管（和运营后台同一个端口，路径 /p/），
令牌和运营账号的令牌分开，只能看、只能动派给自己的单。
"""

import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import fulfil, qualify, rules
from ..config import PARTNER_SHOW_CODE
from ..db import get_db
from ..models import OrderSplit, PartnerCode, ProfitBill, Provider, ProviderNotice, ServiceOrder
from ..security import create_partner_token, read_partner_token
from ..timeutil import iso, utcnow
from .hubapi import split_table
from .service import run_tick

router = APIRouter(prefix="/api/partner", tags=["partner"])


def current_provider(authorization: str = Header(""), db: Session = Depends(get_db)) -> Provider:
    token = authorization.removeprefix("Bearer ").strip()
    pid = read_partner_token(token) if token else None
    p = db.get(Provider, pid) if pid else None
    if not p or not qualify.onboarded(p):
        raise HTTPException(401, "登录已过期，请重新登录")
    return p


def _by_phone(db: Session, phone: str) -> Provider:
    p = db.scalar(select(Provider).where(Provider.phone == phone))
    if not p:
        raise HTTPException(404, "这个手机号没有登记为服务商负责人")
    if not qualify.onboarded(p):
        raise HTTPException(403, "入驻还没走完，试运营或正式上线后才能登录服务商端")
    return p


class CodeIn(BaseModel):
    phone: str = Field(pattern=r"^1\d{10}$")


@router.post("/code")
def send_code(body: CodeIn, db: Session = Depends(get_db)):
    """发登录验证码：短信只记录不真发（照实说），演示环境把验证码直接给页面"""
    _by_phone(db, body.phone)
    code = f"{secrets.randbelow(1_000_000):06d}"
    db.add(
        PartnerCode(phone=body.phone, code=code, expires_at=utcnow() + timedelta(minutes=rules.PARTNER_CODE_MINUTES))
    )
    db.commit()
    return {"sms": "logged", "minutes": rules.PARTNER_CODE_MINUTES, "demo_code": code if PARTNER_SHOW_CODE else None}


class LoginIn(CodeIn):
    code: str = Field(pattern=r"^\d{6}$")


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    p = _by_phone(db, body.phone)
    c = db.scalar(
        select(PartnerCode)
        .where(PartnerCode.phone == body.phone, PartnerCode.used.is_(False), PartnerCode.expires_at > utcnow())
        .order_by(PartnerCode.id.desc())
        .limit(1)
    )
    if not c or not secrets.compare_digest(c.code, body.code):
        raise HTTPException(400, "验证码不对或已过期，重新获取一个")
    c.used = True
    db.commit()
    return {"token": create_partner_token(p.id)}


def _unread(db: Session, p: Provider) -> int:
    return db.scalar(select(func.count()).where(ProviderNotice.provider_id == p.id, ProviderNotice.read_at.is_(None)))


@router.get("/me")
def me(p: Provider = Depends(current_provider), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    return {
        "id": p.id,
        "name": p.name,
        "short": p.short,
        "category": p.category,
        "rating": p.rating,
        "stage": rules.ONBOARD_STAGES[p.stage],
        "load": fulfil.open_orders(db, p.id),
        "capacity": qualify.capacity(p, now),
        "block": qualify.dispatch_block(p, now),
        "unread": _unread(db, p),
        "tabs": {k: v[0] for k, v in rules.PARTNER_TABS.items()},
        "counts": {
            k: db.scalar(select(func.count()).where(ServiceOrder.provider_id == p.id, ServiceOrder.status.in_(v[1])))
            for k, v in rules.PARTNER_TABS.items()
            if k != "done"
        },
    }


def partner_order(o: ServiceOrder, now) -> dict:
    """服务商看到的单：上门要用的称呼、地址、时间；不给居民手机号（有事走平台客服），不给派单得分"""
    acts = {
        "dispatched": ["accept", "reject"],
        "accepted": ["arrive"],
        "serving": ["finish"],
    }.get(o.status, [])
    return {
        "no": o.no,
        "service": o.service,
        "category": o.category,
        "resident": o.resident[:1] + "*" * (len(o.resident) - 1),
        "address": o.address,
        "community": o.community.name,
        "amount": o.amount,
        "minutes": rules.SERVICES[o.service][2],
        "status": o.status,
        "status_text": rules.ORDER_STATUS[o.status],
        "appointment_at": iso(o.appointment_at),
        "deadline_at": iso(o.deadline_at),
        "overdue": fulfil.is_overdue(o, now),
        "urges": o.urges,
        "rating": o.rating,
        "comment": o.comment,
        "cancel_reason": o.cancel_reason,
        "from_app": bool(o.account and o.account.hub_id),
        "created_at": iso(o.created_at),
        "dispatched_at": iso(o.dispatched_at),
        "accepted_at": iso(o.accepted_at),
        "arrived_at": iso(o.arrived_at),
        "finished_at": iso(o.finished_at),
        "actions": acts,
    }


@router.get("/orders")
def orders(tab: str = "new", p: Provider = Depends(current_provider), db: Session = Depends(get_db)):
    if tab not in rules.PARTNER_TABS:
        raise HTTPException(400, "没有这一栏")
    run_tick(db)
    now = utcnow()
    q = select(ServiceOrder).where(
        ServiceOrder.provider_id == p.id, ServiceOrder.status.in_(rules.PARTNER_TABS[tab][1])
    )
    if tab == "done":
        q = q.where(ServiceOrder.closed_at >= now - timedelta(days=30)).order_by(ServiceOrder.closed_at.desc())
    else:
        q = q.order_by(ServiceOrder.appointment_at)
    return {"items": [partner_order(o, now) for o in db.scalars(q.limit(100))]}


def _mine(db: Session, p: Provider, no: str) -> ServiceOrder:
    o = db.scalar(select(ServiceOrder).where(ServiceOrder.no == no))
    if not o or o.provider_id != p.id:
        raise HTTPException(404, "没有这个订单，或已经改派给别家")
    return o


@router.get("/orders/{no}")
def order(no: str, p: Provider = Depends(current_provider), db: Session = Depends(get_db)):
    run_tick(db)
    return partner_order(_mine(db, p, no), utcnow())


class ActIn(BaseModel):
    reason: str = Field("", max_length=200)


@router.post("/orders/{no}/{act}")
def act(no: str, act: str, body: ActIn, p: Provider = Depends(current_provider), db: Session = Depends(get_db)):
    if act not in rules.PARTNER_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    o = _mine(db, p, no)
    now = utcnow()
    who = f"{p.short}（服务商端）"
    if act == "accept":
        fulfil.accept(db, o, now, actor=who)
    elif act == "reject":
        fulfil.reject(db, o, body.reason, now, actor=who)
    elif act == "arrive":
        fulfil.arrive(db, o, now, actor=who)
    else:
        fulfil.finish(db, o, now, actor=who)
    db.commit()
    if o.provider_id != p.id:  # 拒单后已改派
        return {"no": o.no, "status": "rejected", "status_text": "已拒单，平台会派给别家", "actions": []}
    return partner_order(o, now)


@router.get("/notices")
def notices(p: Provider = Depends(current_provider), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(ProviderNotice).where(ProviderNotice.provider_id == p.id).order_by(ProviderNotice.id.desc()).limit(50)
    )
    items = [
        {
            "id": n.id,
            "kind": n.kind,
            "title": n.title,
            "body": n.body,
            "order_no": db.get(ServiceOrder, n.order_id).no if n.order_id else None,
            "sms": n.sms,
            "at": iso(n.at),
            "read": n.read_at is not None,
        }
        for n in rows
    ]
    return {"unread": _unread(db, p), "items": items}


@router.post("/notices/read")
def read_all(p: Provider = Depends(current_provider), db: Session = Depends(get_db)):
    now = utcnow()
    for n in db.scalars(
        select(ProviderNotice).where(ProviderNotice.provider_id == p.id, ProviderNotice.read_at.is_(None))
    ):
        n.read_at = now
    db.commit()
    return {"unread": 0}


@router.get("/statement")
def statement(period: str = "", p: Provider = Depends(current_provider), db: Session = Depends(get_db)):
    """结算对账（B4-37）：这个月每单的分润记录（只记录不结算）+ 已出的月度分润单（扣罚、赔付、状态）"""
    period = period or fulfil.current_period()
    rows = db.scalars(
        select(OrderSplit)
        .where(OrderSplit.provider_id == p.id, OrderSplit.period == period)
        .order_by(OrderSplit.at.desc())
    ).all()
    out = split_table(list(rows), period)
    periods = db.scalars(
        select(OrderSplit.period).where(OrderSplit.provider_id == p.id).distinct().order_by(OrderSplit.period.desc())
    ).all()
    bill = db.scalar(
        select(ProfitBill).where(
            ProfitBill.provider_id == p.id, ProfitBill.period == period, ProfitBill.kind == "provider"
        )
    )
    out["periods"] = list(periods) or [period]
    out["bill"] = (
        {
            "no": bill.no,
            "status": bill.status,
            "status_text": rules.BILL_STATUS[bill.status],
            "amount": bill.amount,
            "lines": [{"kind": rules.LINE_KINDS[x.kind], "amount": x.amount, "note": x.note} for x in bill.lines],
        }
        if bill
        else None
    )
    return out
