"""家庭守护试点和隔离的演练服务。"""

from datetime import datetime, timedelta
from json import dumps
from secrets import token_hex

from fastapi import HTTPException, Request
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from .. import config, errors
from ..models.chronic import ChronicReading
from ..models.elders import Elder
from ..models.family_care import CareAccess, CareGrant, CarePilot, CareSubmission, CareVisit
from ..models.houses import Building, Resident
from ..models.medication import TAKEN
from ..models.resident_family import FamilyInvitation
from ..models.security_home import SecurityEvent
from ..models.staff import Staff
from ..models.tickets import TicketEvent
from ..rules import family_care as rules
from ..rules.security_home import EVENT_TYPES, TICKET_LEVEL
from ..timeutil import cn_date, cn_day_start, cn_today, iso, utcnow
from . import eldercare, family_care_brief, household, medication, notify
from .staff import log_operation
from .tickets import create_ticket

BASE_URL = "/s/elder/care"
NOT_FOUND = "没有找到该守护记录，或授权已失效"
DEMO_BUILDINGS = (rules.DEMO_BUILDING_ID, rules.DEMO_FAMILY_BUILDING_ID)


def pilot_status(pilot: CarePilot | None) -> dict:
    return {
        "pilot_enabled": pilot.enabled if pilot else rules.PILOT_DEFAULT_ENABLED,
        "service_hours": pilot.service_hours if pilot else rules.PILOT_SERVICE_HOURS,
        "duty_phone": pilot.duty_phone if pilot else rules.PILOT_DUTY_PHONE,
    }


def _lock_building(db: Session, building_id: int) -> None:
    # 和开关管理使用同一事务锁，避免关停与新增授权、发单交叉提交。
    db.execute(update(Building).where(Building.id == building_id).values(id=Building.id))


def _require_pilot(pilot: CarePilot | None) -> dict:
    status = pilot_status(pilot)
    if not status["pilot_enabled"]:
        message = rules.PILOT_CLOSED_MESSAGE
        if status["duty_phone"]:
            message += f"，可联系值班室 {status['duty_phone']}"
        raise errors.Fail(403, message, code=rules.PILOT_NOT_OPEN, details=status)
    return status


def configure_pilot(
    db: Session,
    request: Request,
    staff: Staff,
    building_id: int | None,
    enabled: bool,
    service_hours: str | None,
    duty_phone: str | None,
    duty_staff_id: int | None,
) -> list[dict]:
    query = select(Building.id).where(Building.id.not_in(DEMO_BUILDINGS)).order_by(Building.id)
    if building_id is not None:
        query = query.where(Building.id == building_id)
    ids = list(db.scalars(query))
    if not ids:
        raise HTTPException(404, "没有找到可设置试点的楼栋")
    if duty_staff_id is not None:
        duty = db.get(Staff, duty_staff_id)
        if not duty or not duty.active or duty.role != "duty" or duty.username == rules.DEMO_STAFF:
            raise HTTPException(400, "请指定有效的正式值班账号")
    items = []
    for ident in ids:
        _lock_building(db, ident)
        row = db.get(CarePilot, ident, populate_existing=True)
        before = {**pilot_status(row), "duty_staff_id": row.duty_staff_id if row else None}
        after = {
            "pilot_enabled": enabled,
            "service_hours": service_hours if service_hours is not None else before["service_hours"],
            "duty_phone": duty_phone if duty_phone is not None else before["duty_phone"],
            "duty_staff_id": duty_staff_id if duty_staff_id is not None else before["duty_staff_id"],
        }
        items.append({"building_id": ident, **after})
        if before == after:
            continue
        if not after["duty_staff_id"] or not after["duty_phone"] or after["service_hours"] == rules.PILOT_SERVICE_HOURS:
            raise HTTPException(400, "请填写服务时段、值班电话并指定值班账号")
        if enabled:
            receiver = db.get(Staff, after["duty_staff_id"])
            if not receiver or not receiver.active or receiver.role != "duty" or receiver.username == rules.DEMO_STAFF:
                raise HTTPException(409, "原值班账号已失效，请重新指定")
        if row is None:
            row = CarePilot(building_id=ident)
            db.add(row)
        row.enabled = enabled
        row.service_hours = after["service_hours"]
        row.duty_phone = after["duty_phone"]
        row.duty_staff_id = after["duty_staff_id"]
        log_operation(
            db,
            request,
            staff,
            rules.PILOT_OPERATION,
            f"楼栋 {ident}",
            dumps({"before": before, "after": after}, ensure_ascii=False),
        )
    return items


