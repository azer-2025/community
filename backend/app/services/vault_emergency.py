"""与单条告警绑定的急救卡授权和实名调阅回执。"""

import hmac
from datetime import datetime, timedelta
from hashlib import sha256
from math import ceil
from secrets import token_hex

from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from .. import config
from ..models.alerts import Alert
from ..models.elders import FamilyContact
from ..models.houses import Resident
from ..models.medication import Medication
from ..models.resident_family import FamilyInvitation
from ..models.staff import Staff
from ..models.vault import VaultEmergencyReceipt, VaultEmergencyToken
from ..rules.eldercare import ACTIVE_STATUSES, ALERT_KIND
from ..rules.vault import EMERGENCY_CHANNELS, EMERGENCY_END, EMERGENCY_FIELDS, EMERGENCY_KINDS, EMERGENCY_TTL
from ..timeutil import cn_date, cn_iso, iso, utcnow
from . import family_care, jobs, medication, notify, vault

BIZ = "vault_emergency"
MANUAL, AUTO = "family", "duty"
MEDS = "active_medications"
RECEIPTS_LINK = "/s/vault/receipts"
DENIED = "当前账号无权调阅该急救卡"


def _gone(reason: str = "") -> HTTPException:
    return HTTPException(410, reason or "应急调阅链接不存在或已失效")


def lock_alert(db: Session, alert_id: int) -> Alert | None:
    # 告警处置和调阅读取使用同一行锁。SQLite 测试和 PostgreSQL 都执行更新锁。
    db.execute(update(Alert).where(Alert.id == alert_id).values(id=Alert.id))
    return db.get(Alert, alert_id, populate_existing=True)


def _active(alert: Alert) -> bool:
    return alert.kind in EMERGENCY_KINDS and alert.status in ACTIVE_STATUSES


def _patient(db: Session, alert: Alert) -> Resident:
    elder = alert.elder
    patient = elder.resident
    if (
        not patient
        or not patient.activated
        or not elder.consent_at
        or family_care.residence_conflict(db, elder, patient)
    ):
        raise HTTPException(403, DENIED)
    return patient


def _locked_patient(db: Session, alert: Alert) -> Resident:
    return vault._lock_household(db, _patient(db, alert))


def _family(db: Session, alert: Alert, me: Resident) -> str | None:
    return family_care.emergency_family_binding(db, alert.elder, me)


def _family_alert(db: Session, alert_id: int, me: Resident) -> Alert:
    alert = lock_alert(db, alert_id)
    if alert is None or not _family(db, alert, me):
        raise HTTPException(404, "没有找到可授权的告警")
    return alert


def _card(db: Session, patient: Resident) -> tuple[int, dict]:
    vault_scope = vault._scope(patient)
    capsule = vault._capsule(db, vault_scope, patient.id)
    if not capsule or patient.id not in vault._active_consents(db, vault_scope):
        raise HTTPException(403, "本人尚未同意或保存急救卡")
    return capsule.id, vault.decrypt_capsule(vault._salt(db, vault_scope), capsule)


def _duty_check(db: Session, patient: Resident, staff: Staff, now: datetime) -> None:
    family_care.require_pilot_access(db, patient)
    assigned = family_care.on_duty(db, patient.house.building_id, now)
    authenticated_version = staff.token_version
    db.refresh(staff)
    if (
        not assigned
        or assigned.id != staff.id
        or not staff.active
        or staff.role != "duty"
        or authenticated_version != staff.token_version
    ):
        raise HTTPException(403, DENIED)


def _secret(row: VaultEmergencyToken) -> str:
    # 仅在授权方查状态时重建短期标识。库里保存验证摘要，URL 本身没有读卡权限。
    data = f"vault-emergency/v1/{row.token_nonce}/{row.alert_id}/{row.channel}"
    return hmac.digest(config.SECRET_KEY.encode(), data.encode(), "sha256").hex()


