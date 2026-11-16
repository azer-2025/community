"""附近商圈演示数据（A，D-118）：小区周边 22 家店（9 个分类），每家若干条消费后评价（带买单、支付单），部分带图。

入驻了的商户门店（seed/merchant.py 里已通过审核的）按店名关联上。照片从 DEMO_PHOTOS_DIR 读，目录不在时店铺和评价不带图。
演示居民（居民 1）在「汉阳李记热干面」有一笔付过款还没评价的买单，店铺页能看到「写评价」。
"""

import random
import secrets
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DEMO_PHOTOS_DIR, has_demo_photos
from ..models.houses import Resident
from ..models.merchant import MerchantStore
from ..models.nearby import NearbyOrder, NearbyReview, NearbyShop
from ..models.payments import PayOrder, PayTxn
from ..services import nearby, photos

REQUIRES = ("houses", "merchant", "community")

# 店名、分类、细分、地址、地标、距离米、人均元、标签、优惠、营业时间、门店照片、评价配图、简介
SHOPS = [
    (
        "老街坊早餐铺",
        "food",
        "早餐",
        "汉阳大道 218 号",
        "小区东门对面",
        60,
        9,
        ["老人常去", "早上 6 点开"],
        "",
        "06:00–13:00",
        ["breakfast-front-0", "breakfast-doupi-0", "breakfast-reganmian-1"],
        ["breakfast-doupi-2", "breakfast-reganmian-3"],
        "三十年的老店，热干面、豆皮、蛋酒都是现做的。",
    ),
    (
        "汉阳李记热干面",
        "food",
        "热干面",
        "汉阳大道 230 号",
        "东门往北 100 米",
        150,
        8,
        ["排队也值", "芝麻酱足"],
        "",
        "06:00–11:00",
        ["breakfast-reganmian-0", "breakfast-front-2"],
        ["breakfast-reganmian-2"],
        "碱面现烫，芝麻酱自己磨，萝卜丁是自家腌的。",
    ),
    (
        "王婆豆皮",
        "food",
        "豆皮",
        "龟山北路 12 号",
        "菜场入口旁",
        260,
        10,
        ["现煎", "外酥里糯"],
        "",
        "06:30–12:00",
        ["breakfast-doupi-1", "breakfast-doupi-3"],
        ["breakfast-doupi-0"],
        "三鲜豆皮，大锅现煎，一锅一锅出。",
    ),
    (
        "江城牛肉面馆",
        "food",
        "面馆",
        "汉阳大道 246 号",
        "东门往北 200 米",
        210,
        18,
        ["牛肉给得多", "汤是熬的"],
        "买单满 50 减 5",
        "07:00–21:00",
        ["breakfast-beef-noodle-0", "breakfast-beef-noodle-2"],
        ["breakfast-beef-noodle-1", "breakfast-beef-noodle-3"],
        "牛骨汤每天凌晨熬，牛肉自己卤。",
    ),
    (
        "楚味家常菜",
        "food",
        "家常菜",
        "龟山北路 36 号",
        "小区南门斜对面",
        320,
        55,
        ["适合家庭聚餐", "可订包间"],
        "买单满 200 减 20",
        "10:30–21:30",
        ["eatery-dishes-0", "eatery-dishes-2"],
        ["eatery-dishes-1", "eatery-dishes-3"],
        "湖北家常菜，武昌鱼、藕汤、粉蒸肉都拿手。",
    ),
    (
        "晴川老火锅",
        "food",
        "火锅",
        "晴川大道 88 号",
        "地铁站旁",
        650,
        78,
        ["夜宵", "牛油锅底"],
        "",
        "11:00–02:00",
        ["eatery-hotpot-0", "eatery-hotpot-1"],
        ["eatery-hotpot-2", "eatery-hotpot-3"],
        "重庆牛油锅底，毛肚鸭肠现切。",
    ),
    (
        "麦香烘焙坊",
        "food",
        "烘焙",
        "汉阳大道 202 号",
        "小区东门旁",
        40,
        25,
        ["可订生日蛋糕", "面包每天现烤"],
        "",
        "07:30–21:00",
        ["eatery-bakery-0", "eatery-bakery-2"],
        ["eatery-bakery-1", "eatery-bakery-3"],
        "动物奶油蛋糕，提前一天预订。",
    ),
    (
        "一口茶饮",
        "food",
        "奶茶",
        "汉阳大道 206 号",
        "小区东门旁",
        50,
        14,
        ["鲜果茶", "少糖可选"],
        "第二杯半价",
        "10:00–22:00",
        ["eatery-tea-0", "eatery-tea-2"],
        ["eatery-tea-1"],
        "鲜果现切，糖度可以选。",
    ),
    (
        "鲜多多生鲜",
        "fresh",
        "生鲜超市",
        "龟山北路 20 号",
        "菜场二楼",
        280,
        35,
        ["蔬菜每天到", "可送上门"],
        "满 39 送上门",
        "07:00–21:00",
        ["grocery-veg-0", "grocery-veg-2"],
        ["grocery-veg-1"],
        "蔬菜水果每天早上从批发市场进。",
    ),
    (
        "阿强水果店",
        "fresh",
        "水果",
        "汉阳大道 222 号",
        "东门往北 50 米",
        90,
        30,
        ["称足", "坏果包换"],
        "",
        "08:00–22:30",
        ["grocery-fruit-0", "grocery-fruit-2"],
        ["grocery-fruit-1", "grocery-fruit-3"],
        "当季水果，可以先尝再买。",
    ),
    (
        "龟山菜场肉铺",
        "fresh",
        "肉铺",
        "龟山北路 18 号",
        "菜场一楼",
        260,
        40,
        ["现切", "可代剁"],
        "",
        "06:00–18:00",
        ["grocery-veg-3"],
        [],
        "每天新鲜猪肉，排骨可以帮忙剁好。",
    ),
    (
        "邻家便利店",
        "market",
        "便利店",
        "小区东门门面 3 号",
        "东门左手边",
        20,
        15,
        ["24 小时", "可代收快递"],
        "",
        "全天",
        ["grocery-store-0", "grocery-store-2"],
        [],
        "日用品、零食饮料，夜里也开。",
    ),
    (
        "惠邻社区超市",
        "market",
        "超市",
        "汉阳大道 260 号",
        "东门往北 300 米",
        300,
        60,
        ["米面粮油", "满 88 送上门"],
        "满 88 送上门",
        "08:00–22:00",
        ["grocery-market-0", "grocery-market-2"],
        ["grocery-market-1"],
        "米面粮油、日用百货都有。",
    ),
    (
        "净衣坊洗衣",
        "laundry",
        "干洗",
        "汉阳大道 212 号",
        "东门往北 80 米",
        80,
        30,
        ["可上门取送", "羽绒服清洗"],
        "洗 3 件送 1 件",
        "08:30–20:30",
        ["service-laundry-0", "service-laundry-2"],
        [],
        "干洗、水洗、皮衣护理。",
    ),
    (
        "巧手改衣",
        "laundry",
        "改衣",
        "龟山北路 8 号",
        "南门往西 100 米",
        240,
        15,
        ["当天取", "改裤脚"],
        "",
        "09:00–19:00",
        ["service-laundry-3"],
        [],
        "改裤脚、换拉链、缝补都做。",
    ),
    (
        "安心家政",
        "clean",
        "保洁",
        "汉阳大道 300 号 2 楼",
        "东门往北 400 米",
        420,
        150,
        ["持证上岗", "开荒保洁"],
        "新客首单减 30",
        "08:00–20:00",
        ["service2-cleaning-0", "service2-cleaning-2"],
        ["service2-cleaning-1"],
        "日常保洁、深度保洁、家电清洗。",
    ),
    (
        "老周家电维修",
        "repair",
        "家电维修",
        "龟山北路 30 号",
        "南门往西 200 米",
        300,
        80,
        ["可上门", "修不好不收钱"],
        "",
        "08:00–19:00",
        ["service2-appliance-0", "service2-appliance-2"],
        ["service2-appliance-1"],
        "洗衣机、空调、热水器维修。",
    ),
    (
        "张师傅修鞋配钥匙",
        "repair",
        "修鞋配钥匙",
        "小区东门旁报亭",
        "东门右手边",
        30,
        10,
        ["老式钥匙也能配", "修鞋"],
        "",
        "08:00–18:00",
        ["service-keys-0", "service-keys-2"],
        [],
        "配钥匙、修鞋、换表带。",
    ),
    (
        "小林理发",
        "hair",
        "理发",
        "汉阳大道 226 号",
        "东门往北 120 米",
        130,
        25,
        ["老人理发 15 元", "不推销办卡"],
        "",
        "09:00–21:00",
        ["service-barber-0", "service-barber-2"],
        [],
        "男士理发、老人理发，可以上门给行动不便的老人理发。",
    ),
    (
        "康宁社区药房",
        "pharmacy",
        "药房",
        "汉阳大道 214 号",
        "东门往北 70 米",
        70,
        45,
        ["医保可用", "可量血压"],
        "",
        "08:00–22:00",
        ["service-pharmacy-0", "service-pharmacy-2"],
        [],
        "常用药、慢病药，药师在店，可免费量血压。",
    ),
    (
        "毛孩子宠物美容",
        "pet",
        "宠物美容",
        "龟山北路 42 号",
        "南门往东 150 米",
        350,
        88,
        ["洗澡不打药", "可接送"],
        "洗澡满 3 次送 1 次",
        "09:30–20:00",
        ["service2-grooming-0", "service2-grooming-2"],
        ["service2-grooming-1"],
        "洗澡、美容、驱虫。",
    ),
    (
        "汪喵宠物用品",
        "pet",
        "宠物用品",
        "龟山北路 44 号",
        "南门往东 160 米",
        360,
        60,
        ["猫粮狗粮齐全", "可送上门"],
        "",
        "09:00–21:00",
        ["service2-petshop-0", "service2-petshop-2"],
        [],
        "主粮、零食、猫砂、玩具。",
    ),
]

