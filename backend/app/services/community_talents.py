"""邻居达人（D-249）：入驻申请、档期、预约。

并发：抢档期用 `update ... where state='free'`；预约后档期是 held，30 分钟没确认自动放回 free。
"""

import logging
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..models.community import (
    CommunityTalent,
    CommunityTalentMessage,
    CommunityTalentOrder,
    CommunityTalentSlot,
)
from ..models.houses import Resident
from ..models.opc import OpcStudio
from ..rules import community as rules
from ..timeutil import iso, utcnow
from . import community_money, community_reports, jobs, notify

log = logging.getLogger(__name__)


def apply(
    db: Session,
    me: Resident,
    *,
    skills: list[str],
    intro: str,
    price_fen: int,
    price_unit: str,
    service_area: str,
    accepts_home: bool,
) -> CommunityTalent:
    community_reports.check_text(intro)
    bad = [s for s in skills if s not in rules.TALENT_SKILLS]
    if bad:
        raise HTTPException(400, "技能不对")
    talent = db.scalar(select(CommunityTalent).where(CommunityTalent.resident_id == me.id))
    if talent is None:
        talent = CommunityTalent(resident_id=me.id)
        db.add(talent)
    talent.skills = skills
    talent.intro = intro.strip()
    talent.price_fen = max(0, price_fen)
    talent.price_unit = price_unit[:8]
    talent.service_area = service_area[:40]
    talent.accepts_home = accepts_home
    studio = db.scalar(
        select(OpcStudio)
        .where(OpcStudio.resident_id == talent.resident_id, OpcStudio.source_talent.is_not(None))
        .with_for_update()
    )
    if studio:
        studio.status = "pending"
    talent.status = "pending"  # 一期人工审核，先待审核
    db.commit()
    return talent


def review(db: Session, talent_id: int, *, ok: bool, reviewer: int | None = None) -> CommunityTalent:
    talent = db.get(CommunityTalent, talent_id, with_for_update=True)
    if talent is None:
        raise HTTPException(404, "达人不存在")
    if talent.status != "pending":
        raise HTTPException(409, "申请已处理，请刷新列表")
    talent.status = "active" if ok else "off"
    studio = db.scalar(select(OpcStudio).where(OpcStudio.resident_id == talent.resident_id).with_for_update())
    if not studio and ok:
        studio = OpcStudio(
            resident_id=talent.resident_id,
            source_talent=talent.id,
            field="other",
            name=db.get(Resident, talent.resident_id).name[:16],
        )
        db.add(studio)
    if studio and studio.source_talent == talent.id:
        studio.status = "approved" if ok else "rejected"
        studio.reviewed_by = reviewer
        studio.reviewed_at = studio.updated_at = utcnow()
        if ok:
            studio.approved_at = studio.approved_at or utcnow()
            studio.intro = talent.intro
            studio.services = [
                {
                    "name": rules.TALENT_SKILLS.get(skill, rules.LEGACY_TALENT_SKILLS.get(skill, skill)),
                    "price": f"{talent.price_fen / 100:g}元/{talent.price_unit}",
                }
                for skill in talent.skills
            ]
    db.commit()
    return talent


def list_status(db: Session, status: str) -> list[CommunityTalent]:
    return list(
        db.scalars(select(CommunityTalent).where(CommunityTalent.status == status).order_by(CommunityTalent.id))
    )


