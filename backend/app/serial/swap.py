"""邻里闲置（A，D-132）转 JSON。卖家只露楼栋；选好人以后双方才互相看到手机号（docs/rules/swap.md「谁能看」）。"""

from ..models.houses import Resident
from ..models.swap import SwapItem, SwapWant
from ..rules import swap as rules
from ..timeutil import cn_iso

AI_LABEL = "AI 识别"
PRICE_HINT = "参考价只是参考，按自己的心理价改"


def masked(name: str) -> str:
    """邻居之间只叫姓：王先生 / 王女士不知道性别，统一叫「王邻居」。"""
    return f"{name[:1]}邻居" if name else "邻居"


def building_of(r: Resident) -> str:
    return r.house.building.name


def item_brief(item: SwapItem, cover: dict | None, seller: Resident) -> dict:
    return {
        "id": item.id,
        "title": item.title,
        "category": item.category,
        "category_text": rules.CATEGORIES.get(item.category, item.category),
        "condition_text": rules.CONDITIONS.get(item.condition, item.condition),
        "price": item.price_fen / 100,
        "free": item.price_fen == 0,
        "status": item.status,
        "status_text": rules.STATUSES.get(item.status, item.status),
        "cover": cover,
        "seller": masked(seller.name),
        "building": building_of(seller),
        "want_count": item.want_count,
        "created_at": cn_iso(item.created_at),
    }


def want_out(w: SwapWant, who: Resident, show_phone: bool) -> dict:
    return {
        "id": w.id,
        "item_id": w.item_id,
        "name": masked(who.name),
        "building": building_of(who),
        "note": w.note,
        "status": w.status,
        "status_text": rules.WANT_STATUSES.get(w.status, w.status),
        "phone": who.phone if show_phone else None,
        "created_at": cn_iso(w.created_at),
    }
