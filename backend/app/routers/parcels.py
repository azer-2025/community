"""快递驿站 · 入库（B2-61，docs/survey/parcel-station.md、D-203）：驿站员扫码枪扫或手输运单号，按手机尾号匹配住户，抄驿站系统的取件码入库。员工令牌。

到件通知在 B3-61 接，扫码出库在 B4-56，居民查件在 B3-60。
"""

import re
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident, require
from ..models.houses import House, Resident
from ..models.parcels import Parcel
from ..models.staff import Staff
from ..rules.parcels import (
    CARRIER_PREFIX,
    CARRIERS,
    PHONE_TAIL_DIGITS,
    PICKUP_CODE_MAX,
    STATUS,
    TRACKING_NO_MAX,
    TRACKING_NO_MIN,
    WAITING,
)
from ..serial.parcels import house_match_out, parcel_out
from ..services import parcels
from ..timeutil import cn_day_start, cn_today, utcnow

router = APIRouter(prefix="/api/parcels", tags=["快递驿站"])
station = require("station", "manager")
TAIL = rf"^\d{{{PHONE_TAIL_DIGITS}}}$"
TRACKING = re.compile(rf"[A-Z0-9]{{{TRACKING_NO_MIN},{TRACKING_NO_MAX}}}")


class ParcelIn(BaseModel):
    tracking_no: str
    carrier: str
    phone_tail: str = Field(pattern=TAIL)
    pickup_code: str = Field(max_length=PICKUP_CODE_MAX)
    house_id: int | None = None  # 对上多户时驿站员选的那一户
    no_house: bool = False  # 驿站员看了面单，对上的住户都不是：照常入库，不关联住户

    @field_validator("tracking_no")
    @classmethod
    def _tracking(cls, v: str) -> str:
        v = parcels.normalize_tracking(v)
        if not TRACKING.fullmatch(v):
            raise ValueError(f"运单号要 {TRACKING_NO_MIN}～{TRACKING_NO_MAX} 位字母或数字")
        return v

    @field_validator("carrier")
    @classmethod
    def _carrier(cls, v: str) -> str:
        if v not in CARRIERS:
            raise ValueError("请选择快递公司")
        return v

    @field_validator("pickup_code")
    @classmethod
    def _code(cls, v: str) -> str:
        if not (v := v.strip()):
            raise ValueError("请填写取件码")
        return v


@router.get("/meta")
def meta(_: Staff = Depends(station)):
    return {
        "carriers": CARRIERS,
        "carrier_prefix": CARRIER_PREFIX,
        "status": STATUS,
        "tracking_no": {"min": TRACKING_NO_MIN, "max": TRACKING_NO_MAX},
        "phone_tail_digits": PHONE_TAIL_DIGITS,
        "pickup_code_max": PICKUP_CODE_MAX,
    }


@router.get("/match")
def match(tail: str = Query(pattern=TAIL), _: Staff = Depends(station), db: Session = Depends(get_db)):
    """手机尾号对上的住户（查 B 的居民档案，D-203 Q22）。"""
    return {"houses": [house_match_out(h, rs) for h, rs in parcels.match_houses(db, tail)]}


def _house_for(db: Session, body: ParcelIn) -> int | None:
    """按尾号匹配结果定关联哪一户：只对上 1 户直接用；对上多户必须驿站员选；都不是就不关联。"""
    if body.no_house:
        return None
    candidates = [h.id for h, _ in parcels.match_houses(db, body.phone_tail)]
    if body.house_id is not None:
        if body.house_id not in candidates:
            raise HTTPException(400, f"这一户的手机号尾号不是 {body.phone_tail}，请重新选")
        return body.house_id
    if len(candidates) > 1:
        raise HTTPException(400, f"尾号 {body.phone_tail} 对上了 {len(candidates)} 户，请看面单上的地址选是哪一户")
    return candidates[0] if candidates else None


@router.post("")
def create(body: ParcelIn, me: Staff = Depends(station), db: Session = Depends(get_db)):
    if old := db.scalar(select(Parcel).where(Parcel.tracking_no == body.tracking_no)):
        raise HTTPException(409, f"运单号 {body.tracking_no} 已经入库过了（取件码 {old.pickup_code}）")
    clash = db.scalar(
        select(Parcel).where(Parcel.pickup_code == body.pickup_code, Parcel.status.in_((WAITING, "exception")))
    )
    if clash:
        raise HTTPException(
            409, f"取件码 {body.pickup_code} 已经有一件待取的包裹（运单尾号 {clash.tracking_no[-4:]}），请核对"
        )
    p = Parcel(
        tracking_no=body.tracking_no,
        carrier=body.carrier,
        phone_tail=body.phone_tail,
        house_id=_house_for(db, body),
        pickup_code=body.pickup_code,
        status=WAITING,
        source="manual",
        in_at=utcnow(),
        operator_id=me.id,
    )
    db.add(p)
    db.commit()
    return parcel_out(p, db.get(House, p.house_id) if p.house_id else None)