# 按分类的评价句子：(星级, 文字)
REVIEWS = {
    "food": [
        (5, "分量足，老板实在，吃了好几年了。"),
        (5, "味道一直很稳定，早上排队也值得。"),
        (4, "好吃，就是高峰期要等一会儿，座位有点挤。"),
        (5, "干净卫生，老板人很好，带孩子来也放心。"),
        (4, "价格实惠，量大，比外卖强多了。"),
        (3, "味道还可以，今天稍微咸了点。"),
        (5, "家门口的宝藏店，外地朋友来都带他们来吃。"),
        (4, "出餐快，适合上班前过早。"),
        (2, "今天人太多，等了二十分钟，有点慢。"),
        (5, "老人也爱吃，软硬合适。"),
    ],
    "fresh": [
        (5, "菜很新鲜，老板会帮忙挑。"),
        (4, "价格公道，称足，偶尔会送根葱。"),
        (5, "送货上门很快，老人买菜方便多了。"),
        (3, "种类不算多，晚上去菜就不太新鲜了。"),
        (4, "水果甜，坏了一个老板二话不说就换了。"),
    ],
    "market": [
        (4, "东西齐全，家门口很方便。"),
        (5, "夜里买药买水都靠它，店员态度好。"),
        (3, "价格比大超市贵一点，图个方便。"),
        (4, "送货及时，米面油不用自己扛了。"),
    ],
    "laundry": [
        (5, "羽绒服洗得很干净，蓬松度也好。"),
        (4, "取送准时，价格合理。"),
        (3, "洗得干净，就是要等三天。"),
        (5, "裤脚改得很平整，当天就拿到了。"),
    ],
    "clean": [
        (5, "阿姨很细心，厨房油污都擦干净了。"),
        (4, "准时到，做事利落，下次还约。"),
        (3, "整体可以，卫生间角落没顾到。"),
    ],
    "repair": [
        (5, "师傅上门快，十分钟就查出毛病了，收费透明。"),
        (5, "老式钥匙别家配不了，这里一次配好。"),
        (4, "修得不错，就是要等配件两天。"),
        (4, "师傅讲得清楚，没乱换零件。"),
    ],
    "hair": [
        (5, "老人理发便宜，师傅耐心。"),
        (4, "剪得利落，不推销办卡，这点很好。"),
        (5, "师傅还上门给我爸理过发，太贴心了。"),
    ],
    "pharmacy": [
        (5, "药师很专业，会提醒怎么吃。"),
        (4, "医保能用，免费量血压很方便。"),
    ],
    "pet": [
        (5, "洗完香香的，狗狗不害怕这家。"),
        (4, "店员有耐心，会发洗澡过程的照片。"),
        (3, "价格偏贵一点，但服务还行。"),
        (5, "猫粮种类多，送货快。"),
    ],
}


