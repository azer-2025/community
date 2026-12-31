"""演示商品和订单（AI 店长，B）：已通过的 6 家商户的商品和价格，营销文案（B2-58）按它写；
近 5 周居民在周边好店下的单（D-215），落在门店营业时间里，商户端经营页、接单分析一打开就有数；
近 5 周的收银数据（D-216）：每家门店按天一份（银豹、美团收银导出的，或者手工录的），带库存和按小时的单数，
日报、周报、月报、爆品滞销、补货、排班一打开就有数；再给店长补上最近 3 天 8 点推送的报告；已完成的单里一部分有评价（D-217）；
几家商户发的优惠券和用了券的单（D-219）；门店在邻里社区发的帖子、居民提到店的帖子和店家的回复（D-220，要演示照片）；
小林理发开了排号和预约、老街坊开了排号，今天的号和这几天的预约（D-222）；最近几天的操作日志（D-221）。都是演示数据。"""

import math
import random
from datetime import UTC, datetime, time, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import DEMO_PHOTOS_DIR, has_demo_photos
from ..models.community import CommunityComment, CommunityImage, CommunityPost, CommunityReaction
from ..models.houses import Resident
from ..models.merchant import Merchant, MerchantLog, MerchantStore, MerchantUser
from ..models.nearby import NearbyReview, NearbyShop
from ..models.shop import (
    ShopBooking,
    ShopBookingSetting,
    ShopCoupon,
    ShopCouponClaim,
    ShopHourlyOrders,
    ShopOrder,
    ShopOrderItem,
    ShopProduct,
    ShopQueue,
    ShopReport,
    ShopReview,
    ShopSale,
    ShopSalesPeriod,
    ShopStock,
)
from ..rules.merchant import STATUS
from ..rules.shop import BOOK_DAYS, PUSH_HOUR
from ..services import community, nearby, photos, shop_booking, shop_coupon, shop_report
from ..services.shop import HOURS
from ..timeutil import CN, cn_date
from . import SEED

REQUIRES = ("merchant", "houses", "community", "nearby")

# 门店名 → [(商品, 分类, 单价·分)]
PRODUCTS = {
    "老街坊早餐铺": [("热干面", "面食", 700), ("豆皮", "小吃", 800), ("蛋酒", "饮品", 500), ("面窝", "小吃", 150)],
    "鲜多多生鲜（东门店）": [("洪湖莲藕", "蔬菜", 990), ("青菜", "蔬菜", 200), ("土鸡蛋（10 个）", "蛋类", 1500)],
    "鲜多多生鲜（南门店）": [("洪湖莲藕", "蔬菜", 990), ("砂糖橘", "水果", 500)],
    "小林理发": [
        ("男士剪发", "剪发", 2500),
        ("学生剪发", "剪发", 1500),
        ("洗剪吹", "剪发", 3800),
        ("发蜡", "护理用品", 4500),
        ("洗发水", "护理用品", 3900),
    ],
    "好邻居便利店": [
        ("矿泉水 550ml", "饮料", 200),
        ("可乐 330ml", "饮料", 350),
        ("方便面", "速食", 450),
        ("纯牛奶 250ml", "乳品", 350),
        ("面包", "速食", 600),
        ("纸巾", "日用", 1000),
        ("卫生卷纸（10 卷）", "日用", 2590),
    ],
    "周记卤味": [
        ("卤鸭脖", "卤味", 3800),
        ("卤鸭翅", "卤味", 4200),
        ("卤藕片", "素卤", 1600),
        ("卤豆干", "素卤", 1400),
    ],
    "鲜果时光水果店": [
        ("红富士苹果（斤）", "水果", 880),
        ("香蕉（斤）", "水果", 350),
        ("脐橙（斤）", "水果", 690),
        ("阳光玫瑰葡萄（斤）", "水果", 1980),
        ("草莓（盒）", "水果", 2980),
    ],
}


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    stores = {s.name: s for s in db.scalars(select(MerchantStore))}
    for store_name, items in PRODUCTS.items():
        db.add_all(ShopProduct(store_id=stores[store_name].id, name=n, category=c, price_fen=p) for n, c, p in items)
    db.flush()
    seed_orders(db, rng, now)
    db.flush()
    seed_coupons(db, random.Random(f"{SEED}:shop-coupons"), now)
    db.flush()
    seed_pos(db, random.Random(f"{SEED}:shop-pos"), now)
    db.flush()
    seed_reports(db, now)
    seed_reviews(db, random.Random(f"{SEED}:shop-reviews"), now)
    db.flush()
    seed_nearby_replies(db, random.Random(f"{SEED}:shop-nearby-replies"), now)
    seed_community(db, random.Random(f"{SEED}:shop-community"), now)
    seed_booking(db, random.Random(f"{SEED}:shop-booking"), now)
    seed_logs(db, random.Random(f"{SEED}:shop-logs"), now)


# 门店名 → 每天大概几单（理发按次，少）
DAILY = {
    "老街坊早餐铺": 26,
    "鲜多多生鲜（东门店）": 18,
    "鲜多多生鲜（南门店）": 10,
    "小林理发": 6,
    "好邻居便利店": 14,
    "周记卤味": 9,
    "鲜果时光水果店": 12,
}
DAYS = 35  # 订单和收银数据都灌近 5 周：日报的「比上周同一天」、周报、月报、排班（4 周）都有数
# 备注：按店写，送货上门的多两句；多数单不写备注
NOTES = {
    "老街坊早餐铺": ("少放辣", "多给一双筷子", "不要葱"),
    "鲜多多生鲜（东门店）": ("挑新鲜点的", "鸡蛋别磕破了"),
    "鲜多多生鲜（南门店）": ("挑新鲜点的", "要甜一点的"),
}
DELIVERY_NOTES = ("放门口就行", "到了打个电话")


def seed_orders(db: Session, rng: random.Random, now: datetime, skip: frozenset[int] = frozenset()) -> None:
    """近 5 周（含今天到 now 为止）的订单。离 now 半小时以内的还在处理：6 分钟内待接单、18 分钟内备货中、其余已备好。
    skip：这些门店不灌（已有库补灌时，已经有订单的门店）。"""
    residents = list(db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)))
    now_cn = now.replace(tzinfo=UTC).astimezone(CN)
    for store in db.scalars(select(MerchantStore).order_by(MerchantStore.id)):
        goods = list(db.scalars(select(ShopProduct).where(ShopProduct.store_id == store.id)))
        m = HOURS.search(store.hours)
        if store.id in skip or store.name not in DAILY or not goods or not m or not residents:
            continue
        open_min, close_min = int(m[1]) * 60 + int(m[2]), int(m[3]) * 60 + int(m[4])
        for back in range(DAYS, -1, -1):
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


# ---------- 收银数据（D-216） ----------

