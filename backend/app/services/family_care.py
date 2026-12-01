"""家庭守护演练只处理专用住户、家属和值班账号。"""

from datetime import datetime
from secrets import token_hex

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .. import config
from ..models.elders import Elder, FamilyContact
from ..models.family_care import CareAccess, CareGrant, CareSubmission, CareVisit
from ..models.houses import Resident
from ..models.staff import Staff
from ..models.tickets import TicketEvent
from ..rules import family_care as rules
from ..timeutil import cn_date, iso, utcnow
from . import eldercare, household, notify
from .tickets import create_ticket

BASE_URL = "/s/elder/care"
NOT_FOUND = "没有找到该守护记录，或授权已失效"


def enabled() -> bool:
    return config.DEV_MODE and config.FAMILY_CARE_DEMO


def eligible_resident(resident: Resident) -> bool:
    return (
        enabled()
        and resident.activated
        and resident.id in rules.DEMO_RESIDENT_IDS
        and (resident.house.building_id in (rules.DEMO_BUILDING_ID, rules.DEMO_FAMILY_BUILDING_ID))
    )


def require_demo(resident: Resident) -> None:
    if not eligible_resident(resident):
        raise HTTPException(404, "家庭守护演练暂不可用")


def _subject(elder: Elder | None) -> bool:
    return bool(
        elder
        and elder.id in rules.DEMO_ELDER_IDS
        and elder.resident
        and eligible_resident(elder.resident)
        and elder.house_id == elder.resident.house_id
        and elder.house.building_id == rules.DEMO_BUILDING_ID
    )


def _lock(db: Session, elder_id: int) -> Elder | None:
    """PG 锁该老人行。SQLite 也通过写入获取锁，覆盖并发建单、撤权和回执重试。"""
    db.execute(update(Elder).where(Elder.id == elder_id).values(id=Elder.id))
    return db.get(Elder, elder_id, populate_existing=True)


def own_elder(db: Session, me: Resident, *, writing: bool = False) -> Elder:
    require_demo(me)
    elder = eldercare.elder_of(db, me)
    if elder is not None and writing:
        elder = _lock(db, elder.id)
    if not _subject(elder) or elder.resident_id != me.id:
        raise HTTPException(404, NOT_FOUND)
    return elder


def _binding(elder: Elder, family: Resident, contact: FamilyContact) -> tuple[int, str, int, str, int]:
    return elder.house_id, household.group_of(elder.resident), family.house_id, household.group_of(family), contact.id


def _contact(elder: Elder, family: Resident) -> FamilyContact | None:
    if not _subject(elder) or not eligible_resident(family) or not family.phone or family.id == elder.resident_id:
        return None
    if family.house_id == elder.house_id and household.group_of(family) != household.group_of(elder.resident):
        return None
    return next((contact for contact in elder.contacts if contact.phone == family.phone), None)


def _grant(db: Session, elder: Elder, family: Resident) -> CareGrant | None:
    contact = _contact(elder, family)
    if contact is None:
        return None
    grant = db.get(CareGrant, (elder.id, family.id))
    if grant is None or (
        grant.elder_house,
        grant.elder_group,
        grant.family_house,
        grant.family_group,
        grant.contact_id,
    ) != _binding(elder, family, contact):
        return None
    return grant


def _write_access(db: Session, elder_id: int, actor: Resident | Staff, kind: str, reference: str = "") -> None:
    db.add(CareAccess(elder_id=elder_id, actor_id=actor.id, actor_name=actor.name, kind=kind, reference=reference))


def _checkin_out(elder: Elder, now: datetime) -> dict:
    today = cn_date(now)
    at, day = elder.last_checkin_at, elder.last_checkin
    if at is not None and (cn_date(at) != day or at > now) or day is not None and day > today:
        state, at = "stale", None
    elif day is None:
        state = "empty"
    else:
        state = "reported" if day == today else "pending"
    return {
        "state": state,
        "label": rules.CHECKIN_STATES[state],
        "confirmed_at": iso(at),
        "confirmed_day": day.isoformat() if day is not None and state != "stale" else None,
        "updated_at": iso(now),
        "source": elder.last_checkin_source if state != "stale" else "",
    }