def my_orders(db: Session, me: Resident) -> dict:
    """我约别人的 + 别人约我的（带达人、时段、状态）。"""
    mine = db.scalar(select(CommunityTalent).where(CommunityTalent.resident_id == me.id))
    as_buyer = list(
        db.scalars(
            select(CommunityTalentOrder)
            .where(CommunityTalentOrder.resident_id == me.id)
            .order_by(CommunityTalentOrder.id.desc())
        )
    )
    as_talent: list[CommunityTalentOrder] = []
    if mine is not None and mine.status in ("active", "paused"):
        as_talent = list(
            db.scalars(
                select(CommunityTalentOrder)
                .where(CommunityTalentOrder.talent_id == mine.id)
                .order_by(CommunityTalentOrder.id.desc())
            )
        )

    def row(o: CommunityTalentOrder) -> dict:
        slot = db.get(CommunityTalentSlot, o.slot_id)
        t = db.get(CommunityTalent, o.talent_id)
        buyer = db.get(Resident, o.resident_id)
        house = getattr(buyer, "house", None) if buyer is not None else None
        return {
            "id": o.id,
            "talent_id": o.talent_id,
            "status": o.status,
            "slot_start": iso(slot.start_at) if slot else None,
            "slot_end": iso(slot.end_at) if slot else None,
            "note": o.note or "",
            "created_at": iso(o.created_at) if getattr(o, "created_at", None) else None,
            "buyer_name": buyer.name if buyer is not None else "邻居",
            "buyer_house": house.label if house is not None else "",
            "price_fen": o.price_fen,
            "unit": t.price_unit if t is not None else "次",
            "service": o.service or ((t.intro if t is not None else "") or ""),
            "pay_status": o.pay_status,
            "pay_status_name": rules.ORDER_PAY_STATUS.get(o.pay_status, o.pay_status),
            "need_pay": o.pay_status == "unpaid",
        }

    return {"as_buyer": [row(o) for o in as_buyer], "as_talent": [row(o) for o in as_talent]}


def list_active(
    db: Session,
    *,
    skill: str = "",
    q: str = "",
    sort: str = "",
    cursor: int | None = None,
    limit: int = 10,
) -> list[CommunityTalent]:
    """列表（D-321）：技能/关键词筛选，排序 latest/cheap/expensive/rating，游标为 id。"""
    stmt = select(CommunityTalent).where(CommunityTalent.status == "active")
    if skill:
        if skill not in rules.TALENT_SKILLS:
            raise HTTPException(400, "技能不对")
        stmt = stmt.where(CommunityTalent.skills.contains(skill))
    if q:
        like = f"%{q.strip()[:40]}%"
        stmt = stmt.where(CommunityTalent.intro.like(like))
    # 仍传末条 ID，在服务端恢复排序键，同值按 ID 降序续取。
    key = CommunityTalent.price_fen if sort in ("cheap", "expensive") else None
    if sort == "rating":
        key = CommunityTalent.rating_sum
    if key is None:
        if cursor:
            stmt = stmt.where(CommunityTalent.id < cursor)
        stmt = stmt.order_by(CommunityTalent.id.desc())
    else:
        if cursor:
            value = db.scalar(select(key).where(CommunityTalent.id == cursor))
            if value is None:
                raise HTTPException(400, "分页位置失效，请刷新列表")
            later = key > value if sort == "cheap" else key < value
            stmt = stmt.where(later | ((key == value) & (CommunityTalent.id < cursor)))
        stmt = stmt.order_by(key.asc() if sort == "cheap" else key.desc(), CommunityTalent.id.desc())
    return list(db.scalars(stmt.limit(limit)))


def my_talent(db: Session, me: Resident) -> CommunityTalent | None:
    return db.scalar(select(CommunityTalent).where(CommunityTalent.resident_id == me.id))


def remove_slot(db: Session, me: Resident, slot_id: int) -> None:
    """删掉一个还没被约的档期（已被约的不能删，得先拒绝）。"""
    talent = my_talent(db, me)
    if talent is None:
        raise HTTPException(404, "还没申请成为达人")
    if talent.status not in ("active", "paused"):
        raise HTTPException(403, "请等待物业审核通过")
    slot = db.get(CommunityTalentSlot, slot_id)
    if slot is None or slot.talent_id != talent.id:
        raise HTTPException(404, "这个时段不存在")
    if slot.state != "free":
        raise HTTPException(409, "这个时段已经被约了，先把预约拒掉")
    db.delete(slot)
    db.commit()


def add_slots(db: Session, me: Resident, slots: list[tuple[datetime, datetime]]) -> int:
    talent = db.scalar(select(CommunityTalent).where(CommunityTalent.resident_id == me.id))
    if talent is None:
        raise HTTPException(404, "先申请成为达人")
    if talent.status != "active":
        raise HTTPException(403, "物业审核通过后才能排班")
    n = 0
    for start, end in slots:
        if end <= start:
            continue
        exists = db.scalar(
            select(CommunityTalentSlot).where(
                CommunityTalentSlot.talent_id == talent.id, CommunityTalentSlot.start_at == start
            )
        )
        if exists is not None:
            continue
        db.add(CommunityTalentSlot(talent_id=talent.id, start_at=start, end_at=end, state="free"))
        n += 1
    db.commit()
    return n