# 门店名 → (来源, 收银每天几笔, {商品: 每笔平均买几件}, {有库存数的商品: 隔几天进一次货}, 这周进货偏少的那一样)
# 来源：pospal 银豹 / meituan 美团收银（按天导出）/ manual 手工录。进货补到够卖「间隔 + 3.6 天」；偏少的那样最后一次
# 只补到卖到昨天还剩半天的量，所以每家店昨天都有一样快卖完、有补货建议（哪天灌都一样），其余的够卖。
POS = {
    "老街坊早餐铺": (
        "meituan",
        70,
        {"热干面": 0.7, "豆皮": 0.35, "蛋酒": 0.3, "面窝": 0.6},
        {"热干面": 3, "豆皮": 2},
        "豆皮",
    ),
    "鲜多多生鲜（东门店）": (
        "pospal",
        55,
        {"洪湖莲藕": 0.5, "青菜": 0.8, "土鸡蛋（10 个）": 0.25},
        {"洪湖莲藕": 4, "青菜": 2, "土鸡蛋（10 个）": 5},
        "土鸡蛋（10 个）",
    ),
    "鲜多多生鲜（南门店）": ("pospal", 30, {"洪湖莲藕": 0.4, "砂糖橘": 0.9}, {"洪湖莲藕": 4, "砂糖橘": 3}, "砂糖橘"),
    "小林理发": (
        "manual",
        14,
        {"男士剪发": 0.5, "学生剪发": 0.2, "洗剪吹": 0.3, "发蜡": 0.08, "洗发水": 0.05},
        {"发蜡": 30, "洗发水": 30},
        "发蜡",
    ),
    "好邻居便利店": (
        "pospal",
        120,
        {
            "矿泉水 550ml": 0.45,
            "可乐 330ml": 0.3,
            "方便面": 0.25,
            "纯牛奶 250ml": 0.2,
            "面包": 0.15,
            "纸巾": 0.05,
            "卫生卷纸（10 卷）": 0.01,
        },
        {"矿泉水 550ml": 7, "可乐 330ml": 7, "方便面": 6, "纯牛奶 250ml": 4, "纸巾": 10},
        "纯牛奶 250ml",
    ),
    "周记卤味": ("meituan", 40, {"卤鸭脖": 0.5, "卤鸭翅": 0.4, "卤藕片": 0.3}, {"卤鸭脖": 2, "卤鸭翅": 2}, "卤鸭翅"),
    "鲜果时光水果店": (
        "manual",
        45,
        {
            "红富士苹果（斤）": 0.5,
            "香蕉（斤）": 0.4,
            "脐橙（斤）": 0.3,
            "阳光玫瑰葡萄（斤）": 0.2,
            "草莓（盒）": 0.15,
        },
        {"红富士苹果（斤）": 6, "香蕉（斤）": 8, "脐橙（斤）": 5, "草莓（盒）": 3},
        "红富士苹果（斤）",
    ),
}
# 一天里各小时的单数占比（按开门时间往后数），早餐铺集中在早上，其他店下午傍晚多
RUSH = {"老街坊早餐铺": (0.22, 0.28, 0.2, 0.12, 0.08, 0.06, 0.04)}


def _restock_levels(store: MerchantStore, goods: dict[str, ShopProduct]) -> tuple[dict[str, float], dict[str, int]]:
    """带库存的商品每天大概卖多少（收银 + 周边好店，好店一单平均 3 件摊到每样商品上）、进货补到多少。"""
    _, per_day, mix, every, _ = POS[store.name]
    daily = {n: per_day * mix[n] * 1.06 + DAILY.get(store.name, 0) * 3 / len(goods) for n in every}
    return daily, {n: math.ceil(daily[n] * (every[n] + 3.6)) for n in every}


def _online_sold(db: Session, store: MerchantStore) -> dict[tuple, int]:
    """周边好店每天每样卖了多少：库存也要减掉（库存数是店里的，不分卖给谁）。"""
    return {
        (day, pid): qty
        for day, pid, qty in db.execute(
            select(ShopOrder.day, ShopOrderItem.product_id, func.sum(ShopOrderItem.quantity))
            .join(ShopOrder, ShopOrder.id == ShopOrderItem.order_id)
            .where(ShopOrder.store_id == store.id, ShopOrder.status != "cancelled")
            .group_by(ShopOrder.day, ShopOrderItem.product_id)
        )
    }


def seed_pos(db: Session, rng: random.Random, now: datetime) -> None:
    """近 5 周每家门店每天一份收银数据（今天的还没导，到昨天为止），周末多两成；库存每天记一次，进货那天补满；
    导入的（银豹、美团）带按小时的单数，排班建议用。"""
    today = now.replace(tzinfo=UTC).astimezone(CN).date()
    owners = {u.merchant_id: u.id for u in db.scalars(select(MerchantUser).where(MerchantUser.role == "owner"))}
    for store in db.scalars(select(MerchantStore).order_by(MerchantStore.id)):
        if store.name not in POS:
            continue
        source, per_day, mix, every, tight = POS[store.name]
        goods = {p.name: p for p in db.scalars(select(ShopProduct).where(ShopProduct.store_id == store.id))}
        owner_user = owners[store.merchant_id]
        daily, full = _restock_levels(store, goods)
        stock = {n: full[n] for n in every}
        online = _online_sold(db, store)
        # 先定好每天几笔、每样想卖几件，偏少的那样最后一次进货（倒数第 every 天）就能按「卖到昨天还剩半天」算准
        plan = []
        for back in range(DAYS, 0, -1):
            day = today - timedelta(days=back)
            busy = 1.2 if day.weekday() >= 5 else 1.0
            orders = max(1, round(per_day * busy * rng.uniform(0.8, 1.2)))
            wants = {name: max(0, round(orders * per * rng.uniform(0.75, 1.25))) for name, per in mix.items()}
            plan.append((back, day, orders, wants))
        last_fill = every[tight]
        short = math.ceil(daily[tight] * 0.5) + sum(
            wants[tight] + online.get((day, goods[tight].id), 0) for back, day, _, wants in plan if back <= last_fill
        )
        for back, day, orders, wants in plan:
            fills = {n: (short if n == tight and back == last_fill else full[n]) for n in every if back % every[n] == 0}
            _pos_day(db, rng, store, source, day, orders, wants, goods, stock, fills, online, owner_user)


def _pos_day(db, rng, store, source, day, orders, wants, goods, stock, fills, online, owner_user) -> None:
    """一家门店一天的收银数据：一个统计期（卖了什么）、带库存的商品当天收市的库存（fills 里的先进货补到这个数），
    导入的（银豹、美团）再带按小时的单数。stock 原地更新成收市后的库存。"""
    period = ShopSalesPeriod(
        store_id=store.id,
        start_date=day,
        end_date=day,
        source=source,
        orders=orders,
        uploaded_by=owner_user,
        created_at=datetime.combine(day + timedelta(days=1), time(9), CN).astimezone(UTC).replace(tzinfo=None),
    )
    revenue = 0
    for name, qty in wants.items():
        p = goods[name]
        if name in stock:
            if name in fills:
                stock[name] = fills[name]  # 进货
            qty = min(qty, stock[name])
            stock[name] = max(0, stock[name] - qty - online.get((day, p.id), 0))
        if qty:
            period.sales.append(ShopSale(product_id=p.id, quantity=qty, amount_fen=qty * p.price_fen))
            revenue += qty * p.price_fen
    period.revenue_fen = revenue  # 当作同时导了营业概况：实收 = 商品金额加总（演示数据不算优惠）
    db.add(period)
    db.flush()
    for name, left in stock.items():
        db.add(ShopStock(product_id=goods[name].id, on_date=day, quantity=left, period_id=period.id))
    if source == "manual":
        return
    m = HOURS.search(store.hours)
    open_h, close_h = int(m[1]), int(m[3])
    weights = RUSH.get(store.name) or tuple(
        1 + (0.8 if h in (11, 12, 17, 18, 19) else 0) for h in range(open_h, close_h)
    )
    hours = list(range(open_h, open_h + len(weights)))
    spread: dict[int, int] = {}
    for h in rng.choices(hours, weights=weights, k=orders):
        spread[h] = spread.get(h, 0) + 1
    db.add_all(ShopHourlyOrders(store_id=store.id, on_date=day, hour=h, orders=n) for h, n in spread.items())


