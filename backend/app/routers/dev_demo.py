"""开发模式专用：居民端演示页（/r/demo/）用的接口（DEV_MODE=0 时不挂载）。

演示给外人看「居民在手机上报修 → 后台工单池马上出现 → 后台派单后手机上进度跟着走」。居民报修、查本户工单的正式
接口（A3-07 接口约定、B3-23/B3-24 我的工单）做好之前，演示页走这里；正式接口上线后演示页改调正式接口，本文件删掉。

- `GET /api/dev/demo-login`：用演示数据里第一位已绑定的居民登录，跳到演示页；
- `GET /api/dev/demo/home`：首页要的称呼、房屋、待取快递、最新通知，家庭相册的张数、同户成员和最近几张（服务页入口、
  管家里「看看最近的照片」用，A 的 AI 相册）；
- `GET /api/dev/demo/parcels`：本户快递，待取的和近 7 天取走的（居民查件 B3-60 做好前用）；
- `GET /api/dev/demo/policies`：居民政策（B 的惠民政策库，为我推荐页 B3-46 做好前用）：上架的，加上导入后还在等街道
  核对（B2-68）的，后者每条带 `status`，演示页标出来；
- `GET /api/dev/demo/tickets`、`POST /api/dev/demo/tickets`：本户工单、报修建单（建单和智能体报修走同一个
  `create_resident_ticket`，只能给自己绑定的房屋建，来源记 ai）。
"""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import current_resident
from ..models.album import AlbumPhoto
from ..models.houses import Building, House, Resident
from ..models.notices import Notice
from ..models.parcels import Parcel
from ..models.policy import Policy
from ..models.tickets import Ticket
from ..rules.policy import PUBLISHED
from ..rules.tickets import OPEN_STATUSES, TICKET_STATUS
from ..security import create_resident_token
from ..serial.album import photo_out
from ..serial.policy import policy_detail
from ..serial.tickets import ticket_out
from ..services import household
from ..services.album import album_of, space_of
from ..services.tickets import create_resident_ticket
from ..timeutil import iso, utcnow
from .dev_resident import TOKEN_KEY, js

DEV_ONLY = True  # main.py 只在 DEV_MODE=1 时挂载

router = APIRouter(prefix="/api/dev", tags=["开发模拟"])

DEMO_BUILDING = "1栋"  # 演示数据的楼（seed/houses.py），联调楼的居民名字是「张联调」这类，不适合给外人看
NOTICES_ON_HOME = 3
RECENT_PHOTOS = 6  # 管家里的相册卡片放 3×2 张
PICKED_DAYS = 7  # 快递页显示近几天取走的
POLICY_REVIEWING = "待核对"  # 导入后等街道核对（B2-68），演示页也列出来，标明还没核对


class DemoTicketIn(BaseModel):
    category: str
    urgency: str
    title: str
    description: str = ""


@router.get("/demo-login", response_class=HTMLResponse)
def demo_login(db: Session = Depends(get_db)):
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


@router.get("/demo/home")
def demo_home(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    parcels = db.scalars(
        select(Parcel).where(Parcel.house_id == me.house_id, Parcel.status == "waiting").order_by(Parcel.in_at)
    ).all()
    notices = db.scalars(
        select(Notice).where(Notice.published).order_by(Notice.created_at.desc()).limit(NOTICES_ON_HOME)
    ).all()
    open_tickets = db.scalars(
        select(Ticket).where(Ticket.house_id == me.house_id, Ticket.status.in_(OPEN_STATUSES))
    ).all()
    album = album_of(db, me)
    recent = db.scalars(
        select(AlbumPhoto)
        .where(AlbumPhoto.album_id == album.id)
        .order_by(AlbumPhoto.sort_at.desc(), AlbumPhoto.id.desc())
        .limit(RECENT_PHOTOS)
    ).all()
    return {
        "name": me.name,
        "phone": f"{me.phone[:3]}****{me.phone[-4:]}",
        "house": me.house.label,
        "parcels": [{"carrier": p.carrier, "pickup_code": p.pickup_code} for p in parcels],
        "notices": [{"id": n.id, "kind": n.kind, "title": n.title} for n in notices],
        "open_tickets": len(open_tickets),
        "album": {
            "photos": space_of(db, album).photos,
            "members": [r.name for r in household.members(db, me)],
            "recent": [photo_out(p) for p in recent],
        },
    }


@router.get("/demo/parcels")
def demo_parcels(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    since = utcnow() - timedelta(days=PICKED_DAYS)
    rows = db.scalars(
        select(Parcel)
        .where(Parcel.house_id == me.house_id, (Parcel.status == "waiting") | (Parcel.out_at >= since))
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


@router.get("/demo/policies")
def demo_policies(_: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Policy)
        .where(Policy.audience == "居民", Policy.status.in_((PUBLISHED, POLICY_REVIEWING)))
        .options(selectinload(Policy.conditions), selectinload(Policy.materials), selectinload(Policy.channels))
        .order_by(Policy.code)
    ).all()
    return {"items": [policy_detail(p) for p in rows]}


@router.get("/demo/tickets")
def demo_tickets(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    tickets = db.scalars(select(Ticket).where(Ticket.house_id == me.house_id).order_by(Ticket.id.desc())).all()
    return {"status_labels": TICKET_STATUS, "items": [ticket_out(t, detail=True) for t in tickets]}


@router.post("/demo/tickets", status_code=201)
def demo_new_ticket(body: DemoTicketIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    ticket = create_resident_ticket(db, resident_id=me.id, house_id=me.house_id, photos=[], **body.model_dump())
    db.commit()
    return ticket_out(ticket, detail=True)