def require_new_authorization(db: Session, resident: Resident) -> None:
    """正式环境、已纳入试点管理的楼栋拦截新增家庭守护授权。"""
    if resident.house.building_id in DEMO_BUILDINGS:
        require_demo(resident)
        return
    building_id = resident.house.building_id
    _lock_building(db, building_id)
    pilot = db.get(CarePilot, building_id, populate_existing=True)
    if pilot is not None or not config.DEV_MODE:
        _require_pilot(pilot)


def sharing_open(db: Session, resident: Resident) -> bool:
    building_id = resident.house.building_id
    if building_id in DEMO_BUILDINGS:
        return eligible_resident(resident)
    pilot = db.get(CarePilot, building_id)
    return pilot.enabled if pilot else config.DEV_MODE


def _require_home(db: Session, resident: Resident, *, writing: bool = False) -> dict:
    building_id = resident.house.building_id
    if building_id in DEMO_BUILDINGS:
        require_demo(resident)
        return {**pilot_status(None), "pilot_enabled": True}
    if writing:
        _lock_building(db, building_id)
    return _require_pilot(db.get(CarePilot, building_id, populate_existing=writing))


def enabled() -> bool:
    return config.DEV_MODE and config.FAMILY_CARE_DEMO


def eligible_resident(resident: Resident) -> bool:
    return (
        enabled()
        and resident.activated
        and resident.id in rules.DEMO_RESIDENT_IDS
        and resident.house.building_id in DEMO_BUILDINGS
    )


def require_demo(resident: Resident) -> None:
    if not eligible_resident(resident):
        raise HTTPException(404, "家庭守护演练暂不可用")


def _subject(elder: Elder | None) -> bool:
    if not elder or not elder.resident or not elder.resident.activated or elder.house_id != elder.resident.house_id:
        return False
    if elder.house.building_id in DEMO_BUILDINGS:
        return elder.id in rules.DEMO_ELDER_IDS and eligible_resident(elder.resident)
    return (
        elder.consent_at is not None
        and elder.id not in rules.DEMO_ELDER_IDS
        and elder.resident_id not in rules.DEMO_RESIDENT_IDS
    )


def residence_conflict(db: Session, elder: Elder, resident: Resident) -> bool:
    if elder.house_id != resident.house_id:
        return True
    if resident.house.building_id in DEMO_BUILDINGS:
        return False
    return (
        db.scalar(
            select(Elder.id)
            .join(Resident, Elder.resident_id == Resident.id)
            .where(
                Elder.id != elder.id,
                Elder.house_id != resident.house_id,
                Resident.phone == resident.phone,
                Resident.activated,
            )
            .limit(1)
        )
        is not None
    )


def own_elder(db: Session, me: Resident, *, writing: bool = False) -> Elder:
    if me.house.building_id in DEMO_BUILDINGS:
        require_demo(me)
    elder = eldercare.elder_of(db, me)
    if elder is not None and writing:
        elder = eldercare.lock_elder(db, elder.id)
    if elder and residence_conflict(db, elder, me):
        raise HTTPException(409, rules.RESIDENCE_CONFLICT)
    if not _subject(elder) or elder.resident_id != me.id:
        raise HTTPException(404, NOT_FOUND)
    return elder


def _binding(db: Session, elder: Elder, family: Resident) -> tuple[int, str, int, str, int, str | None] | None:
    if not _subject(elder) or not family.activated or not family.phone or family.id == elder.resident_id:
        return None
    elder_group, family_group = household.group_of(elder.resident), household.group_of(family)
    if family.house_id == elder.house_id and family_group != elder_group:
        return None
    contact_id, invitation_id = 0, None
    if elder.house.building_id in DEMO_BUILDINGS:
        if not eligible_resident(family):
            return None
        contact = next((contact for contact in elder.contacts if contact.phone == family.phone), None)
        if not contact:
            return None
        contact_id = contact.id
    elif family.house.building_id in DEMO_BUILDINGS or residence_conflict(db, elder, elder.resident):
        return None
    elif family.house_id != elder.house_id:
        invitation_id = db.scalar(
            select(FamilyInvitation.id).where(
                FamilyInvitation.inviter_id == elder.resident_id,
                FamilyInvitation.inviter_phone == elder.resident.phone,
                FamilyInvitation.inviter_house == elder.house_id,
                FamilyInvitation.inviter_group == elder_group,
                FamilyInvitation.member_id == family.id,
                FamilyInvitation.member_house == family.house_id,
                FamilyInvitation.member_group == family_group,
                FamilyInvitation.invitee_phone == family.phone,
                FamilyInvitation.revoked_at.is_(None),
            )
        )
        if invitation_id is None:
            return None
    return elder.house_id, elder_group, family.house_id, family_group, contact_id, invitation_id