def seed_reports(db: Session, now: datetime) -> None:
    """最近 3 天每天 8 点推的报告（今天过了 8 点才有今天的），前几天的标成已读。"""
    now_cn = now.replace(tzinfo=UTC).astimezone(CN)
    today = now_cn.date()
    for back in range(2, -1, -1):
        day = today - timedelta(days=back)
        if back == 0 and not shop_report.push_due(now_cn):
            continue
        pushed_at = datetime.combine(day, time(PUSH_HOUR), CN).astimezone(UTC).replace(tzinfo=None)
        for m in db.scalars(select(Merchant).order_by(Merchant.id)):
            if not STATUS[m.status][2]:
                continue
            for r in shop_report.push_merchant(db, m, day):
                r.created_at = pushed_at
                if back > 1:
                    r.read_at = pushed_at + timedelta(hours=1)


# 评价（D-217）：按几星挑一句；{item} 换成这一单里的一样东西。差评写具体的事，AI 店长拟回复时有话可回
REVIEW_TEXT = {
    5: ("{item}很好，下次还来", "老板人实在，{item}分量足", "取货很快，不用排队", "{item}新鲜，家里人都说好", ""),
    4: ("{item}不错，就是等了一会儿", "挺好的，价格也公道", "{item}可以，包装再结实点就好了", ""),
    3: ("{item}一般，和以前比差了点", "等了快二十分钟才备好", "{item}少了一样，后来补上了"),
    2: ("{item}不太新鲜，有点失望", "说好送到楼下，结果让我自己下来拿", "{item}分量比上次少"),
    1: ("{item}坏了一个，打电话也没人接", "等了四十分钟，最后说没货了"),
}
STARS_WEIGHT = {5: 55, 4: 25, 3: 10, 2: 6, 1: 4}
REVIEW_SHARE = 0.15  # 已完成的单里大概几成有评价
REPLY_TEXT = {
    True: "实在抱歉，给您添麻烦了。{fix}下次来店里报手机尾号，给您补一份。",
    False: "谢谢您的支持，欢迎常来！",
}
REPLY_FIX = ("已经跟店里说了，以后备货前再检查一遍。", "这段时间人手紧，已经加了一个人。", "以后出货前我们再核对一遍。")


def seed_reviews(db: Session, rng: random.Random, now: datetime) -> int:
    """近 5 周已完成的单里约 15% 有评价，完成后几小时内写的；每家店最近 2 天里各有两条没回复的差评（3 星、2 星），
    更早的差评一多半回复过、好评三成回复过。返回灌了几条。"""
    done = list(
        db.scalars(
            select(ShopOrder).where(ShopOrder.status == "done", ShopOrder.done_at.is_not(None)).order_by(ShopOrder.id)
        )
    )
    recent_low: dict[int, list[int]] = {}  # 门店 → 最近 2 天里挑的两单：没回复的差评
    for o in sorted(done, key=lambda o: o.done_at, reverse=True):
        picked = recent_low.setdefault(o.store_id, [])
        if len(picked) < 2 and now - o.done_at <= timedelta(days=2):
            picked.append(o.id)
    forced = {oid: stars for ids in recent_low.values() for oid, stars in zip(ids, (3, 2), strict=False)}
    count = 0
    for o in done:
        if o.id not in forced and rng.random() >= REVIEW_SHARE:
            continue
        stars = forced.get(o.id) or rng.choices(list(STARS_WEIGHT), weights=list(STARS_WEIGHT.values()))[0]
        item = rng.choice(o.items).name if o.items else "东西"
        at = min(o.done_at + timedelta(minutes=rng.randint(20, 300)), now)
        r = ShopReview(
            order_id=o.id,
            store_id=o.store_id,
            resident_id=o.resident_id,
            stars=stars,
            text=rng.choice(REVIEW_TEXT[stars]).format(item=item),
            created_at=at,
        )
        low = stars <= 3
        if o.id not in forced and rng.random() < (0.6 if low else 0.3):
            r.reply = REPLY_TEXT[low].format(fix=rng.choice(REPLY_FIX))
            r.reply_at = min(at + timedelta(hours=rng.randint(1, 20)), now)
        db.add(r)
        count += 1
    return count


def seed_nearby_replies(db: Session, rng: random.Random, now: datetime) -> int:
    """入驻门店在「社区 → 附近」到店买单的评价（D-224）：差评一多半、好评三成店长回复过，最近 2 天的差评留着没回；
    再把这些店的评分连线上下单的评价一起重算。返回回复了几条。"""
    shops = list(db.scalars(select(NearbyShop).where(NearbyShop.store_id.is_not(None))))
    rows = db.scalars(
        select(NearbyReview).where(NearbyReview.shop_id.in_([x.id for x in shops])).order_by(NearbyReview.id)
    )
    owners = {u.merchant_id: u.id for u in db.scalars(select(MerchantUser).where(MerchantUser.role == "owner"))}
    count = 0
    for r in rows:
        low = r.rating <= 3
        if (low and now - r.created_at <= timedelta(days=2)) or rng.random() >= (0.6 if low else 0.3):
            continue
        r.reply = REPLY_TEXT[low].format(fix=rng.choice(REPLY_FIX))
        r.reply_at = min(r.created_at + timedelta(hours=rng.randint(1, 20)), now)
        r.reply_by = owners.get(r.shop.store.merchant_id)
        count += 1
    for x in shops:
        nearby.recount(db, x)
    return count


# ---------- 优惠券（D-219） ----------

# (商户名, 门店名或 None=全部门店, 门槛·分, 减·分, 张数, 开始距今天几天, 截止距今天几天, 停发了没有)
COUPONS = (
    ("鲜多多生鲜", None, 3000, 500, 200, -10, 20, False),
    ("鲜多多生鲜", "鲜多多生鲜（南门店）", 0, 200, 100, -3, 11, False),
    ("老街坊早餐铺", None, 1500, 200, 300, -7, 7, False),
    ("周记卤味", None, 5000, 800, 100, -12, 18, True),
    ("周记卤味", None, 4000, 500, 80, -30, -16, False),
)
COUPON_USE_SHARE = 0.3  # 够门槛的单里约三成用了券
COUPON_IDLE = 6  # 已经结束的券里，有几个人领了没用