def _photo(db: Session, name: str):
    path = DEMO_PHOTOS_DIR / f"{name}.jpg"
    return photos.from_bytes(db, nearby.SERVICE, path.read_bytes(), path.name, "system:seed")


def _paid_order(db: Session, shop: NearbyShop, who: Resident, fen: int, paid_at: datetime) -> NearbyOrder:
    """一笔已经付过款的买单（模拟支付），评价挂在它上面。"""
    order = NearbyOrder(
        shop_id=shop.id, resident_id=who.id, amount_fen=fen, status="paid", created_at=paid_at, paid_at=paid_at
    )
    db.add(order)
    db.flush()
    pay = PayOrder(
        no=f"P{paid_at:%Y%m%d}{secrets.token_hex(6).upper()}",
        biz="nearby",
        biz_id=order.id,
        subject=f"{shop.name} 买单",
        amount_fen=fen,
        channel="mock",
        status="paid",
        resident_id=who.id,
        created_at=paid_at,
        expires_at=paid_at + timedelta(minutes=30),
        paid_at=paid_at,
    )
    db.add(pay)
    db.flush()
    db.add(
        PayTxn(
            order_id=pay.id,
            channel="mock",
            channel_txn_id=f"MOCK{secrets.token_hex(8).upper()}",
            amount_fen=fen,
            raw={"seed": True},
        )
    )
    order.pay_no = pay.no
    return order


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    residents = db.scalars(select(Resident).order_by(Resident.id)).all()
    if len(residents) < 12:
        return
    me, others = residents[0], residents[1:]
    stores = {s.name: s for s in db.scalars(select(MerchantStore))}
    with_photos = has_demo_photos(DEMO_PHOTOS_DIR)
    for name, cat, sub, addr, landmark, dist, avg, tags, deal, hours, shop_photos, review_photos, intro in SHOPS:
        store = stores.get(name)
        shop = NearbyShop(
            store_id=store.id if store and store.merchant.status == "approved" else None,
            name=name,
            category=cat,
            sub=sub,
            address=addr,
            landmark=landmark,
            distance_m=dist,
            phone=f"027-8{rng.randint(1000000, 9999999)}",
            hours=hours,
            avg_fen=avg * 100,
            tags=tags,
            deal=deal,
            intro=intro,
            created_at=now - timedelta(days=60),
        )
        db.add(shop)
        db.flush()
        if with_photos:
            shots = [_photo(db, n) for n in shop_photos]
            shop.photo_ids = [p.large.id for p in shots]
            shop.thumb_ids = [p.thumb.id for p in shots]
        pool = REVIEWS[cat]
        count = rng.randint(3, 14) if cat == "food" else rng.randint(2, 7)
        for k in range(count):
            rating, text = pool[k % len(pool)] if k < len(pool) else rng.choice(pool)
            who = rng.choice(others)
            paid_at = now - timedelta(days=rng.randint(1, 25), hours=rng.randint(0, 12))
            fen = max(100, int(avg * 100 * rng.uniform(0.8, 2.5)) // 10 * 10)
            order = _paid_order(db, shop, who, fen, paid_at)
            pics = []
            if with_photos and review_photos and rng.random() < 0.45:
                pics = [_photo(db, rng.choice(review_photos))]
            db.add(
                NearbyReview(
                    shop_id=shop.id,
                    order_id=order.id,
                    resident_id=who.id,
                    rating=rating,
                    body=text,
                    photo_ids=[p.large.id for p in pics],
                    thumb_ids=[p.thumb.id for p in pics],
                    created_at=paid_at + timedelta(hours=rng.randint(1, 30)),
                )
            )
        db.flush()
        nearby.recount(db, shop)
        if name == "汉阳李记热干面":
            _paid_order(db, shop, me, 1600, now - timedelta(days=1, hours=2))
    db.flush()


def main() -> None:
    """已有库（测试服务器）补灌邻里社区和附近商圈的演示数据：`python -m app.seed.nearby`。两边都没数据时才灌。"""
    from sqlalchemy import func

    from ..db import SessionLocal
    from ..models.community import CommunityPost
    from ..schema import ensure_up_to_date
    from ..timeutil import utcnow
    from . import SEED, community

    ensure_up_to_date()
    with SessionLocal() as db:
        if db.scalar(select(func.count()).select_from(CommunityPost)) or db.scalar(
            select(func.count()).select_from(NearbyShop)
        ):
            print("已有邻里社区或附近商圈数据，不重复灌")
            return
        now = utcnow()
        print(f"照片目录 {DEMO_PHOTOS_DIR}：{'有' if has_demo_photos(DEMO_PHOTOS_DIR) else '没有，不带照片'}")
        community.seed(db, random.Random(f"{SEED}:community"), now)
        db.flush()
        seed(db, random.Random(f"{SEED}:nearby"), now)
        db.commit()
        posts = db.scalar(select(func.count()).select_from(CommunityPost))
        shops = db.scalar(select(func.count()).select_from(NearbyShop))
        reviews = db.scalar(select(func.count()).select_from(NearbyReview))
        print(f"灌好了：帖子和求助 {posts} 条，店铺 {shops} 家，评价 {reviews} 条")


if __name__ == "__main__":
    main()
