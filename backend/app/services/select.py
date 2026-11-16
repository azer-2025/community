"""社区优选（A，D-146）业务：每日优选按批截单、库存、预订与取消、礼盒预订、拼团接龙（发起、参加、撤回、成团判定）。

规则见 docs/rules/select.md。每日优选不按天存商品：每天北京时间 CUTOFF_HOUR 点截单，截单前下的单第二天到自提点取，
过了截单时间下的单算下一批；每批限量 stock 份，已订份数按这一批的订单算。
"""

from datetime import date, datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.community import CommunityProfile
from ..models.houses import Resident
from ..models.select import SelectGroup, SelectJoin, SelectOrder, SelectProduct
from ..rules import select as rules
from ..timeutil import cn_date

CN_OFFSET = timedelta(hours=8)


# ---- 每日优选按批截单 ----


def batch(now: datetime) -> tuple[datetime, date]:
    """现在下单属于哪一批：返回（截单时间 UTC，哪天取）。截单前下的第二天取，过了截单时间算明天那批。"""
    cn_now = now + CN_OFFSET
    cutoff = datetime.combine(cn_date(now), time(rules.CUTOFF_HOUR))
    if cn_now >= cutoff:
        cutoff += timedelta(days=1)
    return cutoff - CN_OFFSET, cutoff.date() + timedelta(days=1)


def cutoff_of(product: SelectProduct, now: datetime) -> tuple[datetime, date]:
    """商品现在下单的截单时间和取货日：每日优选按批，礼盒按它自己的预订截止和到货日。"""
    if product.kind == "gift":
        return product.cutoff_at, product.ship_on
    return batch(now)


def booked(db: Session, product_ids: list[int], now: datetime) -> dict[int, int]:
    """已订份数（不算取消的）：每日优选只算现在这一批，礼盒算全部。"""
    if not product_ids:
        return {}
    _, pickup = batch(now)
    rows = db.execute(
        select(SelectOrder.product_id, SelectProduct.kind, SelectOrder.pickup_on, func.sum(SelectOrder.qty))
        .join(SelectProduct, SelectProduct.id == SelectOrder.product_id)
        .where(SelectOrder.product_id.in_(product_ids), SelectOrder.status != "cancelled")
        .group_by(SelectOrder.product_id, SelectProduct.kind, SelectOrder.pickup_on)
    ).all()
    out = dict.fromkeys(product_ids, 0)
    for pid, kind, on, n in rows:
        if kind == "gift" or on == pickup:
            out[pid] += int(n)
    return out


def address_of(r: Resident) -> str:
    h = r.house
    return f"{h.building.name}{h.unit}单元{h.room}"


def place_orders(db: Session, me: Resident, items: list[tuple[int, int]], way: str, now: datetime) -> list[SelectOrder]:
    """下单（购物车一次结算几样，或者直接预订一样）。有一样不行就全都不下，告诉居民是哪一样。"""
    if not items:
        raise HTTPException(400, "还没选东西")
    if way not in rules.WAYS:
        raise HTTPException(400, "取货方式不对")
    merged: dict[int, int] = {}
    for pid, qty in items:
        merged[pid] = merged.get(pid, 0) + qty
    products = {p.id: p for p in db.scalars(select(SelectProduct).where(SelectProduct.id.in_(merged)))}
    sold = booked(db, list(products), now)
    orders = []
    for pid, qty in merged.items():
        p = products.get(pid)
        if p is None or not p.on_sale:
            raise HTTPException(404, "这样东西下架了")
        if qty < 1 or qty > rules.QTY_MAX:
            raise HTTPException(400, f"「{p.name}」一单订 1～{rules.QTY_MAX} 份")
        if way not in p.ways:
            raise HTTPException(400, f"「{p.name}」只能{'、'.join(rules.WAYS[w] for w in p.ways)}")
        cutoff, pickup = cutoff_of(p, now)
        if now >= cutoff:
            raise HTTPException(400, f"「{p.name}」已经截止预订了")
        left = p.stock - sold[pid]
        if qty > left:
            raise HTTPException(409, f"「{p.name}」只剩 {left} 份了" if left > 0 else f"「{p.name}」这一批订完了")
        orders.append(
            SelectOrder(
                resident_id=me.id,
                product_id=pid,
                qty=qty,
                price_fen=p.price_fen,
                way=way,
                place=address_of(me) if way == "delivery" else rules.PICKUP_POINT,
                cutoff_at=cutoff,
                pickup_on=pickup,
                status="booked",
                created_at=now,
                updated_at=now,
            )
        )
    db.add_all(orders)
    db.flush()
    return orders


def can_cancel(o: SelectOrder, now: datetime) -> bool:
    return o.status in rules.CANCELLABLE and now < o.cutoff_at


def cancel_order(db: Session, me: Resident, order_id: int, now: datetime) -> SelectOrder:
    o = db.get(SelectOrder, order_id)
    if o is None or o.resident_id != me.id:
        raise HTTPException(404, "没找到这一单")
    if o.status not in rules.CANCELLABLE:
        raise HTTPException(400, f"{rules.ORDER_STATUSES[o.status]}的订单不能取消")
    if now >= o.cutoff_at:
        raise HTTPException(400, "已经截单了，取消不了；有事到东门社区服务站说一声")
    o.status, o.updated_at = "cancelled", now
    db.flush()
    return o


# ---- 拼团接龙 ----


def joins_of(db: Session, group_ids: list[int]) -> dict[int, list[SelectJoin]]:
    """每个接龙里还在的人，按接龙先后排（撤回的不算）。"""
    out: dict[int, list[SelectJoin]] = {g: [] for g in group_ids}
    if group_ids:
        rows = db.scalars(
            select(SelectJoin)
            .where(SelectJoin.group_id.in_(group_ids), SelectJoin.withdrawn_at.is_(None))
            .order_by(SelectJoin.created_at, SelectJoin.id)
        )
        for j in rows:
            out[j.group_id].append(j)
    return out