def _grant(db: Session, elder: Elder, family: Resident) -> CareGrant | None:
    grant = db.get(CareGrant, (elder.id, family.id))
    if grant is None or (
        grant.elder_house,
        grant.elder_group,
        grant.family_house,
        grant.family_group,
        grant.contact_id,
        grant.invitation_id,
    ) != _binding(db, elder, family):
        return None
    return grant


def _write_access(db: Session, elder_id: int, actor: Resident | Staff, kind: str, reference: str = "") -> None:
    db.add(CareAccess(elder_id=elder_id, actor_id=actor.id, actor_name=actor.name, kind=kind, reference=reference))


def _checkin_out(elder: Elder, now: datetime) -> dict:
    today = cn_today(now)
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
    _require_home(db, me)
    elder = own_elder(db, me, writing=True)
    _require_home(db, me, writing=True)
    now = utcnow()
    source = "在家庭守护演练中" if elder.house.building_id in DEMO_BUILDINGS else "在家庭守护中"
    eldercare.record_checkin(db, elder, source, now)
    return _checkin_out(elder, now)


def _grant_flags(grant: CareGrant | None) -> dict[str, bool]:
    flags = {name: bool(grant and getattr(grant, field)) for name, field in rules.GRANT_FIELDS.items()}
    flags["medication_name"] = flags["medication_name"] and flags["medication_rate"]
    return {**flags, "view_checkin": flags["checkin"], "request_visit": flags["visit_apply"]}


def set_grant(db: Session, me: Resident, family_id: int, scopes: dict[str, bool]) -> dict:
    if any(scopes.values()):
        _require_home(db, me)
    elder = own_elder(db, me, writing=True)
    if any(scopes.values()):
        _require_home(db, me, writing=True)
    family = db.get(Resident, family_id)
    binding = _binding(db, elder, family) if family else None
    if binding is None:
        raise HTTPException(404, "请先核验并登记该家属的住户身份")
    grant = db.get(CareGrant, (elder.id, family_id))
    if not _grant(db, elder, family):
        if grant is None:
            grant = CareGrant(elder_id=elder.id, family_id=family_id, visit_version=0)
            db.add(grant)
        (
            grant.elder_house,
            grant.elder_group,
            grant.family_house,
            grant.family_group,
            grant.contact_id,
            grant.invitation_id,
        ) = binding
        for field in rules.GRANT_FIELDS.values():
            setattr(grant, field, rules.GRANT_DEFAULT)
        # 旧台账或联系人重新核验后，不恢复旧工单的家属访问范围。
        grant.visit_version += 1
    if not scopes.get("medication_rate", grant.medication_rate):
        if scopes.get("medication_name"):
            raise HTTPException(400, "请先允许查看服药完成进度")
        if scopes.get("medication_rate") is False:
            scopes = {**scopes, "medication_name": False}

    for name, on in scopes.items():
        field = rules.GRANT_FIELDS[name]
        if getattr(grant, field) == on:
            continue
        setattr(grant, field, on)
        if name == "visit_apply":
            grant.visit_version += 1
            name = "visit"
        grant.updated_at = utcnow()
        _write_access(db, elder.id, me, f"{name}_{'on' if on else 'off'}", f"家属 {family.id}")
    db.flush()
    return {"id": family.id, "name": family.name, **_grant_flags(grant)}


def _own_data(db: Session, elder: Elder, me: Resident, now: datetime) -> dict:
    if elder.house.building_id in DEMO_BUILDINGS:
        query = select(Resident).where(
            Resident.id.in_(rules.DEMO_RESIDENT_IDS), Resident.phone.in_({c.phone for c in elder.contacts})
        )
    else:
        invited = select(FamilyInvitation.member_id).where(
            FamilyInvitation.inviter_id == me.id, FamilyInvitation.revoked_at.is_(None)
        )
        query = select(Resident).where(or_(Resident.house_id == elder.house_id, Resident.id.in_(invited)))
    rows = db.scalars(query.where(Resident.activated).order_by(Resident.id))
    return {
        "name": me.name,
        "checkin": _checkin_out(elder, now),
        "contacts": [
            {"id": r.id, "name": r.name, **_grant_flags(_grant(db, elder, r))} for r in rows if _binding(db, elder, r)
        ],
    }