def slots_of(db: Session, talent_id: int) -> list[CommunityTalentSlot]:
    talent = db.get(CommunityTalent, talent_id)
    if not talent or talent.status not in ("active", "paused"):
        return []
    return list(
        db.scalars(
            select(CommunityTalentSlot)
            .where(CommunityTalentSlot.talent_id == talent_id)
            .order_by(CommunityTalentSlot.start_at)
        )
    )


def book(db: Session, me: Resident, talent_id: int, slot_id: int, *, note: str = "") -> CommunityTalentOrder:
    """预约：先把档期从 free 抢成 held，抢不到说明被别人约了。"""
    talent = db.get(CommunityTalent, talent_id)
    if talent is None or talent.status != "active":
        raise HTTPException(404, "这个达人现在不能约")
    if talent.resident_id == me.id:
        raise HTTPException(409, "不能约自己")
    hit = db.execute(
        update(CommunityTalentSlot)
        .where(
            CommunityTalentSlot.id == slot_id,
            CommunityTalentSlot.talent_id == talent_id,
            CommunityTalentSlot.state == "free",
        )
        .values(state="held", held_at=utcnow())
    ).rowcount
    if hit == 0:
        raise HTTPException(409, "这个时段已经被约了")
    order = CommunityTalentOrder(
        talent_id=talent_id,
        slot_id=slot_id,
        resident_id=me.id,
        status="requested",
        price_fen=talent.price_fen or 0,
        service="、".join(rules.TALENT_SKILLS.get(s, s) for s in (talent.skills or []))[:40],
        note=note[:200],
    )
    db.add(order)
    db.flush()
    pay = community_money.open_payment(
        db,
        biz="community_talent",
        order_id=order.id,
        title=f"达人服务 · {order.service or '上门服务'}",
        amount_fen=order.price_fen,
        resident_id=me.id,
    )
    if pay is not None:
        order.pay_status, order.pay_no = "unpaid", pay.no
    db.commit()
    try:
        who = db.get(Resident, talent.resident_id)
        slot = db.get(CommunityTalentSlot, slot_id)
        when = slot.start_at.strftime("%m-%d %H:%M") if slot and slot.start_at else "待定"
        if who is not None:
            notify.send(
                db,
                biz="community",
                title="有邻居约你",
                body=f"{when} 上门｜{note[:60] or '邻居没写备注'}，去「我的约」接单",
                resident=who,
            )
    except Exception:  # noqa: BLE001
        log.warning("预约通知没发出去：order=%s", order.id)
    return order


def cancel(db: Session, me: Resident, order_id: int) -> CommunityTalentOrder:
    """买家取消预约：档期放回可约，达人不用再处理。"""
    order = db.get(CommunityTalentOrder, order_id, with_for_update=True)
    if order is None or order.resident_id != me.id:
        raise HTTPException(404, "这条预约不存在")
    community_money.ensure_payable(db, order)
    if order.status not in ("requested", "accepted"):
        raise HTTPException(409, "这条预约已经不能取消了")
    community_money.settle_for_cancel(db, order, reason="买家取消预约", by="buyer")
    order.status = "cancelled"
    slot = db.get(CommunityTalentSlot, order.slot_id)
    if slot is not None and slot.state in ("held", "booked"):
        slot.state = "free"
    db.commit()
    return order


def buyer_order(db: Session, me: Resident, order_id: int) -> CommunityTalentOrder:
    order = db.get(CommunityTalentOrder, order_id)
    if order is None or order.resident_id != me.id:
        raise HTTPException(404, "预约不存在")
    return order


def _notify_buyer(db: Session, order: CommunityTalentOrder, title: str, body: str) -> None:
    buyer = db.get(Resident, order.resident_id)
    if buyer is not None:
        notify.send(db, biz="community", title=title, body=body, resident=buyer)