def seed_coupons(db: Session, rng: random.Random, now: datetime) -> int:
    """几家商户发的券，和用了券的单：在券的日期里、够门槛、没取消的单约三成用了券（一人一种券只用一次），
    记成居民下单前领的。没用掉的领券只放在已经结束的券上，演示库里居民在店里下单不会自动用上券。返回发了几种券。"""
    today = now.replace(tzinfo=UTC).astimezone(CN).date()
    merchants = {m.name: m for m in db.scalars(select(Merchant))}
    stores = {s.name: s for s in db.scalars(select(MerchantStore))}
    residents = [r.id for r in db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id))]
    count = 0
    for name, store_name, threshold, cut, total, start, end, stopped in COUPONS:
        m = merchants.get(name)
        if not m or not m.stores or (store_name and store_name not in stores):
            continue
        owner = db.scalar(select(MerchantUser).where(MerchantUser.merchant_id == m.id, MerchantUser.role == "owner"))
        c = ShopCoupon(
            merchant_id=m.id,
            store_id=stores[store_name].id if store_name else None,
            threshold_fen=threshold,
            cut_fen=cut,
            total=total,
            start_on=today + timedelta(days=start),
            end_on=today + timedelta(days=end),
            status="stopped" if stopped else "active",
            created_by=owner.id,
            created_at=now - timedelta(days=-start + 1),
            stopped_at=now - timedelta(days=2) if stopped else None,
        )
        db.add(c)
        db.flush()
        count += 1
        ids = [c.store_id] if c.store_id else [s.id for s in m.stores]
        orders = db.scalars(
            select(ShopOrder)
            .where(
                ShopOrder.store_id.in_(ids),
                ShopOrder.day >= c.start_on,
                ShopOrder.day <= min(c.end_on, today),
                ShopOrder.status != "cancelled",
                ShopOrder.total_fen >= threshold,
                ShopOrder.coupon_claim_id.is_(None),
            )
            .order_by(ShopOrder.created_at)
        )
        used: set[int] = set()
        claims = 0
        for o in orders:
            if claims >= total or o.resident_id in used or rng.random() >= COUPON_USE_SHARE:
                continue
            if stopped and o.created_at > c.stopped_at:
                continue
            got = ShopCouponClaim(
                coupon_id=c.id,
                resident_id=o.resident_id,
                claimed_at=o.created_at - timedelta(minutes=rng.randint(5, 600)),
            )
            db.add(got)
            db.flush()
            o.coupon_claim_id, o.discount_fen = got.id, shop_coupon.off_for(c, o.total_fen)
            used.add(o.resident_id)
            claims += 1
        if c.end_on < today:
            idle = [r for r in residents if r not in used]
            for rid in rng.sample(idle, min(COUPON_IDLE, len(idle), total - claims)):
                db.add(ShopCouponClaim(coupon_id=c.id, resident_id=rid, claimed_at=now - timedelta(days=-start)))
    return count


# ---------- 社区（D-220）：门店发的帖子、居民提到店的帖子、店家的回复 ----------

# (门店, 话题, 标题, 正文, 演示照片, 几天前, [(居民的评论, 店家的回复或 None)])
STORE_POSTS = (
    (
        "老街坊早餐铺",
        "food",
        "三鲜豆皮出锅了",
        "早上 6 点出锅，7 点前来不用排队。热干面加萝卜丁不另收钱，老人家来过早，豆皮可以切小块。",
        "breakfast-doupi-1",
        0,
        [("几点卖完？", "一般 9 点前就没了，要的话在周边好店先下单，到店就拿"), ("能送上楼吗", None)],
    ),
    (
        "老街坊早餐铺",
        "food",
        "蛋酒恢复供应",
        "天冷了，桂花蛋酒又开始卖了，一碗 5 块，米酒是自己做的。",
        "breakfast-reganmian-0",
        4,
        [("小孩能喝吗", "米酒煮过，酒味很淡，小朋友可以喝小半碗")],
    ),
    (
        "鲜多多生鲜（东门店）",
        "food",
        "洪山菜薹到货",
        "今天早上到的洪山菜薹，紫红色的那种，炒腊肉好吃。东门店 7 点开门，先到先得。",
        "grocery-veg-0",
        1,
        [("多少钱一斤", "今天 12.8 一斤，买两斤送一把蒜苗"), ("明天还有吗", None)],
    ),
    (
        "鲜多多生鲜（南门店）",
        "life",
        "南门店周日下午休息",
        "这周日下午盘点，南门店 13 点关门，东门店照常营业。周边好店里南门店的单周日上午送完。",
        "grocery-veg-2",
        5,
        [],
    ),
    (
        "周记卤味",
        "food",
        "周末卤鸭脖买二送一",
        "周六周日两天，鸭脖买两份送一份藕片。微辣、特辣都有，下午 3 点出新锅。",
        "eatery-dishes-0",
        2,
        [("特辣有多辣", "比精武路的稍微温和一点，怕辣的选微辣"), ("可以先留吗", "周边好店下单写上几点来拿，给你留着")],
    ),
    (
        "好邻居便利店",
        "life",
        "代收快递时间调整",
        "从下周起代收快递到晚上 10 点，超过三天没取的我们会打电话提醒。",
        "grocery-store-0",
        3,
        [("周末也是吗", "周末也是，过年前后另行通知")],
    ),
    (
        "小林理发",
        "life",
        "每周三老人理发半价",
        "60 岁以上的老人每周三上午理发半价，不用预约，带身份证就行。行动不方便的可以打电话上门。",
        "service-barber-0",
        6,
        [("上门怎么收费", None)],
    ),
)
# (门店, 话题, 标题, 正文, 演示照片, 几天前, [(居民的评论, 店家的回复或 None)])：居民发帖时选了「提到的店」
MENTIONS = (
    (
        "鲜多多生鲜（东门店）",
        "food",
        "洪湖莲藕煨汤真的粉",
        "在鲜多多东门店买的洪湖莲藕，煨了两个小时，筷子一夹就断，拉丝。",
        "grocery-veg-1",
        2,
        [("哪个门店买的？", "东门店，这两天还有，欢迎来挑")],
    ),
    (
        "老街坊早餐铺",
        "food",
        "楼下过早天花板",
        "住澍园三年，楼下老街坊的豆皮我吃不腻，就是周末要排队。",
        "breakfast-front-0",
        1,
        [("同意，豆皮一绝", None)],
    ),
    (
        "周记卤味",
        "food",
        "周记的鸭脖今天有点咸",
        "平时挺好吃的，今天买的特辣鸭脖偏咸，不知道是不是换了师傅。",
        "eatery-dishes-1",
        0,
        [("我昨天买的还好", None)],
    ),
)


def _community_post(db: Session, post: CommunityPost, photo: str) -> None:
    db.add(post)
    db.flush()
    path = DEMO_PHOTOS_DIR / f"{photo}.jpg"
    p = photos.from_bytes(db, community.SERVICE, path.read_bytes(), path.name, "system:seed")
    db.add(CommunityImage(post_id=post.id, file_id=p.large.id, thumb_id=p.thumb.id, width=p.width, height=p.height))


