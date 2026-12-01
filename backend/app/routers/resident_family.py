"""居民本人发起邀请，指定家属以自己的住户身份确认。"""

import hmac
from datetime import date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..deps import current_resident
from ..models.elders import Elder
from ..models.houses import Resident
from ..models.resident_family import FamilyCheckinReminder, FamilyInvitation
from ..rules.eldercare import MANUAL_FAMILY_REMINDER_CHANNELS
from ..services import eldercare, household, notify
from ..services.resident import masked
from ..timeutil import cn_date, iso, utcnow
from .resident import CodeIn, phone_ok

INVALID = "邀请已失效，或不属于当前账号"
REMINDER_UNAVAILABLE = "这位家人暂未允许您提醒报平安"


def private_response(response: Response) -> None:
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Authorization"


router = APIRouter(prefix="/api/resident/family", tags=["居民端：家人"], dependencies=[Depends(private_response)])


class InviteIn(CodeIn):
    share_checkin: bool = False


def bound_as(resident: Resident | None, phone: str, house: int | None) -> bool:
    return bool(resident and resident.activated and resident.phone == phone and resident.house_id == house)


def compatible(inviter: Resident, member: Resident) -> bool:
    return inviter.house_id != member.house_id or household.group_of(inviter) == household.group_of(member)


def accepted_by(invite: FamilyInvitation, member: Resident) -> bool:
    return invite.member_id == member.id and bound_as(member, invite.invitee_phone, invite.member_house)


def can_view_invite(invite: FamilyInvitation, inviter: Resident | None, member: Resident) -> bool:
    return bool(
        inviter and bound_as(inviter, invite.inviter_phone, invite.inviter_house) and compatible(inviter, member)
    )


def own_elder(db: Session, me: Resident) -> Elder | None:
    elder = eldercare.elder_of(db, me)
    return elder if elder is not None and elder.house_id == me.house_id else None


def pending(invite: FamilyInvitation) -> bool:
    return invite.member_id is None and invite.expires_at > utcnow()


def invite_out(invite: FamilyInvitation, inviter: Resident, member: Resident | None, me: Resident) -> dict:
    self_invited = me.id == inviter.id
    other = member if self_invited else inviter
    return {
        "id": invite.id,
        "name": other.name if other else None,
        "phone": masked(invite.invitee_phone) if self_invited else None,
        "outgoing": self_invited,
        "state": "pending" if invite.member_id is None else "active",
        "share_checkin": invite.share_checkin,
        "allow_checkin_reminder": invite.allow_checkin_reminder,
        "expires_at": iso(invite.expires_at) if invite.member_id is None else None,
    }