def _medication_summary(db: Session, elder: Elder, names: bool, now: datetime) -> dict | None:
    if not medication.consented(db, elder.resident):
        return None
    slots = medication.today(db, elder.resident, now)["slots"]
    return {
        "total": len(slots),
        "completed": sum(slot["state"] == TAKEN for slot in slots),
        "items": [
            {"slot": slot["at"], "name": item["name"], "done": item["status"] == TAKEN}
            for slot in slots
            for item in slot["items"]
        ]
        if names
        else [],
        "updated_at": iso(now),
    }


def _chronic_summary(db: Session, elder: Elder, now: datetime) -> dict:
    days = rules.CHRONIC_SUMMARY_DAYS
    start = cn_day_start(cn_today(now) - timedelta(days=days - 1))
    rows = db.execute(
        select(ChronicReading.kind, ChronicReading.level, func.count(), func.max(ChronicReading.measured_at))
        .where(
            ChronicReading.resident_id == elder.resident_id,
            ChronicReading.kind.in_(("bp", "glucose")),
            ChronicReading.measured_at >= start,
            ChronicReading.measured_at <= now,
        )
        .group_by(ChronicReading.kind, ChronicReading.level)
    ).all()
    ranks = tuple(rules.CHRONIC_SUMMARY_LABELS)
    levels = {"bp": "empty", "glucose": "empty"}
    for kind, recorded, _, _ in rows:
        levels[kind] = max((levels[kind], rules.CHRONIC_SUMMARY_LEVELS[recorded]), key=ranks.index)
    level = max(levels.values(), key=ranks.index)
    labels = rules.CHRONIC_SUMMARY_LABELS
    return {
        "level": level,
        "label": f"近 {days} 日{labels[level]}",
        "days": days,
        "count": sum(count for _, _, count, _ in rows),
        "bp_summary": labels[levels["bp"]] if levels["bp"] != "empty" else None,
        "glucose_summary": labels[levels["glucose"]] if levels["glucose"] != "empty" else None,
        "updated_at": iso(max((at for _, _, _, at in rows), default=None)),
    }


def _security_summary(db: Session, elder: Elder, group: str, now: datetime) -> dict:
    event = db.execute(
        select(SecurityEvent.kind, SecurityEvent.level, SecurityEvent.at)
        .where(
            SecurityEvent.house_id == elder.house_id,
            SecurityEvent.household == group,
            SecurityEvent.at >= cn_day_start(cn_today(now)),
            SecurityEvent.at <= now,
            SecurityEvent.status == "new",
            SecurityEvent.level.in_(("warn", TICKET_LEVEL)),
        )
        .order_by((SecurityEvent.level == TICKET_LEVEL).desc(), SecurityEvent.at.desc(), SecurityEvent.id.desc())
        .limit(1)
    ).first()
    level = "normal"
    detail = None
    if event:
        level = "alert" if event.level == TICKET_LEVEL else "warning"
        detail = EVENT_TYPES[event.kind][0] if event.kind in EVENT_TYPES else None
    return {
        "level": level,
        "label": rules.SECURITY_SUMMARY_LABELS[level],
        "detail": detail,
        "updated_at": iso(event.at) if event else None,
    }