def seed_community(db: Session, rng: random.Random, now: datetime) -> int:
    """门店在邻里社区发的帖子、居民提到店的帖子，居民评论、店家回复（没回复的就是商户端的「待回复」）。
    帖子要配照片，没有演示照片目录（DEMO_PHOTOS_DIR）就不灌。返回灌了几条帖子。"""
    if not has_demo_photos(DEMO_PHOTOS_DIR):
        return 0
    stores = {s.name: s for s in db.scalars(select(MerchantStore))}
    owners = {u.merchant_id: u for u in db.scalars(select(MerchantUser).where(MerchantUser.role == "owner"))}
    residents = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()[1:]
    count = 0
    for by_store, rows in ((True, STORE_POSTS), (False, MENTIONS)):
        for store_name, topic, title, body, photo, days, talk in rows:
            store = stores.get(store_name)
            if store is None:
                continue
            boss = owners[store.merchant_id]
            author = rng.choice(residents)
            when = now - timedelta(days=days, hours=rng.randint(1, 5), minutes=rng.randint(0, 59))
            post = CommunityPost(
                kind="note",
                resident_id=None if by_store else author.id,
                merchant_user_id=boss.id if by_store else None,
                store_id=store.id,
                title=title,
                body=body,
                topic=topic,
                image_check="ok",
                created_at=when,
            )
            _community_post(db, post, photo)
            fans = rng.sample(residents, rng.randint(4, 18))
            post.like_count = len(fans)
            db.add_all(CommunityReaction(post_id=post.id, resident_id=r.id, kind="like", created_at=when) for r in fans)
            at = when
            for ask, answer in talk:
                at += timedelta(minutes=rng.randint(15, 90))
                who = rng.choice([r for r in residents if r.id != author.id])
                c = CommunityComment(post_id=post.id, resident_id=who.id, body=ask, created_at=min(at, now))
                db.add(c)
                db.flush()
                post.comment_count += 1
                if answer:
                    at += timedelta(minutes=rng.randint(10, 60))
                    db.add(
                        CommunityComment(
                            post_id=post.id,
                            merchant_user_id=boss.id,
                            reply_to=c.id,
                            body=answer,
                            created_at=min(at, now),
                        )
                    )
                    post.comment_count += 1
            count += 1
    community.profiles(db, residents)
    return count


# ---------- 预约排号（D-222） ----------

# 门店 → (排号, 预约, 一格几分钟, 一格几位)
BOOKING = {"小林理发": (True, True, 30, 2), "老街坊早餐铺": (True, False, 30, 1)}
BOOK_NOTES = ("剪短一点", "带孩子来剪", "洗剪吹", "老人家，要快一点", "")


def seed_booking(db: Session, rng: random.Random, now: datetime) -> tuple[int, int]:
    """开了排号的门店今天有几个号（叫过的、到店的、还在等的）；小林理发这几天有预约，今天过了的标到店或没来。
    时间按营业时间走，过了关门的号都处理完。返回 (号, 预约) 各几个。"""
    stores = {s.name: s for s in db.scalars(select(MerchantStore))}
    residents = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()[1:]
    today, minute = now.replace(tzinfo=UTC).astimezone(CN).date(), now.replace(tzinfo=UTC).astimezone(CN)
    minute = minute.hour * 60 + minute.minute
    tickets = bookings = 0
    for name, (queue_on, booking_on, slot_minutes, capacity) in BOOKING.items():
        store = stores.get(name)
        if store is None:
            continue
        db.add(
            ShopBookingSetting(
                store_id=store.id,
                queue_on=queue_on,
                booking_on=booking_on,
                slot_minutes=slot_minutes,
                slot_capacity=capacity,
            )
        )
        db.flush()
        hours = shop_booking.hours_of(store)
        if queue_on and hours and minute > hours[0]:
            people = rng.sample(residents, 8)
            open_now = minute < hours[1]
            done = len(people) - (3 if open_now else 0)  # 营业中：最后 3 个还在排（1 个叫到了）
            for i, r in enumerate(people):
                at = now - timedelta(minutes=(len(people) - i) * rng.randint(6, 12))
                status = (
                    rng.choice(("served", "served", "served", "skipped"))
                    if i < done
                    else ("called" if i == done else "waiting")
                )
                db.add(
                    ShopQueue(
                        store_id=store.id,
                        day=today,
                        no=i + 1,
                        resident_id=r.id,
                        status=status,
                        created_at=at,
                        called_at=at + timedelta(minutes=5) if status != "waiting" else None,
                        done_at=at + timedelta(minutes=8) if status in ("served", "skipped") else None,
                    )
                )
                tickets += 1
        if booking_on:
            slots = shop_booking.slots(store, slot_minutes)
            for d in range(4):
                day = today + timedelta(days=d)
                for slot in sorted(rng.sample(slots, min(len(slots), rng.randint(3, 6)))):
                    t = int(slot[:2]) * 60 + int(slot[3:])
                    past = d == 0 and t <= minute
                    status = rng.choice(("arrived", "arrived", "arrived", "no_show")) if past else "booked"
                    who = rng.choice(residents)
                    db.add(
                        ShopBooking(
                            store_id=store.id,
                            resident_id=who.id,
                            day=day,
                            slot=slot,
                            note=rng.choice(BOOK_NOTES),
                            status=status,
                            created_at=now - timedelta(days=rng.randint(1, 3)),
                            done_at=now if past else None,
                        )
                    )
                    bookings += 1
    return tickets, bookings


# ---------- 操作日志（D-221） ----------


def seed_logs(db: Session, rng: random.Random, now: datetime) -> int:
    """最近 3 天的操作日志：照着库里已有的订单（接单、完成、取消）写，再给每家门店加一条改商品、一条改门店。
    按发生的先后写进去（真实的日志就是这样，列表按编号倒序就是按时间倒序）。返回几条。"""
    users = {(u.merchant_id, u.role): u for u in db.scalars(select(MerchantUser).where(MerchantUser.active))}
    clerks = {u.store_id: u for u in db.scalars(select(MerchantUser).where(MerchantUser.role == "clerk"))}
    rows: list[MerchantLog] = []

    def add(store: MerchantStore, user: MerchantUser, action: str, target: str, detail: str, at: datetime) -> None:
        rows.append(
            MerchantLog(
                merchant_id=store.merchant_id,
                user_id=user.id,
                store_id=store.id,
                action=action,
                target=target,
                detail=detail,
                created_at=at,
            )
        )

    orders = db.scalars(select(ShopOrder).where(ShopOrder.created_at >= now - timedelta(days=3))).all()
    for o in orders:
        boss = users.get((o.store.merchant_id, "owner"))
        if boss is None:
            continue
        who = clerks.get(o.store_id) if rng.random() < 0.6 and o.store_id in clerks else boss
        target = f"{o.store.name} {o.day_no} 号"
        if o.accepted_at:
            add(o.store, who, "order_accept", target, "", o.accepted_at)
        if o.done_at:
            add(o.store, who, "order_done", target, "", o.done_at)
        if o.cancelled_at and o.cancelled_by == "merchant":
            add(o.store, who, "order_cancel", target, f"原因：{o.cancel_reason}", o.cancelled_at)
    for st in db.scalars(select(MerchantStore)):
        boss = users.get((st.merchant_id, "owner"))
        goods = db.scalars(select(ShopProduct).where(ShopProduct.store_id == st.id)).all()
        if boss is None or not goods:
            continue
        p = rng.choice(goods)
        if p.price_fen:
            old = p.price_fen + 100
            detail = f"单价 ¥{old / 100:.2f} → ¥{p.price_fen / 100:.2f}"
            add(st, boss, "product_edit", p.name, detail, now - timedelta(days=2, hours=rng.randint(1, 8)))
        if st.hours:
            add(
                st,
                boss,
                "store_edit",
                st.name,
                f"营业时间 → {st.hours}",
                now - timedelta(days=1, hours=rng.randint(1, 8)),
            )
    rows.sort(key=lambda r: r.created_at)
    db.add_all(rows)
    return len(rows)