def accept(db: Session, me: Resident, order_id: int) -> CommunityTalentOrder:
    order = db.get(CommunityTalentOrder, order_id)
    if order is None:
        raise HTTPException(404, "预约不存在")
    talent = db.get(CommunityTalent, order.talent_id)
    if talent is None or talent.resident_id != me.id or talent.status not in ("active", "paused"):
        raise HTTPException(403, "只有达人本人能确认")
    community_money.ensure_payable(db, order)
    if order.pay_status == "unpaid":
        raise HTTPException(409, "买家还没付款，等付了再接单")
    if order.pay_status == "refunded":
        raise HTTPException(409, "这条预约已经退款了")
    hit = db.execute(
        update(CommunityTalentOrder)
        .where(CommunityTalentOrder.id == order_id, CommunityTalentOrder.status == "requested")
        .values(status="accepted")
    ).rowcount
    if hit == 0:
        raise HTTPException(409, "这个预约状态变了")
    db.execute(update(CommunityTalentSlot).where(CommunityTalentSlot.id == order.slot_id).values(state="booked"))
    db.commit()
    db.refresh(order)
    _notify_buyer(db, order, "达人已接单", "约好的时间会上门，记得留人在家")
    db.commit()
    return order


def decline(db: Session, me: Resident, order_id: int) -> CommunityTalentOrder:
    order = db.get(CommunityTalentOrder, order_id, with_for_update=True)
    if order is None:
        raise HTTPException(404, "预约不存在")
    talent = db.get(CommunityTalent, order.talent_id)
    if talent is None or talent.resident_id != me.id or talent.status not in ("active", "paused"):
        raise HTTPException(403, "只有达人本人能拒绝")
    if order.status != "requested":
        raise HTTPException(409, "这条预约已处理")
    community_money.ensure_payable(db, order)
    if order.status != "requested":
        raise HTTPException(409, "这条预约已处理")
    community_money.settle_for_cancel(db, order, reason="达人拒绝预约", by="talent")
    order.status = "declined"
    db.execute(
        update(CommunityTalentSlot).where(CommunityTalentSlot.id == order.slot_id).values(state="free", held_at=None)
    )
    db.commit()
    _notify_buyer(db, order, "达人拒绝了这个时间", "换一个档期再约一次吧")
    db.commit()
    return order


def finish(db: Session, me: Resident, order_id: int) -> CommunityTalentOrder:
    order = db.get(CommunityTalentOrder, order_id)
    if order is None:
        raise HTTPException(404, "预约不存在")
    talent = db.get(CommunityTalent, order.talent_id)
    if talent is None:
        raise HTTPException(404, "达人不存在")
    if me.id == talent.resident_id and talent.status not in ("active", "paused"):
        raise HTTPException(403, "请等待物业审核通过")
    if me.id not in (talent.resident_id, order.resident_id):
        raise HTTPException(403, "跟你没关系")
    community_money.ensure_payable(db, order)
    if order.pay_status == "unpaid":
        raise HTTPException(409, "买家还没付款，付了才能完成")
    if order.pay_status == "refunded":
        raise HTTPException(409, "这条预约已经退款了")
    hit = db.execute(
        update(CommunityTalentOrder)
        .where(CommunityTalentOrder.id == order_id, CommunityTalentOrder.status == "accepted")
        .values(status="done")
    ).rowcount
    if hit == 0:
        raise HTTPException(409, "还没确认或已经完成")
    talent.service_count += 1
    db.execute(update(CommunityTalentSlot).where(CommunityTalentSlot.id == order.slot_id).values(state="booked"))
    db.commit()
    db.refresh(order)
    _notify_buyer(db, order, "服务已完成", "给达人打个分吧，评价对邻居很有用")
    db.commit()
    return order


