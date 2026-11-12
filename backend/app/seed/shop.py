"""演示商品和订单（AI 店长，B）：已通过的 5 家商户的商品和价格，营销文案（B2-58）按它写；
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

from ..config import DEMO_PHOTOS_DIR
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
from ..rules.shop import PUSH_HOUR
from ..services import community, nearby, photos, shop_booking, shop_coupon, shop_report
from ..services.shop import HOURS
from ..timeutil import CN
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
}
# 一天里各小时的单数占比（按开门时间往后数），早餐铺集中在早上，其他店下午傍晚多
RUSH = {"老街坊早餐铺": (0.22, 0.28, 0.2, 0.12, 0.08, 0.06, 0.04)}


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
        # 每天大概卖多少（收银 + 周边好店，好店一单平均 3 件摊到每样商品上）→ 进货补到多少
        daily = {n: per_day * mix[n] * 1.06 + DAILY.get(store.name, 0) * 3 / len(goods) for n in every}
        full = {n: math.ceil(daily[n] * (every[n] + 3.6)) for n in every}
        stock = {n: full[n] for n in every}
        # 周边好店每天每样卖了多少：库存也要减掉（库存数是店里的，不分卖给谁）
        online = {
            (day, pid): qty
            for day, pid, qty in db.execute(
                select(ShopOrder.day, ShopOrderItem.product_id, func.sum(ShopOrderItem.quantity))
                .join(ShopOrder, ShopOrder.id == ShopOrderItem.order_id)
                .where(ShopOrder.store_id == store.id, ShopOrder.status != "cancelled")
                .group_by(ShopOrder.day, ShopOrderItem.product_id)
            )
        }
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
        m = HOURS.search(store.hours)
        open_h, close_h = int(m[1]), int(m[3])
        for back, day, orders, wants in plan:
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
                    if back % every[name] == 0:
                        stock[name] = short if name == tight and back == last_fill else full[name]  # 进货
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
            if source != "manual":
                weights = RUSH.get(store.name) or tuple(
                    1 + (0.8 if h in (11, 12, 17, 18, 19) else 0) for h in range(open_h, close_h)
                )
                hours = list(range(open_h, open_h + len(weights)))
                spread: dict[int, int] = {}
                for h in rng.choices(hours, weights=weights, k=orders):
                    spread[h] = spread.get(h, 0) + 1
                db.add_all(
                    ShopHourlyOrders(store_id=store.id, on_date=day, hour=h, orders=n) for h, n in spread.items()
                )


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
    if not DEMO_PHOTOS_DIR.is_dir():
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