# ---------- 演示数据跟着日期走（D-227）：定时任务 shop.demo_roll（services/shop_demo.py）每半小时补一次 ----------

ROLL_LAG = timedelta(minutes=40)  # 只补到 40 分钟前：补出来的单、号都已经走完，待接单、在排的留给真人操作


def _cn(at: datetime) -> datetime:
    """库里不带时区的 UTC → 北京时间（带时区）。"""
    return at.replace(tzinfo=UTC).astimezone(CN)


def demo_stores(db: Session) -> list[MerchantStore]:
    """演示商户的门店：店名在 DAILY 里、商户审核通过了。真人新入驻的商户不碰。"""
    return [
        s
        for s in db.scalars(select(MerchantStore).order_by(MerchantStore.id))
        if s.name in DAILY and STATUS[s.merchant.status][2]
    ]


def roll(db: Session, now: datetime) -> str:
    """演示商户的数据补到现在：周边好店的订单（带评价、操作日志）、收银数据、排号预约、优惠券。
    每天的单数、下单时间按门店和日期定好，同一段重复补结果一样，已经补过的不重复补；停了几天再跑会把中间的日子补上。
    不 commit，跟定时任务一起提交。返回一句话结果。"""
    stores = demo_stores(db)
    orders = roll_orders(db, now, stores)
    db.flush()
    reviews = roll_reviews(db, now, orders)
    roll_logs(db, orders)
    periods = roll_pos(db, now, stores)
    tickets, bookings = roll_booking(db, now, stores)
    coupons = roll_coupons(db, now)
    return (
        f"补了订单 {len(orders)} 单、评价 {reviews} 条、收银数据 {periods} 天、"
        f"排号 {tickets} 个、预约 {bookings} 个、优惠券 {coupons} 种"
    )


def roll_orders(db: Session, now: datetime, stores: list[MerchantStore]) -> list[ShopOrder]:
    """每家演示门店从最后一单往后补到 ROLL_LAG 之前，最多往回补 DAYS 天；周末多两成。补出来的单都走完了（完成，少数被店家取消）。"""
    residents = list(db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)))
    now_cn = _cn(now)
    until = now_cn - ROLL_LAG
    made: list[ShopOrder] = []
    for store in stores:
        goods = list(db.scalars(select(ShopProduct).where(ShopProduct.store_id == store.id, ShopProduct.active)))
        hours = shop_booking.hours_of(store)
        last = db.scalar(select(func.max(ShopOrder.created_at)).where(ShopOrder.store_id == store.id))
        if not goods or not hours or not residents or last is None:
            continue
        since = max(_cn(last), until - timedelta(days=DAYS))
        day = since.date()
        while day <= until.date():
            rng = random.Random(f"{SEED}:shop-roll:{store.id}:{day.isoformat()}")
            base = datetime.combine(day, time.min, CN)
            start, end = base + timedelta(minutes=hours[0]), base + timedelta(minutes=hours[1])
            busy = 1.2 if day.weekday() >= 5 else 1.0
            count = round(DAILY[store.name] * busy * rng.uniform(0.75, 1.25))
            ats = sorted(start + (end - start) * rng.random() ** 0.8 for _ in range(count))
            todo = [at for at in ats if since < at <= until]
            no = (
                db.scalar(
                    select(func.max(ShopOrder.day_no)).where(ShopOrder.store_id == store.id, ShopOrder.day == day)
                )
                or 0
            )
            for at in todo:
                no += 1
                one = random.Random(f"{SEED}:shop-roll:{store.id}:{at.isoformat()}")
                o = _order(one, store, residents, goods, day, no, at, now_cn)
                db.add(o)
                made.append(o)
            day += timedelta(days=1)
    return made


def roll_reviews(db: Session, now: datetime, orders: list[ShopOrder]) -> int:
    """补出来的已完成的单约 15% 有评价。每家店没回复的差评（3 星及以下）最多攒 2 条，再有就当好评，
    免得天天攒下一堆没回的差评；写了两天以上的照演示库的比例回复过。返回几条。"""
    waiting = dict(
        db.execute(
            select(ShopReview.store_id, func.count())
            .where(ShopReview.stars <= 3, ShopReview.reply == "")
            .group_by(ShopReview.store_id)
        ).all()
    )
    owners = {u.merchant_id: u.id for u in db.scalars(select(MerchantUser).where(MerchantUser.role == "owner"))}
    count = 0
    for o in orders:
        if o.status != "done":
            continue
        rng = random.Random(f"{SEED}:shop-roll-review:{o.store_id}:{o.day.isoformat()}:{o.day_no}")
        if rng.random() >= REVIEW_SHARE:
            continue
        stars = rng.choices(list(STARS_WEIGHT), weights=list(STARS_WEIGHT.values()))[0]
        at = min(o.done_at + timedelta(minutes=rng.randint(20, 300)), now)
        replied = now - at > timedelta(days=2) and rng.random() < (0.6 if stars <= 3 else 0.3)
        if stars <= 3 and not replied and waiting.get(o.store_id, 0) >= 2:
            stars = 5
        r = ShopReview(
            order_id=o.id,
            store_id=o.store_id,
            resident_id=o.resident_id,
            stars=stars,
            text=rng.choice(REVIEW_TEXT[stars]).format(item=rng.choice(o.items).name),
            created_at=at,
        )
        if replied:
            r.reply = REPLY_TEXT[stars <= 3].format(fix=rng.choice(REPLY_FIX))
            r.reply_at = min(at + timedelta(hours=rng.randint(1, 20)), now)
            r.reply_by = owners.get(o.store.merchant_id)
        elif stars <= 3:
            waiting[o.store_id] = waiting.get(o.store_id, 0) + 1
        db.add(r)
        count += 1
    for x in db.scalars(select(NearbyShop).where(NearbyShop.store_id.in_({o.store_id for o in orders}))):
        nearby.recount(db, x)  # 入驻门店的评分算上线上下单的评价（D-224）
    return count