def home(db: Session, me: Resident, focus: int | None) -> dict:
    status = _require_home(db, me)
    now = utcnow()
    mine = eldercare.elder_of(db, me)
    if mine and residence_conflict(db, mine, me):
        raise HTTPException(409, rules.RESIDENCE_CONFLICT)
    guardians = select(CareGrant.elder_id).where(CareGrant.family_id == me.id)
    elders = db.scalars(select(Elder).where(Elder.id.in_(guardians)).order_by(Elder.id))
    guarded = []
    checkin_data = None
    medication_data = chronic_data = security_data = None
    brief = None
    visits = []
    for elder in elders:
        if elder.resident_id == me.id:
            continue
        grant = _grant(db, elder, me)
        flags = _grant_flags(grant)
        if not grant or not any(flags.values()):
            continue
        if elder.house.building_id not in DEMO_BUILDINGS:
            pilot = db.get(CarePilot, elder.house.building_id)
            if not pilot or not pilot.enabled:
                if focus == elder.id:
                    _require_pilot(pilot)
                continue
        guarded.append({"id": elder.id, "name": elder.name, **flags})
        if focus != elder.id:
            continue
        if grant.view_checkin:
            checkin_data = _checkin_out(elder, now)
            _write_access(db, elder.id, me, "family_checkin", f"家属 {me.id}")
        if grant.request_visit:
            visits = recent_visits(db, elder.id, me.id, grant.visit_version)
        if flags["medication_rate"]:
            medication_data = _medication_summary(db, elder, flags["medication_name"], now)
            if medication_data is not None:
                _write_access(db, elder.id, me, "family_medication")
        if flags["chronic"]:
            chronic_data = _chronic_summary(db, elder, now)
            _write_access(db, elder.id, me, "family_chronic")
        if flags["security"]:
            security_data = _security_summary(db, elder, grant.elder_group, now)
            _write_access(db, elder.id, me, "family_security")

        checkin_state = checkin_data["state"] if checkin_data else None
        if checkin_state in ("pending", "empty") and eldercare.away_on(elder, cn_today(now)):
            checkin_state = "away"
        choices = family_care_brief.facts(
            checkin_state,
            (medication_data["completed"], medication_data["total"]) if medication_data else None,
            chronic_data["level"] if chronic_data else None,
            security_data["level"] if security_data else None,
        )
        scope = (
            elder.id,
            me.id,
            grant.invitation_id,
            grant.visit_version,
            grant.updated_at,
            tuple(flags.values()),
            cn_today(now),
            elder.last_checkin_at if checkin_state else None,
        )
        brief = family_care_brief.build(scope, choices, now)
    return {
        **status,
        "me": _own_data(db, mine, me, now) if _subject(mine) else None,
        "guarded": guarded,
        "checkin": checkin_data,
        "summary_brief": brief,
        "medication": medication_data,
        "chronic_summary": chronic_data,
        "security_summary": security_data,
        "visits": visits,
    }


def access_records(db: Session, me: Resident, before: int | None) -> dict:
    _require_home(db, me)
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
    query = select(Staff).where(Staff.active, Staff.role == "duty")
    if building_id == rules.DEMO_BUILDING_ID:
        return db.scalar(query.where(Staff.username == rules.DEMO_STAFF))
    pilot = db.get(CarePilot, building_id)
    return db.scalar(query.where(Staff.id == pilot.duty_staff_id)) if pilot else None


def _visit_grant(db: Session, elder: Elder | None, me: Resident) -> CareGrant:
    if me.house.building_id in DEMO_BUILDINGS:
        require_demo(me)
    grant = _grant(db, elder, me) if _subject(elder) else None
    if not grant or not grant.request_visit:
        raise HTTPException(404, NOT_FOUND)
    return grant


def submit_visit(db: Session, me: Resident, elder_id: int, key: str, explanation: str) -> dict:
    _require_home(db, me)
    elder = eldercare.lock_elder(db, elder_id)
    grant = _visit_grant(db, elder, me)
    stored_key = f"{elder_id}:{key}"
    existing = db.scalar(
        select(CareSubmission).where(CareSubmission.family_id == me.id, CareSubmission.request_key == stored_key)
    )
    if existing:
        if existing.grant_version != grant.visit_version:
            raise HTTPException(409, "本次提交属于之前的授权，请重新发起")
        return {"visit": _visit_out(existing.visit), "merged": True}
    _require_home(db, elder.resident, writing=True)
    visit = db.scalar(select(CareVisit).where(CareVisit.elder_id == elder_id, CareVisit.outcome == ""))
    merged = visit is not None
    now = utcnow()
    if visit is None:
        staff = _receiver(db, elder.house.building_id)
        if staff is None:
            raise HTTPException(409, "值班员暂不可用，请联系值班室")
        demo = elder.house.building_id in DEMO_BUILDINGS
        ticket = create_ticket(
            db,
            house_id=elder.house_id,
            resident_id=None,
            category="其他",
            urgency="normal",
            title=rules.TICKET_TITLE if demo else rules.PILOT_VISIT_TITLE,
            description="",
            source=rules.DEMO_TICKET_SOURCE,
            actor="家庭守护演练" if demo else "家庭守护",
            at=now,
            number=f"FC{token_hex(8).upper()}",
        )
        visit = CareVisit(elder_id=elder_id, ticket=ticket, staff_id=staff.id)
        db.add(visit)
    else:
        visit.ticket.events.append(TicketEvent(at=now, actor="家庭守护", action=rules.VISIT_SUPPLEMENT_EVENT))
    db.add(
        CareSubmission(
            visit=visit,
            family_id=me.id,
            grant_version=grant.visit_version,
            request_key=stored_key,
            explanation=explanation.strip(),
            submitted_at=now,
        )
    )
    if not merged:
        # 工单、请求键和站内信同一事务提交。合单与重试无需再次派发。
        db.flush()
        notify.send(db, biz="family_care", title="有上门核实待接单", staff=staff, link="/alerts")
    return {"visit": _visit_out(visit), "merged": merged}