def _digest(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def _grant_out(row: VaultEmergencyToken, now: datetime) -> dict:
    token = _secret(row)
    if not hmac.compare_digest(_digest(token), row.token_hash):
        raise _gone("应急调阅链接已失效")
    return {
        "active": True,
        "alert_id": row.alert_id,
        "token": token,
        "url": f"/s/vault/emergency/{token}",
        "expires_at": iso(row.expires_at),
        "remaining_seconds": ceil((row.expires_at - now).total_seconds()),
    }


def _tokens(db: Session, alert_id: int, channel: str):
    return db.scalars(
        select(VaultEmergencyToken)
        .filter_by(alert_id=alert_id, channel=channel)
        .where(VaultEmergencyToken.token_nonce.is_not(None))
        .order_by(VaultEmergencyToken.id.desc())
    )


def _issuer_allowed(db: Session, alert: Alert, row: VaultEmergencyToken) -> bool:
    issuer = db.get(Resident, row.issued_by_id, populate_existing=True) if row.issued_by_id else None
    return bool(issuer and row.family_binding and _family(db, alert, issuer) == row.family_binding)


def _effective_fields(payload: dict) -> set[str]:
    return {field for field in EMERGENCY_FIELDS if field != MEDS or payload.get("include_active_medications") is True}


def _patient_matches(row: VaultEmergencyToken, patient: Resident) -> bool:
    scope = vault._scope(patient)
    return row.resident_id == patient.id and row.house_id == scope["house_id"] and row.household == scope["household"]


def _issue(
    db: Session,
    alert: Alert,
    patient: Resident,
    actor: Resident | Staff,
    channel: str,
    capsule_id: int,
    fields: set[str],
    now: datetime,
    expires_at: datetime,
) -> VaultEmergencyToken:
    row = VaultEmergencyToken(
        alert_id=alert.id,
        capsule_id=capsule_id,
        resident_id=patient.id,
        **vault._scope(patient),
        issued_by_id=actor.id,
        issued_by_role="resident" if channel == MANUAL else "staff",
        family_binding=_family(db, alert, actor) if isinstance(actor, Resident) else None,
        channel=channel,
        issued_at=now,
        expires_at=expires_at,
        approved_fields=sorted(fields),
        token_nonce=token_hex(32),
    )
    row.token_hash = _digest(_secret(row))
    db.add(row)
    return row


def family_grant(
    db: Session, me: Resident, alert_id: int, *, requested: list[str] | None = None, create: bool = False
) -> dict:
    alert = _family_alert(db, alert_id, me)
    if not _active(alert):
        if create:
            raise _gone(EMERGENCY_END["closed"])
        return {"active": False}
    patient = _locked_patient(db, alert)
    family_care.require_pilot_access(db, patient)
    now = utcnow()
    for row in _tokens(db, alert.id, MANUAL):
        if (
            row.revoked_at is None
            and row.expires_at > now
            and _patient_matches(row, patient)
            and _issuer_allowed(db, alert, row)
        ):
            if row.issued_by_id == me.id:
                return _grant_out(row, now)
            if create:
                raise HTTPException(409, "已有家属开启现场查看权限")
            return {"active": False}
    if not create:
        return {"active": False}
    capsule_id, payload = _card(db, patient)
    fields = _effective_fields(payload)
    if requested is not None:
        fields &= set(requested)
    if not fields:
        raise HTTPException(400, "没有可授权的急救卡字段")
    row = _issue(db, alert, patient, me, MANUAL, capsule_id, fields, now, now + EMERGENCY_TTL)
    return _grant_out(row, now)


def duty_grant(db: Session, staff: Staff, alert_id: int) -> dict:
    alert = lock_alert(db, alert_id)
    if alert is None or not _active(alert):
        raise _gone()
    patient = _locked_patient(db, alert)
    now = utcnow()
    _duty_check(db, patient, staff, now)
    for row in _tokens(db, alert.id, MANUAL):
        if (
            row.revoked_at is None
            and row.expires_at > now
            and _patient_matches(row, patient)
            and _issuer_allowed(db, alert, row)
        ):
            return _grant_out(row, now)
    if alert.status != "escalated" or not alert.escalated_at:
        raise HTTPException(403, "告警尚未升级值班")
    if alert.escalated_at + EMERGENCY_TTL <= now:
        raise _gone(EMERGENCY_END["expired"])
    capsule_id, payload = _card(db, patient)
    if payload.get("allow_auto_break_glass") is not True:
        raise HTTPException(403, "老人本人尚未开启应急预授权")
    row = next(iter(_tokens(db, alert.id, AUTO)), None)
    if row is None:
        row = _issue(
            db,
            alert,
            patient,
            staff,
            AUTO,
            capsule_id,
            _effective_fields(payload),
            now,
            min(now + EMERGENCY_TTL, alert.escalated_at + EMERGENCY_TTL),
        )
    _check_expiry(row, now)
    if row.capsule_id != capsule_id or not _patient_matches(row, patient):
        raise _gone()
    return _grant_out(row, now)


def _check_expiry(row: VaultEmergencyToken, now: datetime) -> None:
    if row.expires_at <= now:
        raise _gone(EMERGENCY_END["expired"])
    if row.revoked_at is not None:
        raise _gone(row.revoked_reason)


def _medications(db: Session, patient: Resident, now: datetime) -> list[dict]:
    day = cn_date(now)
    rows = db.scalars(
        select(Medication)
        .where(
            Medication.resident_id == patient.id,
            Medication.stopped_at.is_(None),
            Medication.start_date <= day,
            (Medication.end_date.is_(None) | (Medication.end_date >= day)),
        )
        .order_by(Medication.id)
    )
    return [
        {
            "name": row.name,
            "spec": row.spec,
            "frequency": ("必要时" if row.as_needed else f"每日 {row.times_per_day} 次" if row.times_per_day else ""),
        }
        for row in rows
    ]


def _record(
    db: Session,
    alert: Alert,
    row: VaultEmergencyToken,
    patient: Resident,
    staff: Staff,
    fields: set[str],
    now: datetime,
) -> None:
    entry = db.scalar(select(VaultEmergencyReceipt).filter_by(token_id=row.id, staff_id=staff.id))
    if entry is not None:
        labels = {EMERGENCY_FIELDS[field] for field in fields}
        if not labels.issubset(entry.approved_fields):
            entry.approved_fields = sorted(set(entry.approved_fields) | labels)
        return
    db.add(
        VaultEmergencyReceipt(
            token_id=row.id,
            alert_id=alert.id,
            resident_id=patient.id,
            staff_id=staff.id,
            viewer_name=staff.name,
            channel=row.channel,
            viewed_at=now,
            approved_fields=[label for field, label in EMERGENCY_FIELDS.items() if field in fields],
        )
    )


def _notify_receipt(db: Session, alert: Alert, entry: VaultEmergencyReceipt) -> None:
    patient = db.get(Resident, entry.resident_id)
    if not patient:
        return
    phones = select(FamilyContact.phone).where(FamilyContact.elder_id == alert.elder_id)
    candidates = db.scalars(select(Resident).where(Resident.activated, Resident.phone.in_(phones)))
    family = [person for person in candidates if _family(db, alert, person)]
    for recipient in [patient, *family]:
        notify.send(
            db,
            biz=BIZ,
            title="急救卡应急调阅回执",
            body=f"值班员 {entry.viewer_name} 于 {cn_iso(entry.viewed_at)} 调阅了告警 #{alert.id} 的急救卡。",
            link=RECEIPTS_LINK if recipient.id == patient.id else f"/s/elder/alert/{alert.id}",
            resident=recipient,
        )


def read_card(db: Session, staff: Staff, token: str) -> dict:
    digest = _digest(token)
    row = db.scalar(
        select(VaultEmergencyToken).filter_by(token_hash=digest).where(VaultEmergencyToken.token_nonce.is_not(None))
    )
    if row is None or not hmac.compare_digest(_secret(row), token):
        raise _gone()
    alert = lock_alert(db, row.alert_id)
    if alert is None or not _active(alert):
        raise _gone(EMERGENCY_END["closed"])
    patient = _locked_patient(db, alert)
    row = db.get(VaultEmergencyToken, row.id, populate_existing=True)
    if row is None:
        raise _gone()
    now = utcnow()
    _check_expiry(row, now)
    _duty_check(db, patient, staff, now)
    if not _patient_matches(row, patient):
        raise HTTPException(403, DENIED)
    if row.channel == MANUAL and not _issuer_allowed(db, alert, row):
        _end(db, row, "withdrawn", now)
        db.commit()  # 失效状态需随拒绝一起持久化，旧链接不能因重绑而恢复。
        raise _gone(EMERGENCY_END["withdrawn"])
    capsule_id, payload = _card(db, patient)
    if capsule_id != row.capsule_id or row.channel not in EMERGENCY_CHANNELS:
        raise _gone()
    if row.channel == AUTO and (alert.status != "escalated" or payload.get("allow_auto_break_glass") is not True):
        raise HTTPException(403, DENIED)
    fields = _effective_fields(payload) & set(row.approved_fields)
    data = {field: payload[field] for field in fields if field != MEDS and field in payload}
    if MEDS in fields and medication.consented(db, patient):
        data[MEDS] = _medications(db, patient, now)
    now = utcnow()
    _check_expiry(row, now)
    _record(db, alert, row, patient, staff, set(data), now)
    return {
        **data,
        "alert_id": alert.id,
        "alert_kind_name": ALERT_KIND[alert.kind],
        "patient_name": patient.name,
        "house_label": patient.house.label,
        "channel_label": EMERGENCY_CHANNELS[row.channel],
        "expires_at": iso(row.expires_at),
        "remaining_milliseconds": (row.expires_at - now) // timedelta(milliseconds=1),
    }


def _end(db: Session, row: VaultEmergencyToken, reason: str, at: datetime) -> None:
    if row.revoked_at is not None:
        return
    if at >= row.expires_at:
        reason, at = "expired", row.expires_at
    ended = db.execute(
        update(VaultEmergencyToken)
        .where(VaultEmergencyToken.id == row.id, VaultEmergencyToken.revoked_at.is_(None))
        .values(revoked_at=at, revoked_reason=EMERGENCY_END[reason])
    )
    if ended.rowcount != 1:
        return
    entries = db.scalars(
        update(VaultEmergencyReceipt)
        .where(VaultEmergencyReceipt.token_id == row.id)
        .values(destroyed_at=at, destroy_reason=EMERGENCY_END[reason])
        .returning(VaultEmergencyReceipt)
    )
    alert = db.get(Alert, row.alert_id)
    if alert:
        for entry in entries:
            _notify_receipt(db, alert, entry)


def close_alert(db: Session, alert_id: int, at: datetime) -> None:
    for row in db.scalars(select(VaultEmergencyToken).filter_by(alert_id=alert_id, revoked_at=None)):
        _end(db, row, "closed", at)


def revoke_family(db: Session, me: Resident, alert_id: int) -> None:
    alert = _family_alert(db, alert_id, me)
    for row in _tokens(db, alert.id, MANUAL):
        if row.issued_by_id == me.id:
            _end(db, row, "withdrawn", utcnow())


def revoke_invitation(db: Session, invitation: FamilyInvitation, now: datetime) -> None:
    rows = db.scalars(
        select(VaultEmergencyToken).where(
            VaultEmergencyToken.resident_id == invitation.inviter_id,
            VaultEmergencyToken.issued_by_id == invitation.member_id,
            VaultEmergencyToken.family_binding.endswith(f":{invitation.id}"),
            VaultEmergencyToken.revoked_at.is_(None),
        )
    )
    for row in rows:
        _end(db, row, "withdrawn", now)


def remove_capsule_tokens(db: Session, capsule_id: int) -> None:
    rows = db.scalars(select(VaultEmergencyToken).filter_by(capsule_id=capsule_id)).all()
    for row in rows:
        _end(db, row, "consent", utcnow())
        db.execute(update(VaultEmergencyReceipt).filter_by(token_id=row.id).values(token_id=None))
    db.execute(delete(VaultEmergencyToken).filter_by(capsule_id=capsule_id))


def disable_auto_grants(db: Session, capsule_id: int, at: datetime) -> None:
    for row in db.scalars(select(VaultEmergencyToken).filter_by(capsule_id=capsule_id, channel=AUTO, revoked_at=None)):
        _end(db, row, "withdrawn", at)


@jobs.every("vault.emergency_expire", minutes=1)
def expire(db: Session, now: datetime) -> int:
    """补记过期回执；调阅接口按绝对时间拒绝过期令牌。"""
    ids = list(
        db.scalars(
            select(VaultEmergencyToken.alert_id)
            .where(
                VaultEmergencyToken.revoked_at.is_(None),
                VaultEmergencyToken.expires_at <= now,
            )
            .distinct()
            .order_by(VaultEmergencyToken.alert_id)
        )
    )
    count = 0
    for alert_id in ids:
        if lock_alert(db, alert_id) is None:
            continue
        for row in db.scalars(
            select(VaultEmergencyToken).where(
                VaultEmergencyToken.alert_id == alert_id,
                VaultEmergencyToken.revoked_at.is_(None),
                VaultEmergencyToken.expires_at <= now,
            )
        ):
            _end(db, row, "expired", now)
            count += 1
    return count


def receipts(db: Session, resident_id: int) -> list[dict]:
    query = (
        select(VaultEmergencyReceipt, Alert, VaultEmergencyToken)
        .join(Alert, Alert.id == VaultEmergencyReceipt.alert_id)
        .outerjoin(VaultEmergencyToken, VaultEmergencyToken.id == VaultEmergencyReceipt.token_id)
        .where(VaultEmergencyReceipt.resident_id == resident_id)
        .order_by(VaultEmergencyReceipt.id.desc())
        .limit(50)
    )
    now = utcnow()
    items = []
    for row, alert, token in db.execute(query):
        ended, reason = row.destroyed_at, row.destroy_reason
        if ended is None and token and token.expires_at <= now:
            ended, reason = token.expires_at, EMERGENCY_END["expired"]
        items.append(
            {
                "id": row.id,
                "alert_id": alert.id,
                "alert_kind_name": ALERT_KIND[alert.kind],
                "viewer_name": row.viewer_name,
                "channel_label": EMERGENCY_CHANNELS[row.channel],
                "viewed_at": iso(row.viewed_at),
                "approved_fields": row.approved_fields,
                "destroyed_at": iso(ended),
                "destroy_reason": reason,
            }
        )
    return items