def release_stale(db: Session, now: datetime | None = None) -> int:
    """held 超过 SLOT_HOLD_MINUTES 没确认的：档期放回 free，预约置 expired 并通知双方。"""
    now = now or utcnow()
    deadline = now - timedelta(minutes=rules.SLOT_HOLD_MINUTES)
    stale = list(
        db.scalars(
            select(CommunityTalentOrder)
            .with_for_update(skip_locked=True)
            .where(CommunityTalentOrder.status == "requested", CommunityTalentOrder.created_at <= deadline)
        )
    )
    n = 0
    for order in stale:
        try:
            # 微信单过期由支付 job 处理；这里兜底处理 mock 和未到支付过期时间就已超过接单时限的情况。
            community_money.ensure_payable(db, order)
            if order.status != "requested":
                continue
            community_money.settle_for_cancel(db, order, reason="达人超时未接单", by="system")
            order.status = "expired"
            db.execute(
                update(CommunityTalentSlot)
                .where(CommunityTalentSlot.id == order.slot_id, CommunityTalentSlot.state == "held")
                .values(state="free", held_at=None)
            )
            db.commit()
        except Exception:  # noqa: BLE001 - 一笔退款失败不拖累其它档期，下一轮还会再试
            db.rollback()
            log.warning("释放超时预约失败：order=%s", order.id)
            continue
        try:
            talent = db.get(CommunityTalent, order.talent_id)
            _notify_buyer(db, order, "预约已过期", f"预约 #{order.id} 未及时确认，档期已释放，可重新预约。")
            owner = db.get(Resident, talent.resident_id) if talent else None
            if owner:
                notify.send(
                    db,
                    biz="community",
                    title="预约已过期",
                    body=f"预约 #{order.id} 超时未接单，档期已恢复可约。",
                    resident=owner,
                )
            db.commit()
        except Exception:  # noqa: BLE001 - 通知失败不影响已释放档期和退款
            db.rollback()
            log.warning("预约过期通知没发出去：order=%s", order.id)
        n += 1
    return n


@jobs.every("community.release_slots", minutes=5)
def release_stale_job(db: Session, now: datetime) -> int:
    n = release_stale(db, now)
    if n:
        log.info("释放了 %d 个超时未确认的档期", n)
    return n


def _order_for(db: Session, me: Resident, order_id: int) -> tuple[CommunityTalentOrder, CommunityTalent]:
    """取订单，并校验 me 是下单人或达人本人（D-289）。"""
    order = db.get(CommunityTalentOrder, order_id)
    if order is None:
        raise HTTPException(404, "预约不存在")
    talent = db.get(CommunityTalent, order.talent_id)
    if talent is None:
        raise HTTPException(404, "达人不存在")
    if me.id == talent.resident_id and talent.status not in ("active", "paused"):
        raise HTTPException(403, "请等待物业审核通过")
    if me.id not in (order.resident_id, talent.resident_id):
        raise HTTPException(403, "这条预约不关你的事")
    return order, talent


def order_messages(db: Session, me: Resident, order_id: int) -> list[dict]:
    """预约双方的聊天记录。"""
    _order_for(db, me, order_id)
    rows = list(
        db.scalars(
            select(CommunityTalentMessage)
            .where(CommunityTalentMessage.order_id == order_id)
            .order_by(CommunityTalentMessage.id)
        )
    )
    # 打开聊天就算读过（D-322）
    dirty = False
    for r in rows:
        if r.to_id == me.id and r.read_at is None:
            r.read_at = utcnow()
            dirty = True
    if dirty:
        db.commit()
    return [
        {
            "id": r.id,
            "from_me": r.from_id == me.id,
            "body": r.body,
            "at": iso(r.created_at),
        }
        for r in rows
    ]


def send_order_message(db: Session, me: Resident, order_id: int, body: str) -> dict:
    """给预约的另一方发消息，并推一条站内通知。"""
    order, talent = _order_for(db, me, order_id)
    text = body.strip()
    if not text:
        raise HTTPException(400, "说点什么吧")
    to_id = talent.resident_id if me.id == order.resident_id else order.resident_id
    row = CommunityTalentMessage(order_id=order_id, from_id=me.id, to_id=to_id, body=text[:300])
    db.add(row)
    db.commit()
    try:
        who = db.get(Resident, to_id)
        if who is not None:
            notify.send(db, biz="community", title="达人预约有新消息", body=text[:60], resident=who)
            db.commit()
    except Exception:  # noqa: BLE001 - 通知失败不影响聊天
        pass
    return {"id": row.id, "from_me": True, "body": row.body, "at": iso(row.created_at)}
