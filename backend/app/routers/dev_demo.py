"""开发模式专用：居民端演示页（/r/demo/）用的接口（DEV_MODE=0 时不挂载）。

演示给外人看「居民在手机上报修 → 后台工单池马上出现 → 后台派单后手机上进度跟着走」。居民报修、查本户工单的正式
接口（A3-07 接口约定、B3-23/B3-24 我的工单）做好之前，演示页走这里；正式接口上线后演示页改调正式接口，本文件删掉。

- `GET /api/dev/demo-login`：用演示数据里第一位已绑定的居民登录，跳到演示页；
- `GET /api/dev/demo/home`：兼容旧演示页面，使用正式居民首页的同一个接口实现；
- `GET /api/dev/demo/parcels`：本户快递，待取的和近 7 天取走的（居民查件 B3-60 做好前用）；
- `GET /api/dev/demo/tickets`、`POST /api/dev/demo/tickets`：本户工单、报修建单（建单和智能体报修走同一个
  `create_resident_ticket`，只能给自己绑定的房屋建，来源记 ai）。
"""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Building, House, Resident
from ..models.parcels import Parcel
from ..models.tickets import Ticket
from ..rules.family_care import DEMO_TICKET_SOURCE
from ..rules.tickets import TICKET_STATUS
from ..security import create_resident_token
from ..serial.tickets import ticket_out
from ..services.tickets import create_resident_ticket
from ..timeutil import iso, utcnow
from .dev_resident import TOKEN_KEY, js
from .resident import resident_home

DEV_ONLY = True  # main.py 只在 DEV_MODE=1 时挂载

router = APIRouter(prefix="/api/dev", tags=["开发模拟"])

DEMO_BUILDING = "1栋"  # 演示数据的楼（seed/houses.py），联调楼的居民名字是「张联调」这类，不适合给外人看
PICKED_DAYS = 7  # 快递页显示近几天取走的


class DemoTicketIn(BaseModel):
    category: str
    urgency: str
    title: str
    description: str = ""
    photos: list[int] = Field(default=[], description="居民传好的照片 file_id（POST /api/resident/uploads）")


@router.get("/demo-login", response_class=HTMLResponse)
def demo_login(db: Session = Depends(get_db)):
    if not config.SEED_DEMO_DATA:
        raise HTTPException(404, "未启用演示登录")
    resident = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()
    if resident is None:
        raise HTTPException(404, f"演示数据里没有已绑定的居民：确认 DEV_MODE=1 且灌过演示数据（{DEMO_BUILDING}）")
    token = create_resident_token(resident.id, resident.house_id)
    script = f"localStorage.setItem({js(TOKEN_KEY)}, {js(token)}); location.replace('/r/demo/');"
    return f"<!doctype html><meta charset=utf-8><title>进入演示</title><script>{script}</script>"


router.add_api_route("/demo/home", resident_home, methods=["GET"])


@router.get("/demo/parcels")
def demo_parcels(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    since = utcnow() - timedelta(days=PICKED_DAYS)
    rows = db.scalars(
        select(Parcel)
        .where(
            Parcel.house_id == me.house_id,
            Parcel.phone_tail == me.phone[-4:],
            (Parcel.status == "waiting") | (Parcel.out_at >= since),
        )
        .order_by(Parcel.in_at.desc())
    ).all()
    return {
        "items": [
            {
                "id": p.id,
                "carrier": p.carrier,
                "tracking_tail": p.tracking_no[-4:],
                "pickup_code": p.pickup_code,
                "status": p.status,
                "in_at": iso(p.in_at),
                "out_at": iso(p.out_at),
            }
            for p in rows
        ]
    }


@router.get("/demo/tickets")
def demo_tickets(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    tickets = db.scalars(
        select(Ticket)
        .where(Ticket.house_id == me.house_id, Ticket.source != DEMO_TICKET_SOURCE)
        .order_by(Ticket.id.desc())
    ).all()
    return {"status_labels": TICKET_STATUS, "items": [ticket_out(t, detail=True) for t in tickets]}


@router.post("/demo/tickets", status_code=201)
def demo_new_ticket(body: DemoTicketIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    ticket = create_resident_ticket(db, resident_id=me.id, house_id=me.house_id, **body.model_dump())
    db.commit()
    return ticket_out(ticket, detail=True)
