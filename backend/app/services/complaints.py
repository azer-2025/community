"""投诉建议创建和物业处理。"""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from ..models.complaints import Complaint, ComplaintEvent
from ..models.houses import House, Resident
from ..models.staff import Staff
from ..rules import complaints as rules
from ..timeutil import cn_date, utcnow
from . import notify


def _check(kind: str, category: str, title: str, content: str) -> tuple[str, str, str]:
    title = title.strip()
    content = content.strip()
    if kind not in rules.KINDS:
        raise HTTPException(400, "请选择投诉或建议")
    if category not in rules.CATEGORIES:
        raise HTTPException(400, "请选择事项类别")
    if not title:
        raise HTTPException(400, "请填写标题")
    if len(title) > rules.TITLE_MAX:
        raise HTTPException(400, f"标题不能超过 {rules.TITLE_MAX} 个字")
    if not content:
        raise HTTPException(400, "请填写具体内容")
    if len(content) > rules.CONTENT_MAX:
        raise HTTPException(400, f"内容不能超过 {rules.CONTENT_MAX} 个字")
    return title, content, kind


def create(
    db: Session,
    me: Resident,
    *,
    kind: str,
    category: str,
    title: str,
    content: str,
    request_key: str,
) -> Complaint:
    title, content, kind = _check(kind, category, title, content)
    request_key = request_key.strip()
    if not request_key or len(request_key) > rules.REQUEST_KEY_MAX:
        raise HTTPException(400, "请求编号格式不正确")
    existing = db.scalar(
        select(Complaint)
        .where(Complaint.resident_id == me.id, Complaint.request_key == request_key)
        .options(selectinload(Complaint.events))
    )
    if existing is not None:
        return existing
    row = Complaint(
        house_id=me.house_id,
        resident_id=me.id,
        kind=kind,
        category=category,
        title=title,
        content=content,
        status="submitted",
        reply="",
        request_key=request_key,
    )
    row.events.append(ComplaintEvent(actor=me.name, status="submitted", note="居民已提交"))
    db.add(row)
    try:
        db.flush()
        row.no = f"TS{cn_date(utcnow()):%Y%m%d}{row.id:06d}"
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(
            select(Complaint)
            .where(Complaint.resident_id == me.id, Complaint.request_key == request_key)
            .options(selectinload(Complaint.events))
        )
        if existing is None:
            raise
        return existing
    return row


def owned(db: Session, me: Resident, complaint_id: int) -> Complaint:
    row = db.scalar(
        select(Complaint)
        .where(Complaint.id == complaint_id, Complaint.resident_id == me.id)
        .options(selectinload(Complaint.events))
    )
    if row is None:
        raise HTTPException(404, "没有这条投诉建议")
    return row


def list_mine(db: Session, me: Resident) -> list[Complaint]:
    return list(
        db.scalars(
            select(Complaint)
            .where(Complaint.resident_id == me.id)
            .options(selectinload(Complaint.events))
            .order_by(Complaint.updated_at.desc(), Complaint.id.desc())
            .limit(100)
        )
    )


def list_staff(db: Session, status: str = "") -> list[Complaint]:
    stmt = (
        select(Complaint)
        .options(
            selectinload(Complaint.events),
            selectinload(Complaint.house).selectinload(House.building),
            selectinload(Complaint.resident),
        )
        .order_by(Complaint.updated_at.desc(), Complaint.id.desc())
        .limit(200)
    )
    if status:
        if status not in rules.STATUSES:
            raise HTTPException(400, "状态不正确")
        stmt = stmt.where(Complaint.status == status)
    return list(db.scalars(stmt))


def case_of(db: Session, complaint_id: int) -> Complaint:
    row = db.scalar(
        select(Complaint)
        .where(Complaint.id == complaint_id)
        .options(
            selectinload(Complaint.events),
            selectinload(Complaint.house).selectinload(House.building),
            selectinload(Complaint.resident),
        )
    )
    if row is None:
        raise HTTPException(404, "没有这条投诉建议")
    return row


def handle(
    db: Session,
    complaint: Complaint,
    staff: Staff,
    *,
    status: str,
    note: str,
) -> Complaint:
    if status not in rules.STATUSES:
        raise HTTPException(400, "状态不正确")
    if status not in rules.TRANSITIONS[complaint.status]:
        raise HTTPException(
            400,
            f"不能从「{rules.STATUSES[complaint.status]}」改为「{rules.STATUSES[status]}」",
        )
    note = note.strip()
    if status in ("replied", "closed") and not note:
        raise HTTPException(400, "回复或完成时请填写说明")
    now = utcnow()
    complaint.status = status
    complaint.updated_at = now
    complaint.reply_by = staff.id
    complaint.reply_staff = staff
    if note:
        complaint.reply = note
    if status == "replied":
        complaint.replied_at = now
    complaint.events.append(ComplaintEvent(actor=staff.name, status=status, note=note[:500], created_at=now))
    resident = db.get(Resident, complaint.resident_id)
    if resident is not None:
        noun = "投诉" if complaint.kind == "complaint" else "建议"
        title = {
            "processing": f"{noun}正在处理",
            "replied": f"{noun}已有回复",
            "closed": f"{noun}已办结",
        }[status]
        notify.send(
            db,
            biz="complaint",
            title=title,
            body=f"{complaint.no} · {rules.STATUSES[status]}" + (f"：{note[:120]}" if note else ""),
            link=f"/s/complaints/{complaint.id}",
            resident=resident,
        )
    return complaint