def get_family_visit(db: Session, me: Resident, visit_id: int) -> dict:
    if me.house.building_id in DEMO_BUILDINGS:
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
    if staff.role != "duty" or staff.username == rules.DEMO_STAFF and not enabled():
        raise HTTPException(404, "没有家庭守护值班权限")


def _duty_building(staff: Staff, building_id: int) -> bool:
    return (building_id in DEMO_BUILDINGS) == (staff.username == rules.DEMO_STAFF)


def duty_queue(db: Session, staff: Staff) -> list[dict]:
    _require_duty(staff)
    if staff.username != rules.DEMO_STAFF and not (
        db.scalar(select(CarePilot.building_id).where(CarePilot.duty_staff_id == staff.id).limit(1))
        or db.scalar(select(CareVisit.id).where(CareVisit.staff_id == staff.id).limit(1))
    ):
        raise HTTPException(404, "没有家庭守护值班权限")
    query = select(CareVisit).where(CareVisit.staff_id == staff.id)
    query = query.order_by((CareVisit.outcome != ""), CareVisit.id.desc()).limit(rules.PAGE_SIZE)
    return [_visit_out(row) for row in db.scalars(query) if _duty_building(staff, row.ticket.house.building_id)]


def _duty_visit(db: Session, staff: Staff, visit_id: int) -> CareVisit:
    _require_duty(staff)
    visit = db.get(CareVisit, visit_id, populate_existing=True)
    if not visit or visit.staff_id != staff.id or not _duty_building(staff, visit.ticket.house.building_id):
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


def _visit_note_page(db: Session, visit_id: int, before: int | None) -> dict:
    query = select(CareSubmission).where(CareSubmission.visit_id == visit_id, CareSubmission.explanation != "")
    if before is not None:
        query = query.where(CareSubmission.id < before)
    rows = db.scalars(query.order_by(CareSubmission.id.desc()).limit(rules.PAGE_SIZE + 1)).all()
    page = rows[: rules.PAGE_SIZE]
    return {
        "items": [{"id": row.id, "at": iso(row.submitted_at), "text": row.explanation} for row in reversed(page)],
        "next": page[-1].id if len(rows) > rules.PAGE_SIZE else None,
    }


def duty_detail(db: Session, staff: Staff, visit_id: int, before_note: int | None = None) -> dict:
    visit = _duty_visit(db, staff, visit_id)
    _write_access(db, visit.elder_id, staff, "duty_read", visit.ticket.no)
    return {
        **_visit_out(visit),
        "house": visit.ticket.house.label,
        "elder": visit.elder.name,
        "callback": next((p.phone for p in _participants(db, visit)), ""),
        "explanations": list(dict.fromkeys(row.explanation for row in _submissions(db, visit) if row.explanation))[
            : rules.VISIT_NOTE_PREVIEW_LIMIT
        ],
        "explanation_timeline": _visit_note_page(db, visit.id, before_note),
        "handoff": visit.handoff,
    }


def transition(
    db: Session, staff: Staff, visit_id: int, state: str, outcome: str, handoff: str, reported_at: datetime | None
) -> dict:
    visit = _duty_visit(db, staff, visit_id)
    eldercare.lock_elder(db, visit.elder_id)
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
            title="上门核实进度已更新",
            body="请打开家庭守护查看。",
            resident=family,
            link=f"{BASE_URL}/visit/{visit.id}",
        )
    return _visit_out(visit)
