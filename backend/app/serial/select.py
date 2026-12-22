"""社区优选（A，D-146）转 JSON。时间按北京时间输出；邻居只露昵称和楼栋（docs/rules/select.md「谁能看」）。"""

from datetime import datetime

from ..models.select import SelectGroup, SelectJoin, SelectOrder, SelectOrigin, SelectProduct
from ..rules import select as rules
from ..timeutil import cn_iso


def yuan(fen: int) -> float:
    return fen / 100


def product_brief(p: SelectProduct, booked: int, cutoff: datetime, pickup, origin: SelectOrigin | None) -> dict:
    return {
        "id": p.id,
        "kind": p.kind,
        "name": p.name,
        "emoji": p.emoji,
        "color": p.color,
        "category": p.category,
        "category_text": rules.CATEGORIES.get(p.category, ""),
        "festival": p.festival,
        "festival_text": rules.FESTIVALS.get(p.festival, ""),
        "spec": p.spec,
        "price": yuan(p.price_fen),
        "orig_price": yuan(p.orig_fen),
        "stock": p.stock,
        "booked": booked,
        "left": max(p.stock - booked, 0),
        "cutoff_at": cn_iso(cutoff),
        "pickup_on": pickup.isoformat() if pickup else None,
        "ways": [{"key": w, "text": rules.WAYS.get(w, w)} for w in p.ways],
        "place": origin.place if origin else "",
        "has_origin": origin is not None,
    }


def origin_out(o: SelectOrigin) -> dict:
    return {
        "place": o.place,
        "farm": o.farm,
        "farmer": o.farmer,
        "story": o.story,
        "made_kind": o.made_kind,
        "made_on": o.made_on.isoformat(),
        "lab": o.lab,
        "report_no": o.report_no,
        "checks": o.checks,
        "verdict": o.verdict,
        "steps": o.steps,
    }


def order_out(o: SelectOrder, p: SelectProduct, can_cancel: bool) -> dict:
    return {
        "id": o.id,
        "product_id": p.id,
        "kind": p.kind,
        "name": p.name,
        "emoji": p.emoji,
        "color": p.color,
        "spec": p.spec,
        "qty": o.qty,
        "price": yuan(o.price_fen),
        "amount": yuan(o.price_fen * o.qty),
        "way": o.way,
        "way_text": rules.WAYS.get(o.way, o.way),
        "place": o.place,
        "cutoff_at": cn_iso(o.cutoff_at),
        "pickup_on": o.pickup_on.isoformat(),
        "pickup_hours": rules.PICKUP_HOURS,
        "status": o.status,
        "status_text": rules.ORDER_STATUSES.get(o.status, "待自提" if o.status == "pending" else o.status),
        "can_cancel": can_cancel,
        "created_at": cn_iso(o.created_at),
    }


def group_out(
    g: SelectGroup,
    joins: list[SelectJoin],
    status: str,
    now: datetime,
    me_id: int,
    names: dict[int, str],
    places: dict[int, str],
    full: bool,
) -> dict:
    mine = next((j for j in joins if j.resident_id == me_id), None)
    out = {
        "id": g.id,
        "title": g.title,
        "emoji": g.emoji,
        "price": yuan(g.price_fen),
        "unit": g.unit,
        "target": g.target,
        "people": len(joins),
        "total_qty": sum(j.qty for j in joins),
        "deadline": cn_iso(g.deadline),
        "closed": now >= g.deadline,
        "intro": g.intro,
        "status": status,
        "status_text": rules.GROUP_STATUSES.get(status, status),
        "starter": {"name": names.get(g.resident_id, "邻居"), "building": places.get(g.resident_id, "")},
        "starter_me": g.resident_id == me_id,
        "my_qty": mine.qty if mine else 0,
        "created_at": cn_iso(g.created_at),
    }
    shown = joins if full else joins[:3]
    out["joins"] = [
        {
            "no": i + 1,
            "name": names.get(j.resident_id, "邻居"),
            "building": places.get(j.resident_id, ""),
            "qty": j.qty,
            "mine": j.resident_id == me_id,
            "starter": j.resident_id == g.resident_id,
            "at": cn_iso(j.created_at),
        }
        for i, j in enumerate(shown)
    ]
    return out