def group_status(g: SelectGroup, people: int, now: datetime) -> str:
    """成团判定：接龙人数到了成团人数就是「已成团」（截止前还能接着接）；截止时没到人数是「未成团」。"""
    if people >= g.target:
        return "formed"
    return "failed" if now >= g.deadline else "open"


def create_group(
    db: Session,
    me: Resident,
    *,
    title: str,
    price: float,
    unit: str,
    target: int,
    deadline: datetime,
    intro: str,
    emoji: str,
    qty: int,
    now: datetime,
) -> SelectGroup:
    """发起接龙：发起人自己接第 1 个。"""
    title, intro = title.strip(), intro.strip()
    if not title:
        raise HTTPException(400, "写一下团什么东西")
    if len(title) > rules.GROUP_TITLE_MAX:
        raise HTTPException(400, f"名字不超过 {rules.GROUP_TITLE_MAX} 字")
    if len(intro) > rules.GROUP_INTRO_MAX:
        raise HTTPException(400, f"说明不超过 {rules.GROUP_INTRO_MAX} 字")
    if not 0 < price <= rules.GROUP_PRICE_MAX_YUAN:
        raise HTTPException(400, f"价钱写 0.01～{rules.GROUP_PRICE_MAX_YUAN} 元")
    if not rules.GROUP_TARGET_MIN <= target <= rules.GROUP_TARGET_MAX:
        raise HTTPException(400, f"成团人数写 {rules.GROUP_TARGET_MIN}～{rules.GROUP_TARGET_MAX} 人")
    deadline = _to_utc(deadline)
    if deadline < now + timedelta(hours=rules.GROUP_HOURS_MIN):
        raise HTTPException(400, f"截止时间至少要在 {rules.GROUP_HOURS_MIN} 小时以后")
    if deadline > now + timedelta(days=rules.GROUP_DAYS_MAX):
        raise HTTPException(400, f"截止时间最多定到 {rules.GROUP_DAYS_MAX} 天以后")
    check_qty(qty)
    g = SelectGroup(
        resident_id=me.id,
        title=title,
        emoji=emoji or "🛒",
        price_fen=round(price * 100),
        unit=(unit.strip() or "份")[:10],
        target=target,
        deadline=deadline,
        intro=intro,
        created_at=now,
    )
    db.add(g)
    db.flush()
    db.add(SelectJoin(group_id=g.id, resident_id=me.id, qty=qty, created_at=now))
    db.flush()
    return g


def _to_utc(value: datetime) -> datetime:
    """转成库里存的不带时区 UTC；居民端选的时间不带时区，按北京时间算。"""
    if value.tzinfo is None:
        return value - CN_OFFSET
    return (value - value.utcoffset()).replace(tzinfo=None)


def check_qty(qty: int) -> None:
    if not 1 <= qty <= rules.JOIN_QTY_MAX:
        raise HTTPException(400, f"一次接 1～{rules.JOIN_QTY_MAX} 份")


def get_group(db: Session, group_id: int) -> SelectGroup:
    g = db.get(SelectGroup, group_id)
    if g is None:
        raise HTTPException(404, "这个接龙不在了")
    return g


def join(db: Session, me: Resident, g: SelectGroup, qty: int, now: datetime) -> SelectJoin:
    """参加接龙；已经接了的改份数（顺序不变）。截止了不能接。"""
    check_qty(qty)
    if now >= g.deadline:
        raise HTTPException(400, "接龙已经截止了")
    row = db.scalars(select(SelectJoin).where(SelectJoin.group_id == g.id, SelectJoin.resident_id == me.id)).first()
    if row is None:
        row = SelectJoin(group_id=g.id, resident_id=me.id, qty=qty, created_at=now)
        db.add(row)
    elif row.withdrawn_at is not None:
        row.qty, row.withdrawn_at, row.created_at = qty, None, now  # 撤回后再接，排到最后
    else:
        row.qty = qty
    db.flush()
    return row


def withdraw(db: Session, me: Resident, g: SelectGroup, now: datetime) -> None:
    """撤回接龙：截止前都能撤；发起人不能撤（他撤了这个接龙就没人张罗了）。"""
    if g.resident_id == me.id:
        raise HTTPException(400, "你是发起人，不能撤回自己的接龙")
    if now >= g.deadline:
        raise HTTPException(400, "接龙已经截止了，撤回不了")
    row = db.scalars(
        select(SelectJoin).where(
            SelectJoin.group_id == g.id, SelectJoin.resident_id == me.id, SelectJoin.withdrawn_at.is_(None)
        )
    ).first()
    if row is None:
        raise HTTPException(400, "你还没接这个龙")
    row.withdrawn_at = now
    db.flush()


# ---- 显示用 ----


def nicknames(db: Session, ids: set[int]) -> dict[int, str]:
    """邻居在社区里的昵称；没进过社区的叫「王邻居」（只叫姓）。"""
    if not ids:
        return {}
    nick = dict(
        db.execute(
            select(CommunityProfile.resident_id, CommunityProfile.nickname).where(CommunityProfile.resident_id.in_(ids))
        ).all()
    )
    out = {}
    for r in db.scalars(select(Resident).where(Resident.id.in_(ids))):
        out[r.id] = nick.get(r.id) or (f"{r.name[:1]}邻居" if r.name else "邻居")
    return out


def buildings(db: Session, ids: set[int]) -> dict[int, str]:
    return (
        {r.id: r.house.building.name for r in db.scalars(select(Resident).where(Resident.id.in_(ids)))} if ids else {}
    )