@router.get("")
def list_parcels(
    day: date | None = None,
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    _: Staff = Depends(station),
    db: Session = Depends(get_db),
):
    """某一天（北京时间，默认今天）入库的包裹，新的在前；waiting 是这一天入库里还没取的件数。"""
    day = day or cn_today()
    conds = [Parcel.in_at >= cn_day_start(day), Parcel.in_at < cn_day_start(day + timedelta(days=1))]
    count = select(func.count()).select_from(Parcel)
    total = db.scalar(count.where(*conds)) or 0
    waiting = db.scalar(count.where(*conds, Parcel.status == WAITING)) or 0
    rows = db.execute(
        select(Parcel, House)
        .outerjoin(House, House.id == Parcel.house_id)
        .where(*conds)
        .order_by(Parcel.in_at.desc(), Parcel.id.desc())
        .offset((page - 1) * size)
        .limit(size)
    ).all()
    return {"day": day.isoformat(), "total": total, "waiting": waiting, "items": [parcel_out(*row) for row in rows]}


def _info(p, house=None):
    return dict(
        parcel_out(p, house),
        tracking_tail=p.tracking_no[-4:],
        proxy_name=p.proxy_name,
        proxy_tail=p.proxy_tail,
        note=p.handling_note,
        aged=p.status in ("waiting", "exception") and utcnow() - p.in_at >= timedelta(hours=72),
    )


def _mine(me):
    return (Parcel.house_id == me.house_id, Parcel.phone_tail == me.phone[-4:])


@router.get("/mine")
def mine(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Parcel)
        .where(*_mine(me), (Parcel.out_at.is_(None)) | (Parcel.out_at >= utcnow() - timedelta(days=7)))
        .order_by(Parcel.id.desc())
    )
    return {"items": [_info(p) for p in rows]}


class Proxy(BaseModel):
    name: str = Field("", max_length=40)
    tail: str = Field("", pattern="^([0-9]{4})?$")


@router.post("/{key}/proxy")
def proxy(key: int, body: Proxy, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    p = db.scalar(select(Parcel).where(Parcel.id == key, *_mine(me)).with_for_update())
    if not p:
        raise HTTPException(404, "未找到包裹")
    if p.status != "waiting":
        raise HTTPException(409, "仅待取件可以申请代取")
    if bool(body.name.strip()) != bool(body.tail):
        raise HTTPException(400, "请填写代取人和手机尾号")
    p.proxy_name = body.name.strip() or None
    p.proxy_tail = body.tail or None
    db.commit()
    return _info(p)


@router.get("/board")
def board(_: Staff = Depends(station), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Parcel, House)
        .outerjoin(House, House.id == Parcel.house_id)
        .where((Parcel.out_at.is_(None)) | (Parcel.out_at >= utcnow() - timedelta(days=7)))
        .order_by(Parcel.id.desc())
    )
    return [_info(p, h) for p, h in rows]


class Action(BaseModel):
    action: str = Field(pattern="^(pick|return|exception|resolve|follow)$")
    code: str = Field("", max_length=20)
    tail: str = Field("", max_length=4)
    note: str = Field("", max_length=200)


@router.post("/{key}/handle")
def handle(key: int, body: Action, staff: Staff = Depends(station), db: Session = Depends(get_db)):
    p = db.get(Parcel, key, with_for_update=True)
    if not p or p.status not in ("waiting", "exception"):
        raise HTTPException(409, "包裹不存在或已出库")
    act = body.action
    if act == "pick":
        if p.status != "waiting" or body.code.strip() != p.pickup_code or body.tail != (p.proxy_tail or p.phone_tail):
            raise HTTPException(409, "请核实状态、取件码和取件人手机尾号")
        p.status = "picked"
    else:
        if not body.note.strip():
            raise HTTPException(400, "请填写处理说明")
        if act == "resolve" and p.status != "exception":
            raise HTTPException(409, "该件无异常")
        p.handling_note = body.note.strip()
        p.status = {"return": "returned", "resolve": "waiting", "exception": "exception", "follow": p.status}[act]
    if p.status in ("picked", "returned"):
        p.out_at = utcnow()
    p.handled_by = staff.id
    db.commit()
    return _info(p)