def checkin(db: Session, me: Resident) -> dict:
    elder = own_elder(db, me, writing=True)
    now = utcnow()
    if _checkin_out(elder, now)["state"] != "reported":
        # 专用演练老人没有实际呼救授权。复用已有报平安字段，今日重复提交保持首次确认时间。
        eldercare.checkin(db, elder, "在家庭守护演练中", now)
    return _checkin_out(elder, now)


def _grant_out(db: Session, elder: Elder, family: Resident) -> dict:
    grant = _grant(db, elder, family)
    return {
        "id": family.id,
        "name": family.name,
        "view_checkin": bool(grant and grant.view_checkin),
        "request_visit": bool(grant and grant.request_visit),
    }


def set_grant(db: Session, me: Resident, family_id: int, view_checkin: bool | None, request_visit: bool | None) -> dict:
    elder = own_elder(db, me, writing=True)
    family = db.get(Resident, family_id)
    contact = _contact(elder, family) if family else None
    if contact is None:
        raise HTTPException(404, "请先核验并登记该家属的住户身份")
    grant = db.get(CareGrant, (elder.id, family_id))
    if not _grant(db, elder, family):
        if grant is None:
            grant = CareGrant(elder_id=elder.id, family_id=family_id, visit_version=0)
            db.add(grant)
        grant.elder_house, grant.elder_group, grant.family_house, grant.family_group, grant.contact_id = _binding(
            elder, family, contact
        )
        grant.view_checkin = grant.request_visit = False
        # 旧台账或联系人重新核验后，不恢复旧工单的家属访问范围。
        grant.visit_version += 1
    changed = []
    if view_checkin is not None and grant.view_checkin != view_checkin:
        grant.view_checkin = view_checkin
        changed.append("checkin_on" if view_checkin else "checkin_off")
    if request_visit is not None and grant.request_visit != request_visit:
        grant.request_visit = request_visit
        grant.visit_version += 1
        changed.append("visit_on" if request_visit else "visit_off")
    if changed:
        grant.updated_at = utcnow()
        for kind in changed:
            _write_access(db, elder.id, me, kind, f"家属 {family.id}")
    db.flush()
    return _grant_out(db, elder, family)


def _own_data(db: Session, elder: Elder, me: Resident, now: datetime) -> dict:
    phones = {c.phone for c in elder.contacts}
    rows = db.scalars(
        select(Resident)
        .where(Resident.id.in_(rules.DEMO_RESIDENT_IDS), Resident.activated, Resident.phone.in_(phones))
        .order_by(Resident.id)
    )
    return {
        "name": me.name,
        "checkin": _checkin_out(elder, now),
        "contacts": [_grant_out(db, elder, r) for r in rows if _contact(elder, r)],
    }


def home(db: Session, me: Resident, focus: int | None) -> dict:
    require_demo(me)
    now = utcnow()
    mine = eldercare.elder_of(db, me)
    elders = db.scalars(select(Elder).where(Elder.id.in_(rules.DEMO_ELDER_IDS)).order_by(Elder.id)).all()
    guarded = []
    checkin_data = None
    visits = []
    for elder in elders:
        if elder.resident_id == me.id:
            continue
        grant = _grant(db, elder, me)
        if not grant or not (grant.view_checkin or grant.request_visit):
            continue
        guarded.append(
            {
                "id": elder.id,
                "name": elder.name,
                "view_checkin": grant.view_checkin,
                "request_visit": grant.request_visit,
            }
        )
        if focus != elder.id:
            continue
        if grant.view_checkin:
            checkin_data = _checkin_out(elder, now)
            _write_access(db, elder.id, me, "family_checkin", f"家属 {me.id}")
        if grant.request_visit:
            visits = recent_visits(db, elder.id, me.id, grant.visit_version)
    return {
        "me": _own_data(db, mine, me, now) if _subject(mine) else None,
        "guarded": guarded,
        "checkin": checkin_data,
        "visits": visits,
    }