def roll_logs(db: Session, orders: list[ShopOrder]) -> None:
    """补出来的单照着写操作日志（接单、完成、店家取消），六成是店员点的。"""
    users = {(u.merchant_id, u.role): u for u in db.scalars(select(MerchantUser).where(MerchantUser.active))}
    clerks = {u.store_id: u for u in db.scalars(select(MerchantUser).where(MerchantUser.role == "clerk"))}
    for o in orders:
        boss = users.get((o.store.merchant_id, "owner"))
        if boss is None:
            continue
        rng = random.Random(f"{SEED}:shop-roll-log:{o.store_id}:{o.day.isoformat()}:{o.day_no}")
        who = clerks.get(o.store_id) if o.store_id in clerks and rng.random() < 0.6 else boss
        target = f"{o.store.name} {o.day_no} 号"
        events = [("order_accept", "", o.accepted_at), ("order_done", "", o.done_at)]
        if o.cancelled_by == "merchant":
            events.append(("order_cancel", f"原因：{o.cancel_reason}", o.cancelled_at))
        db.add_all(
            MerchantLog(
                merchant_id=o.store.merchant_id,
                user_id=who.id,
                store_id=o.store_id,
                action=action,
                target=target,
                detail=detail,
                created_at=at,
            )
            for action, detail, at in events
            if at
        )


def roll_pos(db: Session, now: datetime, stores: list[MerchantStore]) -> int:
    """收银数据补到昨天：每家演示门店从最后一份往后每天一份（最多往回补 DAYS 天），库存接着最后记的数往下减，
    每样到进货的日子（按日期轮，隔几天一次）补满；偏少的那样每次只进够卖「间隔 − 半天」的量，进货前一天总是快卖完，
    补货建议哪天都有得说。哪天已经有导入、手工录的数据就不补。返回补了几天（门店 × 天）。"""
    yesterday = cn_date(now) - timedelta(days=1)
    owners = {u.merchant_id: u.id for u in db.scalars(select(MerchantUser).where(MerchantUser.role == "owner"))}
    count = 0
    for store in stores:
        last = db.scalar(select(func.max(ShopSalesPeriod.end_date)).where(ShopSalesPeriod.store_id == store.id))
        goods = {p.name: p for p in db.scalars(select(ShopProduct).where(ShopProduct.store_id == store.id))}
        if store.name not in POS or last is None or any(n not in goods for n in POS[store.name][2]):
            continue
        source, per_day, mix, every, tight = POS[store.name]
        daily, full = _restock_levels(store, goods)
        stock = {}
        for n in every:
            q = db.scalar(
                select(ShopStock.quantity)
                .where(ShopStock.product_id == goods[n].id)
                .order_by(ShopStock.on_date.desc())
                .limit(1)
            )
            stock[n] = full[n] if q is None else q
        online = _online_sold(db, store)
        stocked = [goods[n].id for n in every]
        day = max(last + timedelta(days=1), yesterday - timedelta(days=DAYS - 1))
        while day <= yesterday:
            taken = db.scalar(
                select(func.count())
                .select_from(ShopSalesPeriod)
                .where(
                    ShopSalesPeriod.store_id == store.id,
                    ShopSalesPeriod.start_date <= day,
                    ShopSalesPeriod.end_date >= day,
                )
            ) or db.scalar(
                select(func.count())
                .select_from(ShopStock)
                .where(ShopStock.product_id.in_(stocked), ShopStock.on_date == day)
            )
            if not taken:
                rng = random.Random(f"{SEED}:shop-roll-pos:{store.id}:{day.isoformat()}")
                busy = 1.2 if day.weekday() >= 5 else 1.0
                orders = max(1, round(per_day * busy * rng.uniform(0.8, 1.2)))
                wants = {name: max(0, round(orders * per * rng.uniform(0.75, 1.25))) for name, per in mix.items()}
                fills = {
                    n: math.ceil(daily[n] * (every[n] - 0.5)) if n == tight else full[n]
                    for n in every
                    if day.toordinal() % every[n] == 0
                }
                _pos_day(
                    db, rng, store, source, day, orders, wants, goods, stock, fills, online, owners[store.merchant_id]
                )
                count += 1
            day += timedelta(days=1)
    return count


QUEUE_PER_DAY = (6, 12)  # 开了排号的店一天取几个号


def roll_booking(db: Session, now: datetime, stores: list[MerchantStore]) -> tuple[int, int]:
    """开了预约、排号的演示门店：
    - 预约：今天起能约的几天里哪天一个预约都没有，就补几个（居民前几天约的）；过去的日子里还是「已预约」的，
      照演示库的比例标到店或没来（演示里替店家点了，商户端的预约列表不会一直挂着前几天的）。
    - 排号：今天开门后按定好的取号时间补到 ROLL_LAG 之前，都已经叫过（到店或过号）；还在排的号留给真人操作。
    返回 (号, 预约) 各补了几个。"""
    residents = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()[1:]
    now_cn = _cn(now)
    today, until = now_cn.date(), now_cn - ROLL_LAG
    tickets = bookings = 0
    for store in stores:
        setting = db.scalar(select(ShopBookingSetting).where(ShopBookingSetting.store_id == store.id))
        hours = shop_booking.hours_of(store)
        if setting is None or hours is None or not residents:
            continue
        if setting.booking_on:
            for b in db.scalars(
                select(ShopBooking).where(
                    ShopBooking.store_id == store.id, ShopBooking.status == "booked", ShopBooking.day < today
                )
            ):
                rng = random.Random(f"{SEED}:shop-roll-booked:{b.id}")
                b.status = rng.choice(("arrived", "arrived", "arrived", "no_show"))
                at = datetime.combine(b.day, time(int(b.slot[:2]), int(b.slot[3:])), CN) + timedelta(minutes=10)
                b.done_at = at.astimezone(UTC).replace(tzinfo=None)
            slots = shop_booking.slots(store, setting.slot_minutes)
            for d in range(BOOK_DAYS):
                day = today + timedelta(days=d)
                if not slots or db.scalar(
                    select(func.count())
                    .select_from(ShopBooking)
                    .where(ShopBooking.store_id == store.id, ShopBooking.day == day)
                ):
                    continue
                rng = random.Random(f"{SEED}:shop-roll-book:{store.id}:{day.isoformat()}")
                for slot in sorted(rng.sample(slots, min(len(slots), rng.randint(2, 5)))):
                    if d == 0 and slot <= f"{now_cn.hour:02d}:{now_cn.minute:02d}":
                        continue  # 今天已经过了的时段不约
                    db.add(
                        ShopBooking(
                            store_id=store.id,
                            resident_id=rng.choice(residents).id,
                            day=day,
                            slot=slot,
                            note=rng.choice(BOOK_NOTES),
                            created_at=now - timedelta(days=rng.randint(1, 3), hours=rng.randint(0, 8)),
                        )
                    )
                    bookings += 1
        if setting.queue_on:
            base = datetime.combine(today, time.min, CN)
            start, end = base + timedelta(minutes=hours[0]), base + timedelta(minutes=hours[1])
            rng = random.Random(f"{SEED}:shop-roll-queue:{store.id}:{today.isoformat()}")
            ats = sorted(start + (end - start) * rng.random() for _ in range(rng.randint(*QUEUE_PER_DAY)))
            last = db.scalar(
                select(func.max(ShopQueue.created_at)).where(ShopQueue.store_id == store.id, ShopQueue.day == today)
            )
            since = _cn(last) if last else start - timedelta(minutes=1)
            no = (
                db.scalar(select(func.max(ShopQueue.no)).where(ShopQueue.store_id == store.id, ShopQueue.day == today))
                or 0
            )
            for at in ats:
                if not since < at <= until:
                    continue
                one = random.Random(f"{SEED}:shop-roll-queue:{store.id}:{at.isoformat()}")
                utc = at.astimezone(UTC).replace(tzinfo=None)
                no += 1
                db.add(
                    ShopQueue(
                        store_id=store.id,
                        day=today,
                        no=no,
                        resident_id=one.choice(residents).id,
                        status=one.choice(("served", "served", "served", "skipped")),
                        created_at=utc,
                        called_at=utc + timedelta(minutes=one.randint(5, 20)),
                        done_at=utc + timedelta(minutes=one.randint(21, 30)),
                    )
                )
                tickets += 1
    return tickets, bookings