@router.get("")
def family(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    invites = db.scalars(
        select(FamilyInvitation)
        .where(
            FamilyInvitation.revoked_at.is_(None),
            or_(FamilyInvitation.inviter_id == me.id, FamilyInvitation.member_id == me.id),
        )
        .order_by(FamilyInvitation.expires_at.desc())
    )
    items = []
    for invite in invites:
        inviter = db.get(Resident, invite.inviter_id)
        if not bound_as(inviter, invite.inviter_phone, invite.inviter_house):
            continue
        member = db.get(Resident, invite.member_id) if invite.member_id is not None else None
        if pending(invite) or (
            bound_as(member, invite.invitee_phone, invite.member_house) and compatible(inviter, member)
        ):
            items.append(invite_out(invite, inviter, member, me))
    return {"can_share_checkin": own_elder(db, me) is not None, "items": items}


def checkin_snapshot(elder: Elder, now: datetime) -> tuple[date | None, datetime | None]:
    at = elder.last_checkin_at
    if at is not None and at > now:
        at = None
    day = elder.last_checkin or (cn_date(at) if at is not None else None)
    if day is not None and day > cn_date(now):
        day = None
    if at is not None and cn_date(at) != day:
        at = None
    return day, at


def reminder_key(phone: str) -> str:
    return hmac.digest(config.SECRET_KEY.encode(), f"family-checkin-reminder:{phone}".encode(), "sha256").hex()


def receiving_reminders(invite: FamilyInvitation, elder: Elder, today: date) -> bool:
    return invite.allow_checkin_reminder and elder.consent_at is not None and not eldercare.away_on(elder, today)


@router.get("/checkins")
def family_checkins(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.execute(
        select(FamilyInvitation, Resident, Elder)
        .select_from(FamilyInvitation)
        .join(Resident, Resident.id == FamilyInvitation.inviter_id)
        .join(Elder, (Elder.resident_id == Resident.id) & (Elder.house_id == Resident.house_id))
        .where(
            FamilyInvitation.member_id == me.id,
            FamilyInvitation.share_checkin,
            FamilyInvitation.revoked_at.is_(None),
        )
        .order_by(FamilyInvitation.expires_at.desc(), FamilyInvitation.id)
    )
    now = utcnow()
    today = cn_date(now)
    reminded = set(
        db.scalars(
            select(FamilyCheckinReminder.elder_id).where(
                FamilyCheckinReminder.sender_key == reminder_key(me.phone), FamilyCheckinReminder.day == today
            )
        )
    )
    items = []
    for invite, inviter, elder in rows:
        if not (can_view_invite(invite, inviter, me) and accepted_by(invite, me)):
            continue
        day, at = checkin_snapshot(elder, now)
        reminder_status = "unavailable"
        if day != today and receiving_reminders(invite, elder, today):
            reminder_status = "sent" if elder.id in reminded else "available"
        items.append(
            {
                "id": invite.id,
                "name": inviter.name,
                "reported_today": day == today,
                "last_checkin_at": iso(at),
                "last_checkin_day": day.isoformat() if day is not None else None,
                "reminder_status": reminder_status,
            }
        )
    return {"items": items}


@router.post("/invitations")
def invite(body: InviteIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    phone = phone_ok(body.phone)
    if phone == me.phone:
        raise HTTPException(400, "请填写家人本人的手机号")
    # 同一邀请人的重复请求串行处理，包含 SQLite 联调环境。
    signed_phone, signed_house = me.phone, me.house_id
    db.execute(update(Resident).where(Resident.id == me.id).values(id=Resident.id))
    inviter = db.get(Resident, me.id, populate_existing=True)
    if not bound_as(inviter, signed_phone, signed_house):
        raise HTTPException(401, "登录已失效，请重新登录")
    if body.share_checkin and own_elder(db, me) is None:
        raise HTTPException(400, "当前账号没有可以共享的报平安记录")
    current = db.scalar(
        select(FamilyInvitation).where(
            FamilyInvitation.inviter_id == me.id,
            FamilyInvitation.invitee_phone == phone,
            FamilyInvitation.revoked_at.is_(None),
        )
    )
    now = utcnow()
    if current:
        member = db.get(Resident, current.member_id) if current.member_id is not None else None
        if bound_as(me, current.inviter_phone, current.inviter_house):
            if bound_as(member, phone, current.member_house) and compatible(me, member):
                raise HTTPException(409, "已经绑定这位家人")
            if pending(current) and current.share_checkin == body.share_checkin:
                db.commit()
                return invite_out(current, me, None, me)
        current.revoked_at = now
        db.flush()
    created = FamilyInvitation(
        id=uuid4().hex,
        inviter_id=me.id,
        inviter_phone=me.phone,
        inviter_house=me.house_id,
        invitee_phone=phone,
        share_checkin=body.share_checkin,
        expires_at=now + timedelta(days=7),
    )
    db.add(created)
    db.commit()
    return invite_out(created, me, None, me)


def for_invitee(db: Session, invitation: UUID, me: Resident) -> tuple[FamilyInvitation, Resident]:
    invite = db.get(FamilyInvitation, invitation.hex)
    if invite is None or invite.revoked_at is not None or invite.invitee_phone != me.phone:
        raise HTTPException(404, INVALID)
    inviter = db.get(Resident, invite.inviter_id)
    if not can_view_invite(invite, inviter, me):
        raise HTTPException(404, INVALID)
    if pending(invite) or accepted_by(invite, me):
        return invite, inviter
    raise HTTPException(404, INVALID)


@router.get("/invitations/{invitation}")
def preview(invitation: UUID, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    invite, inviter = for_invitee(db, invitation, me)
    return invite_out(invite, inviter, me, me)


@router.post("/invitations/{invitation}/accept")
def accept(invitation: UUID, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    invite, inviter = for_invitee(db, invitation, me)
    if invite.member_id is None:
        db.execute(
            update(FamilyInvitation)
            .where(
                FamilyInvitation.id == invite.id,
                FamilyInvitation.revoked_at.is_(None),
                FamilyInvitation.member_id.is_(None),
                FamilyInvitation.expires_at > utcnow(),
            )
            .values(member_id=me.id, member_house=me.house_id)
        )
        db.refresh(invite)
        if invite.revoked_at is not None or invite.member_id != me.id:
            raise HTTPException(404, INVALID)
        db.commit()
    return invite_out(invite, inviter, me, me)


@router.get("/invitations/{invitation}/checkin")
def shared_checkin(invitation: UUID, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    invite, inviter = for_invitee(db, invitation, me)
    if invite.member_id != me.id or not invite.share_checkin:
        raise HTTPException(404, INVALID)
    elder = own_elder(db, inviter)
    if elder is None:
        raise HTTPException(404, "没有可共享的报平安记录")
    return {"name": inviter.name, "last_checkin_at": iso(elder.last_checkin_at)}


class ReminderPermissionIn(BaseModel):
    allowed: bool


@router.patch("/invitations/{invitation}/reminder-permission")
def set_reminder_permission(
    invitation: UUID,
    body: ReminderPermissionIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    locked = db.execute(
        update(FamilyInvitation)
        .where(
            FamilyInvitation.id == invitation.hex,
            FamilyInvitation.inviter_id == me.id,
            FamilyInvitation.revoked_at.is_(None),
            FamilyInvitation.share_checkin,
        )
        .values(id=FamilyInvitation.id)
    )
    if locked.rowcount != 1:
        raise HTTPException(404, INVALID)
    invite = db.get(FamilyInvitation, invitation.hex)
    member = db.get(Resident, invite.member_id) if invite.member_id is not None else None
    if not (member and accepted_by(invite, member) and can_view_invite(invite, me, member)):
        raise HTTPException(404, INVALID)
    if body.allowed:
        elder = own_elder(db, me)
        if elder is None or elder.consent_at is None:
            raise HTTPException(409, "请先启用银发守护的报平安功能")
    invite.allow_checkin_reminder = body.allowed
    db.commit()
    return {"allow_checkin_reminder": invite.allow_checkin_reminder}


@router.post("/invitations/{invitation}/reminder")
def remind_checkin(invitation: UUID, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    # 和授权开关、撤权共用邀请行锁；SQLite 的写锁也保证并发重试不会重复发消息。
    locked = db.execute(
        update(FamilyInvitation)
        .where(
            FamilyInvitation.id == invitation.hex,
            FamilyInvitation.member_id == me.id,
            FamilyInvitation.revoked_at.is_(None),
            FamilyInvitation.share_checkin,
            FamilyInvitation.allow_checkin_reminder,
        )
        .values(id=FamilyInvitation.id)
    )
    if locked.rowcount != 1:
        raise HTTPException(404, REMINDER_UNAVAILABLE)
    invite, inviter = for_invitee(db, invitation, me)
    # PostgreSQL 锁住同一老人，防止与报平安或再次邀请后的发送同时提交。
    elder = db.scalar(
        select(Elder).where(Elder.resident_id == inviter.id, Elder.house_id == inviter.house_id).with_for_update()
    )
    now = utcnow()
    today = cn_date(now)
    if elder is None or not receiving_reminders(invite, elder, today):
        raise HTTPException(404, REMINDER_UNAVAILABLE)
    day, _ = checkin_snapshot(elder, now)
    if day == today:
        return {"status": "already_reported"}
    key = reminder_key(me.phone)
    if db.get(FamilyCheckinReminder, (key, today, elder.id)):
        return {"status": "already_sent"}
    db.add(FamilyCheckinReminder(sender_key=key, day=today, elder_id=elder.id))
    notify.send(
        db,
        biz="checkin",
        title="家人提醒您报平安",
        body=f"{me.name}想知道您今天是否平安，有空时点开报个平安。",
        link="/s/elder/#checkin",
        channels=MANUAL_FAMILY_REMINDER_CHANNELS,
        resident=inviter,
    )
    db.commit()
    return {"status": "sent"}


@router.delete("/invitations/{invitation}", status_code=204)
def revoke(invitation: UUID, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    invite = db.get(FamilyInvitation, invitation.hex)
    if invite is None or me.id not in (invite.inviter_id, invite.member_id):
        raise HTTPException(404, INVALID)
    db.execute(
        update(FamilyInvitation)
        .where(FamilyInvitation.id == invite.id, FamilyInvitation.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
    db.commit()