def access_records(db: Session, me: Resident, before: int | None) -> dict:
    elder = own_elder(db, me)
    query = select(CareAccess).where(CareAccess.elder_id == elder.id)
    if before:
        query = query.where(CareAccess.id < before)
    rows = db.scalars(query.order_by(CareAccess.id.desc()).limit(rules.PAGE_SIZE + 1)).all()
    return {
        "items": [
            {
                "id": row.id,
                "at": iso(row.created_at),
                "kind": row.kind,
                "actor": row.actor_name,
                "reference": row.reference,
            }
            for row in rows[: rules.PAGE_SIZE]
        ],
        "next": rows[rules.PAGE_SIZE - 1].id if len(rows) > rules.PAGE_SIZE else None,
    }


def _visit_out(visit: CareVisit) -> dict:
    ticket = visit.ticket
    waiting = ticket.status == "pending" and utcnow() >= ticket.created_at + rules.DEMO_WAIT_WARNING
    return {
        "id": visit.id,
        "no": ticket.no,
        "state": ticket.status,
        "label": rules.VISIT_STATES[ticket.status],
        "outcome": rules.VISIT_OUTCOMES.get(visit.outcome),
        "created_at": iso(ticket.created_at),
        "accepted_at": iso(ticket.assigned_at),
        "arrived_at": iso(visit.arrived_at),
        "replied_at": iso(ticket.finished_at),
        "waiting": waiting,
    }


def recent_visits(db: Session, elder_id: int, family_id: int, version: int) -> list[dict]:
    submitted = select(CareSubmission.visit_id).where(
        CareSubmission.family_id == family_id, CareSubmission.grant_version == version
    )
    query = select(CareVisit).where(CareVisit.elder_id == elder_id, CareVisit.id.in_(submitted))
    return [_visit_out(row) for row in db.scalars(query.order_by(CareVisit.id.desc()).limit(rules.PAGE_SIZE))]


def _receiver(db: Session, building_id: int) -> Staff | None:
    if building_id != rules.DEMO_BUILDING_ID:
        return None
    return db.scalar(select(Staff).where(Staff.username == rules.DEMO_STAFF, Staff.active, Staff.role == "duty"))


def _visit_grant(db: Session, elder: Elder | None, me: Resident) -> CareGrant:
    require_demo(me)
    grant = _grant(db, elder, me) if _subject(elder) else None
    if not grant or not grant.request_visit:
        raise HTTPException(404, NOT_FOUND)
    return grant


def submit_visit(db: Session, me: Resident, elder_id: int, key: str, explanation: str) -> dict:
    require_demo(me)
    if elder_id not in rules.DEMO_ELDER_IDS:
        raise HTTPException(404, NOT_FOUND)
    elder = _lock(db, elder_id)
    grant = _visit_grant(db, elder, me)
    stored_key = f"{elder_id}:{key}"
    existing = db.scalar(
        select(CareSubmission).where(CareSubmission.family_id == me.id, CareSubmission.request_key == stored_key)
    )
    if existing:
        if existing.grant_version != grant.visit_version:
            raise HTTPException(409, "本次提交属于之前的授权，请重新发起")
        return {"visit": _visit_out(existing.visit), "merged": True}
    visit = db.scalar(select(CareVisit).where(CareVisit.elder_id == elder_id, CareVisit.outcome == ""))
    merged = visit is not None
    if visit is None:
        staff = _receiver(db, elder.house.building_id)
        if staff is None:
            raise HTTPException(409, "演练值班员暂不可用，请稍后再试")
        ticket = create_ticket(
            db,
            house_id=elder.house_id,
            resident_id=None,
            category="其他",
            urgency="normal",
            title=rules.TICKET_TITLE,
            description="",
            source=rules.DEMO_TICKET_SOURCE,
            actor="家庭守护演练",
            number=f"FC{token_hex(8).upper()}",
        )
        visit = CareVisit(elder_id=elder_id, ticket=ticket, staff_id=staff.id)
        db.add(visit)
        db.flush()
        notify.send(db, biz="family_care", title="演练：有上门核实待接单", staff=staff, link="/alerts")
    db.add(
        CareSubmission(
            visit_id=visit.id,
            family_id=me.id,
            grant_version=grant.visit_version,
            request_key=stored_key,
            explanation=explanation.strip(),
        )
    )
    return {"visit": _visit_out(visit), "merged": merged}


