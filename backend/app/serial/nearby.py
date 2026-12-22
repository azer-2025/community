"""附近商圈转 JSON（D-118）。评价人只给社区昵称和「1栋 2 单元 / 邻居」，和邻里社区一样。"""

from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.nearby import NearbyOrder, NearbyReview, NearbyShop
from ..rules.nearby import CATEGORIES, ORDER_STATUS
from ..services import community, nearby, photos
from ..timeutil import cn_date, iso
from .community import person


def shop_card(shop: NearbyShop, cover: str | None) -> dict:
    return {
        "id": shop.id,
        "name": shop.name,
        "category": shop.category,
        "category_name": CATEGORIES.get(shop.category, shop.category),
        "sub": shop.sub,
        "landmark": shop.landmark,
        "distance_m": shop.distance_m,
        "avg_fen": shop.avg_fen,
        "rating": nearby.rating_of(shop),
        "reviews": shop.review_count,
        "tags": shop.tags,
        "deal": shop.deal,
        "cover": cover,
        "joined": shop.store_id is not None,
        "store_id": shop.store_id,  # 入驻门店：周边好店的店铺页 /s/shops/store/{store_id}（D-224）
    }


def shop_cards(db: Session, shops: list[NearbyShop]) -> list[dict]:
    covers = photos.link_map(db, nearby.SERVICE, [s.thumb_ids[0] for s in shops if s.thumb_ids])
    return [shop_card(s, covers.get(s.thumb_ids[0]) if s.thumb_ids else None) for s in shops]


def shop_detail(db: Session, me: Resident, shop: NearbyShop) -> dict:
    large = photos.links(db, nearby.SERVICE, shop.photo_ids)
    order = nearby.reviewable(db, me, shop)
    return {
        **shop_card(shop, None),
        "address": shop.address,
        "phone": shop.phone,
        "hours": shop.hours,
        "intro": shop.intro,
        "photos": large,
        "photo_reviews": nearby.photo_review_count(db, shop),
        "online_reviews": nearby.online_review_count(db, shop),
        "can_review_order": order.id if order else None,
        "summary": shop.summary if shop.summary_of == shop.review_count else None,
    }


def reviews_out(db: Session, rows: list[NearbyReview]) -> list[dict]:
    people = community.profiles(db, [r.author for r in rows])
    links = photos.link_map(db, nearby.SERVICE, [i for r in rows for i in [*r.photo_ids, *r.thumb_ids]])
    return [
        {
            "id": r.id,
            "author": person(r.author, people[r.resident_id]),
            "rating": r.rating,
            "body": r.body,
            "photos": [{"url": links[a], "thumb": links[b]} for a, b in zip(r.photo_ids, r.thumb_ids, strict=True)],
            "paid_on": cn_date(r.order.paid_at).isoformat(),
            "created_at": iso(r.created_at),
            "reply": r.reply,
            "reply_at": iso(r.reply_at),
        }
        for r in rows
    ]


def order_out(order: NearbyOrder, reviewed: bool) -> dict:
    return {
        "id": order.id,
        "shop": {"id": order.shop.id, "name": order.shop.name},
        "amount_fen": order.amount_fen,
        "status": order.status,
        "status_name": ORDER_STATUS.get(order.status, order.status),
        "pay_no": order.pay_no,
        "paid_at": iso(order.paid_at),
        "reviewed": reviewed,
        "review_block": nearby.can_review(order, reviewed),
    }
