"""演示商品和订单（AI 店长，B）：已通过的 3 家商户的商品和价格，营销文案（B2-58）按它写；
近 7 天居民在周边好店下的单（D-215），落在门店营业时间里，商户端经营页、接单分析一打开就有数。都是演示数据。"""

import random
from datetime import UTC, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.merchant import MerchantStore
from ..models.shop import ShopOrder, ShopOrderItem, ShopProduct
from ..services.shop import HOURS
from ..timeutil import CN

REQUIRES = ("merchant", "houses")

# 门店名 → [(商品, 分类, 单价·分)]
PRODUCTS = {
    "老街坊早餐铺": [("热干面", "面食", 700), ("豆皮", "小吃", 800), ("蛋酒", "饮品", 500), ("面窝", "小吃", 150)],
    "鲜多多生鲜（东门店）": [("洪湖莲藕", "蔬菜", 990), ("青菜", "蔬菜", 200), ("土鸡蛋（10 个）", "蛋类", 1500)],
    "鲜多多生鲜（南门店）": [("洪湖莲藕", "蔬菜", 990), ("砂糖橘", "水果", 500)],
    "小林理发": [("男士剪发", "剪发", 2500), ("学生剪发", "剪发", 1500), ("洗剪吹", "剪发", 3800)],
}


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    stores = {s.name: s for s in db.scalars(select(MerchantStore))}
    for store_name, items in PRODUCTS.items():
        db.add_all(ShopProduct(store_id=stores[store_name].id, name=n, category=c, price_fen=p) for n, c, p in items)
    db.flush()
    seed_orders(db, rng, now)


# 门店名 → 每天大概几单（理发按次，少）
DAILY = {"老街坊早餐铺": 26, "鲜多多生鲜（东门店）": 18, "鲜多多生鲜（南门店）": 10, "小林理发": 6}
# 备注：按店写，送货上门的多两句；多数单不写备注
NOTES = {
    "老街坊早餐铺": ("少放辣", "多给一双筷子", "不要葱"),
    "鲜多多生鲜（东门店）": ("挑新鲜点的", "鸡蛋别磕破了"),
    "鲜多多生鲜（南门店）": ("挑新鲜点的", "要甜一点的"),
}
DELIVERY_NOTES = ("放门口就行", "到了打个电话")


def seed_orders(db: Session, rng: random.Random, now: datetime) -> None:
    """近 7 天（含今天到 now 为止）的订单。离 now 半小时以内的还在处理：6 分钟内待接单、18 分钟内备货中、其余已备好。"""
    residents = list(db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)))
    now_cn = now.replace(tzinfo=UTC).astimezone(CN)
    for store in db.scalars(select(MerchantStore).order_by(MerchantStore.id)):
        goods = list(db.scalars(select(ShopProduct).where(ShopProduct.store_id == store.id)))
        m = HOURS.search(store.hours)
        if store.name not in DAILY or not goods or not m or not residents:
            continue
        open_min, close_min = int(m[1]) * 60 + int(m[2]), int(m[3]) * 60 + int(m[4])
        for back in range(6, -1, -1):
            day = now_cn.date() - timedelta(days=back)
            start = datetime.combine(day, time.min, CN) + timedelta(minutes=open_min)
            end = min(datetime.combine(day, time.min, CN) + timedelta(minutes=close_min), now_cn)
            if end <= start:
                continue
            share = (end - start) / timedelta(minutes=close_min - open_min)
            count = round(DAILY[store.name] * rng.uniform(0.75, 1.25) * share)
            ats = sorted(start + (end - start) * rng.random() ** 0.8 for _ in range(count))
            for no, at in enumerate(ats, 1):
                db.add(_order(rng, store, residents, goods, day, no, at, now_cn))


def _order(rng, store, residents, goods, day, no, at, now_cn) -> ShopOrder:
    lines: dict[int, ShopOrderItem] = {}
    for p in rng.choices(goods, k=rng.randint(1, 3)):
        if p.id in lines:
            lines[p.id].quantity += 1
        else:
            lines[p.id] = ShopOrderItem(product_id=p.id, name=p.name, price_fen=p.price_fen, quantity=rng.randint(1, 2))
    ago = (now_cn - at) / timedelta(minutes=1)
    utc = at.astimezone(UTC).replace(tzinfo=None)
    mode = "delivery" if store.name in NOTES and rng.random() < 0.35 else "pickup"
    notes = NOTES.get(store.name, ()) + (DELIVERY_NOTES if mode == "delivery" else ())
    order = ShopOrder(
        store_id=store.id,
        resident_id=rng.choice(residents).id,
        day=day,
        day_no=no,
        mode=mode,
        note=rng.choice(("",) * 5 + notes) if notes else "",
        total_fen=sum(x.price_fen * x.quantity for x in lines.values()),
        created_at=utc,
        items=list(lines.values()),
    )
    if ago <= 6:
        return order
    order.accepted_at = utc + timedelta(minutes=rng.uniform(1, 4))
    order.status = "making"
    if ago <= 18:
        return order
    if rng.random() < 0.04:
        order.status, order.cancelled_by, order.cancel_reason = "cancelled", "merchant", "今天卖完了"
        order.cancelled_at, order.accepted_at = order.accepted_at, None
        return order
    order.ready_at, order.status = utc + timedelta(minutes=rng.uniform(8, 15)), "ready"
    if ago <= 30:
        return order
    order.done_at, order.status = utc + timedelta(minutes=rng.uniform(16, 30)), "done"
    return order


if __name__ == "__main__":
    # 已有库补灌订单（库在加订单表之前就灌过演示数据）：python -m app.seed.shop；库里已有订单就不灌
    from sqlalchemy import func

    from ..db import SessionLocal
    from ..timeutil import utcnow
    from . import SEED

    with SessionLocal() as session:
        if session.scalar(select(func.count()).select_from(ShopOrder)):
            raise SystemExit("库里已经有订单了，不再补灌")
        seed_orders(session, random.Random(f"{SEED}:shop-orders"), utcnow())
        session.commit()
        print("已补灌", session.scalar(select(func.count()).select_from(ShopOrder)), "单")