def get_family_visit(db: Session, me: Resident, visit_id: int) -> dict:
    require_demo(me)
    visit = db.get(CareVisit, visit_id)
    if visit is None:
        raise HTTPException(404, NOT_FOUND)
    grant = _visit_grant(db, visit.elder, me)
    if not db.scalar(
        select(CareSubmission.id)
        .where(
            CareSubmission.visit_id == visit_id,
            CareSubmission.family_id == me.id,
            CareSubmission.grant_version == grant.visit_version,
        )
        .limit(1)
    ):
        raise HTTPException(404, NOT_FOUND)
    return _visit_out(visit)


def _require_duty(staff: Staff) -> None:
    if not enabled() or staff.username != rules.DEMO_STAFF or staff.role != "duty":
        raise HTTPException(404, "没有家庭守护演练值班权限")


def duty_queue(db: Session, staff: Staff) -> list[dict]:
    _require_duty(staff)
    query = select(CareVisit).where(CareVisit.staff_id == staff.id)
    query = query.order_by((CareVisit.outcome != ""), CareVisit.id.desc()).limit(rules.PAGE_SIZE)
    return [_visit_out(row) for row in db.scalars(query) if row.ticket.house.building_id == rules.DEMO_BUILDING_ID]


def _duty_visit(db: Session, staff: Staff, visit_id: int) -> CareVisit:
    _require_duty(staff)
    visit = db.get(CareVisit, visit_id, populate_existing=True)
    if not visit or visit.staff_id != staff.id or visit.ticket.house.building_id != rules.DEMO_BUILDING_ID:
        raise HTTPException(404, NOT_FOUND)
    return visit


def _submissions(db: Session, visit: CareVisit):
    return db.scalars(
        select(CareSubmission).where(CareSubmission.visit_id == visit.id).order_by(CareSubmission.id.desc())
    )


def _participants(db: Session, visit: CareVisit):
    seen = set()
    for row in _submissions(db, visit):
        if row.family_id in seen:
            continue
        family = db.get(Resident, row.family_id)
        grant = _grant(db, visit.elder, family) if family else None
        if grant and grant.request_visit and grant.visit_version == row.grant_version:
            seen.add(row.family_id)
            yield family


def duty_detail(db: Session, staff: Staff, visit_id: int) -> dict:
    visit = _duty_visit(db, staff, visit_id)
    _write_access(db, visit.elder_id, staff, "duty_read", visit.ticket.no)
    return {
        **_visit_out(visit),
        "house": visit.ticket.house.label,
        "elder": visit.elder.name,
        "callback": next((p.phone for p in _participants(db, visit)), ""),
        "explanations": list(dict.fromkeys(row.explanation for row in _submissions(db, visit) if row.explanation))[:5],
        "handoff": visit.handoff,
    }


def transition(
    db: Session, staff: Staff, visit_id: int, state: str, outcome: str, handoff: str, reported_at: datetime | None
) -> dict:
    visit = _duty_visit(db, staff, visit_id)
    _lock(db, visit.elder_id)
    visit = _duty_visit(db, staff, visit_id)
    ticket = visit.ticket
    db.refresh(ticket)
    before = ticket.status
    if before == state and (state != "done" or (visit.outcome == outcome and visit.handoff == handoff)):
        return _visit_out(visit)
    if {"pending": "assigned", "assigned": "processing", "processing": "done"}.get(before) != state:
        raise HTTPException(409, "请刷新工单状态后按顺序处置")
    now = utcnow()
    at = reported_at or now
    previous_at = visit.arrived_at or ticket.assigned_at or ticket.created_at
    if not previous_at.replace(microsecond=0) <= at <= now:
        raise HTTPException(400, "补录时间要晚于上一环节，且不能晚于现在")
    ticket.status = state
    if state == "assigned":
        ticket.assigned_at = at
    elif state == "processing":
        visit.arrived_at = at
    else:
        ticket.finished_at = at
        visit.outcome, visit.handoff = outcome, handoff
    ticket.events.append(TicketEvent(at=at, actor=staff.name, action=rules.VISIT_STATES[state]))
    _write_access(db, visit.elder_id, staff, f"duty_{state}", ticket.no)
    for family in _participants(db, visit):
        notify.send(
            db,
            biz="family_care",
            title="演练：上门核实进度已更新",
            body="请打开家庭守护查看。",
            resident=family,
            link=f"{BASE_URL}/visit/{visit.id}",
        )
    return _visit_out(visit)