def roll_coupons(db: Session, now: datetime) -> int:
    """演示商户的券（COUPONS 里还在发的那几种）到期了就照原样再发一期：从今天起，期限和原来一样长，
    AI 店长、居民端领券一直有券可演示。停发的、灌的时候就已经结束的不续。返回续了几种。"""
    today = cn_date(now)
    merchants = {m.name: m for m in db.scalars(select(Merchant))}
    stores = {s.name: s for s in db.scalars(select(MerchantStore))}
    count = 0
    for name, store_name, threshold, cut, total, start, end, stopped in COUPONS:
        m = merchants.get(name)
        if stopped or end < 0 or not m or not STATUS[m.status][2] or (store_name and store_name not in stores):
            continue
        store_id = stores[store_name].id if store_name else None
        live = db.scalar(
            select(func.count())
            .select_from(ShopCoupon)
            .where(
                ShopCoupon.merchant_id == m.id,
                ShopCoupon.store_id.is_(None) if store_id is None else ShopCoupon.store_id == store_id,
                ShopCoupon.threshold_fen == threshold,
                ShopCoupon.cut_fen == cut,
                ShopCoupon.status == "active",
                ShopCoupon.end_on >= today,
            )
        )
        owner = db.scalar(select(MerchantUser).where(MerchantUser.merchant_id == m.id, MerchantUser.role == "owner"))
        if live or owner is None:
            continue
        db.add(
            ShopCoupon(
                merchant_id=m.id,
                store_id=store_id,
                threshold_fen=threshold,
                cut_fen=cut,
                total=total,
                start_on=today,
                end_on=today + timedelta(days=end - start),
                created_by=owner.id,
                created_at=now,
            )
        )
        count += 1
    return count


def main() -> None:
    """已有库（测试服务器）补灌周边好店、AI 店长、营销内容的演示数据：`python -m app.seed.shop`。

    库是在加这些表之前灌的演示数据时用（新库 DEV_MODE 启动会整个灌，用不着）。缺的商户（后加的两家）、门店缺的商品先补上；
    订单只给还没有订单的门店灌；收银数据、营销内容、优惠券、门店的社区帖子、排号预约、操作日志整个没有时才灌；最近 3 天的 8 点推送推过的不重推。
    重复跑不会重复灌。
    """
    from ..db import SessionLocal
    from ..models.marketing import MarketingOptin
    from ..schema import ensure_up_to_date
    from ..timeutil import utcnow
    from . import marketing, merchant

    ensure_up_to_date()
    now = utcnow()
    with SessionLocal() as db:
        missing = {row[0] for row in merchant.MERCHANTS} - set(db.scalars(select(Merchant.name)))
        merchant.add(
            db, random.Random(f"{SEED}:merchant-add"), now, missing
        )  # 换个种子：同一个种子会生成和已有商户一样的信用代码
        db.flush()
        stores = {s.name: s for s in db.scalars(select(MerchantStore))}
        have = set(db.execute(select(ShopProduct.store_id, ShopProduct.name)).tuples())
        goods = 0
        for store_name, items in PRODUCTS.items():
            store = stores.get(store_name)
            for n, c, p in items:
                if store and (store.id, n) not in have:
                    db.add(ShopProduct(store_id=store.id, name=n, category=c, price_fen=p))
                    goods += 1
        db.flush()
        with_orders = frozenset(db.scalars(select(ShopOrder.store_id).distinct()))
        seed_orders(db, random.Random(f"{SEED}:shop-orders"), now, skip=with_orders)
        db.flush()
        coupons = 0
        if not db.scalar(select(func.count()).select_from(ShopCoupon)):
            coupons = seed_coupons(db, random.Random(f"{SEED}:shop-coupons"), now)
            db.flush()
        pos = not db.scalar(select(func.count()).select_from(ShopSalesPeriod))
        if pos:
            seed_pos(db, random.Random(f"{SEED}:shop-pos"), now)
            db.flush()
        reports = db.scalar(select(func.count()).select_from(ShopReport))
        seed_reports(db, now)
        reports = db.scalar(select(func.count()).select_from(ShopReport)) - reports
        db.flush()
        reviews = 0
        if not db.scalar(select(func.count()).select_from(ShopReview)):
            reviews = seed_reviews(db, random.Random(f"{SEED}:shop-reviews"), now)
            db.flush()
        replied = 0
        if not db.scalar(select(func.count()).select_from(NearbyReview).where(NearbyReview.reply != "")):
            replied = seed_nearby_replies(db, random.Random(f"{SEED}:shop-nearby-replies"), now)
        posts = 0
        if not db.scalar(select(func.count()).select_from(CommunityPost).where(CommunityPost.store_id.is_not(None))):
            posts = seed_community(db, random.Random(f"{SEED}:shop-community"), now)
        booked = (0, 0)
        if not db.scalar(select(func.count()).select_from(ShopBookingSetting)):
            booked = seed_booking(db, random.Random(f"{SEED}:shop-booking"), now)
        logs = 0
        if not db.scalar(select(func.count()).select_from(MerchantLog)):
            logs = seed_logs(db, random.Random(f"{SEED}:shop-logs"), now)
        mk = not db.scalar(select(func.count()).select_from(MarketingOptin))
        if mk:
            marketing.seed(db, random.Random(f"{SEED}:marketing"), now)
        db.commit()
        orders = db.scalar(select(func.count()).select_from(ShopOrder))
        print(
            f"补了商户 {len(missing)} 家（{'、'.join(sorted(missing)) or '无'}）、商品 {goods} 个；订单现在共 {orders} 单；"
            f"收银数据{'灌了近 5 周' if pos else '已有，没动'}；推送报告 {reports} 份；评价{f'灌了 {reviews} 条' if reviews else '已有，没动'}；"
            f"到店买单评价的商家回复{f'灌了 {replied} 条' if replied else '已有或还没有到店买单的评价，没动'}；"
            f"营销内容{'灌了' if mk else '已有，没动'}；优惠券{f'发了 {coupons} 种' if coupons else '已有，没动'}；"
            f"社区帖子{f'灌了 {posts} 条' if posts else '已有或没有演示照片，没动'}；"
            f"排号预约{f'灌了 {booked[0]} 个号、{booked[1]} 个预约' if any(booked) else '已有，没动'}；"
            f"操作日志{f'灌了 {logs} 条' if logs else '已有，没动'}"
        )


if __name__ == "__main__":
    main()
