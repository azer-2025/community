"""社区优选演示数据（A，D-146）：十来样每日优选（每样都有产地溯源）、元旦 / 春节 / 元宵礼盒，
邻居们在现在这一批里订的单（「已订几份」有数），演示居民几单不同状态的订单，五个拼团接龙（接龙中、已成团、未成团、我发起的）。

商品由社区运营后台上架（待做），这里的商品、产地、基地和检测报告都是演示用的，不是真的。
测试服务器的库已经有数据、seed 只在空库跑，所以另有 backfill(db)：没有商品就整套补上；有了就只把「现在这一批」的邻居订单、
还没截止的接龙补到现在（已经有就跳过），可以反复跑。
"""

import random
from datetime import date, datetime, time, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.houses import Building, House, Resident
from ..models.select import SelectGroup, SelectJoin, SelectOrder, SelectOrigin, SelectProduct
from ..rules import select as rules
from ..services.select import CN_OFFSET, address_of, batch
from ..timeutil import cn_date, cn_iso, utcnow

REQUIRES = ("houses", "community")
DEMO_BUILDING = "1栋"  # 和 routers/dev_demo.py 的演示楼一致
SEED = "20261109:select"

# 每日优选：(名字, emoji, 底色, 分类, 规格, 价钱, 原价, 每批限量, 介绍,
#            产地, 基地, 农户, 几天前采摘/出厂, 怎么来的（采摘/出厂/屠宰/收获）, 一句话故事)
DAILY = [
    (
        "本地上海青",
        "🥬",
        "#34c759",
        "veg",
        "约 500g / 份",
        2.98,
        4.5,
        80,
        "早上五点地里现割，叶子嫩、梗子脆，清炒、下面都好吃。",
        "湖北 武汉 蔡甸",
        "蔡甸区绿丰蔬菜种植合作社",
        "李师傅",
        1,
        "采摘",
        "合作社在蔡甸种了二十多年菜，离小区四十分钟车程。",
    ),
    (
        "沙瓤西红柿",
        "🍅",
        "#ff3b30",
        "veg",
        "约 1kg / 份",
        6.8,
        9.9,
        60,
        "自然转红再摘，沙瓤多汁，生吃有老味道。",
        "湖北 武汉 黄陂",
        "黄陂区木兰番茄种植基地",
        "陈大姐",
        1,
        "采摘",
        "大棚番茄，不催熟，转红七八成就摘。",
    ),
    (
        "恩施高山土豆",
        "🥔",
        "#c8902e",
        "veg",
        "约 2.5kg / 份",
        7.9,
        11,
        50,
        "高山沙土里长的，粉糯，炖牛肉、做土豆丝都行。",
        "湖北 恩施",
        "恩施高山蔬菜合作社",
        "向大哥",
        4,
        "收获",
        "海拔一千二百米的坡地，昼夜温差大，淀粉足。",
    ),
    (
        "秭归脐橙",
        "🍊",
        "#ff9500",
        "fruit",
        "约 2.5kg / 份（8～10 个）",
        19.9,
        29.9,
        60,
        "皮薄好剥，酸甜适中，一份够一家人吃三四天。",
        "湖北 宜昌 秭归",
        "秭归县九畹溪脐橙园",
        "郑叔",
        3,
        "采摘",
        "长江边上的橙子园，果子挂树上自然成熟。",
    ),
    (
        "洛川苹果",
        "🍎",
        "#ff2d55",
        "fruit",
        "约 2.5kg / 份（8 个左右）",
        22.8,
        32,
        40,
        "脆甜多汁，个头均匀，放冰箱能存两周。",
        "陕西 延安 洛川",
        "洛川县塬上苹果合作社",
        "王师傅",
        5,
        "采摘",
        "黄土塬上的苹果，套袋种植，果面干净。",
    ),
    (
        "土猪前腿肉",
        "🥩",
        "#e5484d",
        "meat",
        "约 500g / 份",
        15.8,
        19.9,
        40,
        "肥瘦三七开，包饺子、炒肉片都合适，当天分割冷链到站。",
        "湖北 孝感",
        "孝感生态养殖场",
        "刘场长",
        1,
        "屠宰",
        "粮食喂养一年出栏，定点屠宰，有检疫合格证。",
    ),
    (
        "散养土鸡",
        "🍗",
        "#f2994a",
        "meat",
        "一只 约 1.5kg（已处理干净）",
        49,
        68,
        20,
        "山林散养 300 天以上，炖汤香，已经宰杀处理好。",
        "湖北 黄冈 罗田",
        "罗田县山林土鸡养殖户",
        "汪大哥",
        1,
        "屠宰",
        "鸡在板栗林里跑着长大，吃虫子和玉米。",
    ),
    (
        "土鸡蛋",
        "🥚",
        "#d4a373",
        "egg_milk",
        "30 枚 / 盒",
        26.8,
        35,
        50,
        "蛋黄颜色深，打出来立得住，蒸蛋羹特别嫩。",
        "湖北 黄冈 罗田",
        "罗田县山林土鸡养殖户",
        "汪大哥",
        2,
        "收集",
        "和土鸡同一家，每天早上捡蛋。",
    ),
    (
        "本地鲜牛奶",
        "🥛",
        "#5ac8fa",
        "egg_milk",
        "950ml / 瓶",
        12.9,
        15.8,
        60,
        "巴氏杀菌，要冷藏，开封后两天内喝完。",
        "湖北 武汉 江夏",
        "江夏区牧场奶站",
        "周场长",
        1,
        "出厂",
        "牧场早上挤的奶，当天杀菌灌装，冷链送到站。",
    ),
    (
        "东北大米",
        "🍚",
        "#b08968",
        "grain_oil",
        "5kg / 袋",
        49.9,
        65,
        30,
        "今年新米，煮饭有米香，真空包装好存放。",
        "黑龙江 五常",
        "五常市稻花香种植合作社",
        "张大哥",
        30,
        "收获",
        "十月刚收的新稻，现碾现装。",
    ),
    (
        "压榨花生油",
        "🥜",
        "#e2b33c",
        "grain_oil",
        "5L / 桶",
        69.9,
        89,
        20,
        "物理压榨，花生香味足，炒菜不起沫。",
        "山东 临沂",
        "临沂市花生油加工厂",
        "",
        12,
        "出厂",
        "用当季新花生压榨，过滤后灌装。",
    ),
]

# 节日礼盒：(名字, emoji, 底色, 节日, 规格, 价钱, 原价, 一共多少盒, 介绍, 礼盒里有什么, 预订截止（北京时间）, 哪天到, 产地)
GIFTS = [
    (
        "元旦鲜果礼盒",
        "🧺",
        "#ff9500",
        "newyear",
        "约 4kg / 盒",
        98,
        128,
        60,
        "跨年走亲戚送长辈，五种当季水果装一盒。",
        ["秭归脐橙 6 个", "洛川苹果 4 个", "阳光玫瑰葡萄 1 串", "砂糖橘 1 斤", "猕猴桃 6 个"],
        date(2026, 12, 28),
        date(2026, 12, 30),
        None,
    ),
    (
        "元旦坚果零食盒",
        "🥜",
        "#c8902e",
        "newyear",
        "8 罐 / 盒",
        88,
        118,
        50,
        "一家人守岁看电视的零嘴，罐装好分。",
        ["碧根果", "夏威夷果", "巴旦木", "腰果", "开心果", "核桃仁", "蔓越莓干", "黄桃干"],
        date(2026, 12, 28),
        date(2026, 12, 30),
        None,
    ),
    (
        "春节湖北年货大礼包",
        "🧧",
        "#e5484d",
        "spring",
        "约 6kg / 箱",
        268,
        338,
        80,
        "过年待客、带回老家都体面，都是湖北本地年货。",
        ["孝感麻糖 2 盒", "洪湖莲藕 2kg", "腊鱼 1 条", "腊肉 1kg", "香肠 500g", "糍粑 1kg", "米酒 2 瓶"],
        date(2027, 1, 30),
        date(2027, 2, 2),
        ("湖北 孝感、洪湖", "孝感、洪湖几家老字号年货作坊", "出厂"),
    ),
    (
        "春节腊味礼盒",
        "🥓",
        "#b5462f",
        "spring",
        "约 2.5kg / 盒",
        168,
        218,
        60,
        "冬至后熏的腊货，自家吃、送人都好。",
        ["腊肉 1kg", "腊肠 500g", "腊鱼 500g", "腊鸭 半只"],
        date(2027, 1, 30),
        date(2027, 2, 2),
        None,
    ),
    (
        "元宵汤圆礼盒",
        "🍡",
        "#af52de",
        "lantern",
        "4 种口味 / 盒",
        58,
        78,
        40,
        "黑芝麻、花生、豆沙、桂花四种馅，正月十五一家人吃。",
        ["黑芝麻汤圆 500g", "花生汤圆 500g", "豆沙汤圆 500g", "桂花酒酿 1 罐"],
        date(2027, 2, 15),
        date(2027, 2, 18),
        None,
    ),
]

CHECKS = {
    "veg": [("农药残留（有机磷、氨基甲酸酯类）", "未检出"), ("重金属（铅、镉）", "合格"), ("亚硝酸盐", "合格")],
    "fruit": [("农药残留（有机磷、氨基甲酸酯类）", "未检出"), ("重金属（铅、镉）", "合格"), ("甜度", "13% 以上")],
    "meat": [("瘦肉精（克伦特罗、莱克多巴胺）", "未检出"), ("兽药残留", "合格"), ("动物检疫", "检疫合格")],
    "egg_milk": [("兽药残留", "合格"), ("沙门氏菌", "未检出"), ("菌落总数", "合格")],
    "grain_oil": [("黄曲霉毒素 B1", "合格"), ("重金属（铅、镉）", "合格"), ("酸价、过氧化值", "合格")],
    "gift": [("食品添加剂", "合格"), ("菌落总数", "合格"), ("亚硝酸盐", "合格")],
}
LAB = "区农产品质量检测站"
VERDICT = "抽检合格，可以放心吃"

# 拼团接龙：(标题, emoji, 一份多少钱, 单位, 成团人数, 几小时后截止（负数是已截止）, 说明, 几个人接了, 演示居民接几份（0 不接）, 演示居民发起)
GROUPS = [
    (
        "阳澄湖大闸蟹 10 人成团",
        "🦀",
        68,
        "对",
        10,
        50,
        "公蟹 4 两、母蟹 3 两一对。朋友在阳澄湖的养殖场，周六统一冷链发到小区，到了在 3 栋楼下分。",
        7,
        0,
        False,
    ),
    (
        "赣南脐橙 一箱 10 斤",
        "🍊",
        45,
        "箱",
        15,
        26,
        "老家亲戚果园直发，不打蜡，坏果包赔。到了放东门服务站，自己去拿。",
        16,
        1,
        False,
    ),
    (
        "6 栋王阿姨手工荠菜饺子",
        "🥟",
        35,
        "袋",
        5,
        70,
        "50 个一袋，荠菜猪肉馅，现包现冻。周日下午 6 栋 1 单元门口取。",
        3,
        2,
        False,
    ),
    ("罗田板栗 5 斤装", "🌰", 40, "袋", 8, -20, "新鲜板栗，糖炒、烧鸡都好。", 5, 0, False),
    (
        "神农架土蜂蜜",
        "🍯",
        58,
        "斤",
        6,
        96,
        "山里亲戚自家养的蜂，一斤一瓶，玻璃瓶装。凑够 6 位就让他发过来。",
        2,
        1,
        True,
    ),
]


def _demo(db: Session) -> Resident | None:
    return db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()


def _cn_at(day: date, hour: int, minute: int = 0) -> datetime:
    """北京时间某天几点 → 库里存的 UTC。"""
    return datetime.combine(day, time(hour, minute)) - CN_OFFSET


def _steps(made: datetime, arrive: date, kind: str) -> list[dict]:
    """溯源时间轴：采摘 → 预冷打包 → 冷链发车 → 到站 → 上架。"""
    rows = [
        (kind, made, f"{kind}后挑拣分级"),
        ("预冷打包", made + timedelta(hours=3), "进冷库预冷，按份称重打包"),
        ("冷链发车", made + timedelta(hours=8), "冷藏车全程 0～4℃"),
        ("到站", _cn_at(arrive, 6, 30), f"到{rules.PICKUP_POINT}，验货入库"),
        ("上架", _cn_at(arrive, 8), "抽检合格，上架开卖"),
    ]
    return [{"step": s, "at": cn_iso(at), "text": t} for s, at, t in rows]


def _origin(
    p: SelectProduct,
    category: str,
    place: str,
    farm: str,
    farmer: str,
    story: str,
    kind: str,
    days: int,
    now: datetime,
    k: int,
) -> SelectOrigin:
    today = cn_date(now)
    made_day = today - timedelta(days=days)
    made = _cn_at(made_day, 5)
    arrive = min(made_day + timedelta(days=1), today)
    return SelectOrigin(
        product_id=p.id,
        place=place,
        farm=farm,
        farmer=farmer,
        story=story,
        made_kind=kind,
        made_on=made_day,
        lab=LAB,
        report_no=f"JC{arrive:%Y%m%d}-{k + 1:04d}",
        checks=[{"item": a, "result": b} for a, b in CHECKS[category]],
        verdict=VERDICT,
        steps=_steps(made, arrive, kind),
    )


def _products(db: Session, now: datetime) -> list[SelectProduct]:
    out = []
    for k, (
        name,
        emo,
        color,
        cat,
        spec,
        price,
        orig,
        stock,
        intro,
        place,
        farm,
        farmer,
        days,
        kind,
        story,
    ) in enumerate(DAILY):
        p = SelectProduct(
            kind="daily",
            name=name,
            emoji=emo,
            color=color,
            category=cat,
            spec=spec,
            intro=intro,
            contents=[],
            price_fen=round(price * 100),
            orig_fen=round(orig * 100),
            stock=stock,
            ways=["pickup"],
            sort=k * 10,
            created_at=now - timedelta(days=20),
        )
        db.add(p)
        db.flush()
        db.add(_origin(p, cat, place, farm, farmer, story, kind, days, now, k))
        out.append(p)
    for k, (name, emo, color, fest, spec, price, orig, stock, intro, contents, cutoff, ship, origin) in enumerate(
        GIFTS
    ):
        p = SelectProduct(
            kind="gift",
            name=name,
            emoji=emo,
            color=color,
            festival=fest,
            spec=spec,
            intro=intro,
            contents=contents,
            price_fen=price * 100,
            orig_fen=orig * 100,
            stock=stock,
            ways=["pickup", "delivery"],
            cutoff_at=_cn_at(cutoff, 22),
            ship_on=ship,
            sort=k * 10,
            created_at=now - timedelta(days=5),
        )
        db.add(p)
        db.flush()
        if origin:
            place, farm, kind = origin
            db.add(_origin(p, "gift", place, farm, "", "几家作坊的年货按老做法做，统一装箱。", kind, 6, now, 50 + k))
        out.append(p)
    db.flush()
    return out


def _neighbors(db: Session, demo: Resident) -> list[Resident]:
    rows = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()
    return [r for r in rows if r.house_id != demo.house_id]


def _batch_orders(
    db: Session, rng: random.Random, now: datetime, demo: Resident, products: list[SelectProduct]
) -> None:
    """现在这一批里邻居们订的单：每样 2～12 单，一单 1～3 份，不超过限量的一半。"""
    cutoff, pickup = batch(now)
    others = _neighbors(db, demo)
    for p in products:
        if p.kind != "daily":
            continue
        left = p.stock // 2
        for who in rng.sample(others, min(len(others), rng.randint(2, 12))):
            qty = min(rng.randint(1, 3), left)
            if qty <= 0:
                break
            left -= qty
            when = min(now, cutoff - timedelta(hours=24) + timedelta(minutes=rng.randint(0, 24 * 60)))
            db.add(
                SelectOrder(
                    resident_id=who.id,
                    product_id=p.id,
                    qty=qty,
                    price_fen=p.price_fen,
                    way="pickup",
                    place=rules.PICKUP_POINT,
                    cutoff_at=cutoff,
                    pickup_on=pickup,
                    status="booked",
                    created_at=when,
                    updated_at=when,
                )
            )
    db.flush()


def _demo_orders(db: Session, now: datetime, demo: Resident, products: list[SelectProduct]) -> None:
    """演示居民的订单：这一批已预订两单（能取消）、今天已到站可取一单、以前已取两单、取消过一单、一个春节礼盒送上门。"""
    by = {p.name: p for p in products}
    cutoff, pickup = batch(now)
    today = cn_date(now)

    def add(
        name: str, qty: int, status: str, pickup_on: date, way: str = "pickup", cut: datetime | None = None
    ) -> None:
        p = by[name]
        cut = cut or _cn_at(pickup_on - timedelta(days=1), rules.CUTOFF_HOUR)
        when = min(now - timedelta(minutes=20), cut - timedelta(hours=5))
        db.add(
            SelectOrder(
                resident_id=demo.id,
                product_id=p.id,
                qty=qty,
                price_fen=p.price_fen,
                way=way,
                place=address_of(demo) if way == "delivery" else rules.PICKUP_POINT,
                cutoff_at=cut,
                pickup_on=pickup_on,
                status=status,
                created_at=when,
                updated_at=now if status != "booked" else when,
            )
        )

    add("本地上海青", 2, "booked", pickup, cut=cutoff)
    add("土鸡蛋", 1, "booked", pickup, cut=cutoff)
    add("本地鲜牛奶", 2, "arrived", today)
    add("东北大米", 1, "picked", today - timedelta(days=3))
    add("秭归脐橙", 1, "picked", today - timedelta(days=5))
    add("散养土鸡", 1, "cancelled", today - timedelta(days=4))
    gift = by["春节湖北年货大礼包"]
    add(gift.name, 1, "booked", gift.ship_on, way="delivery", cut=gift.cutoff_at)
    db.flush()


def _groups(db: Session, rng: random.Random, now: datetime, demo: Resident, only_live: bool) -> None:
    others = _neighbors(db, demo)
    for title, emo, price, unit, target, hours, intro, joined, my_qty, mine in GROUPS:
        if only_live and hours < 0:
            continue
        deadline = now + timedelta(hours=hours)
        created = min(deadline, now) - timedelta(hours=rng.randint(20, 40))
        people = rng.sample(others, joined)
        starter = demo if mine else people[0]
        g = SelectGroup(
            resident_id=starter.id,
            title=title,
            emoji=emo,
            price_fen=price * 100,
            unit=unit,
            target=target,
            deadline=deadline,
            intro=intro,
            created_at=created,
        )
        db.add(g)
        db.flush()
        line = [starter] + [r for r in people if r.id != starter.id][: joined - 1]
        if my_qty and not mine:
            line = [*line[: max(1, len(line) - 1)], demo]  # 演示居民接在后面
        span = max(min(deadline, now) - created, timedelta(minutes=30))
        for i, who in enumerate(line):
            at = created + span * (i / (len(line) + 1))
            qty = my_qty if who.id == demo.id else rng.choice((1, 1, 1, 2, 2, 3))
            db.add(SelectJoin(group_id=g.id, resident_id=who.id, qty=qty, created_at=at))
    db.flush()


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    demo = _demo(db)
    if demo is None or len(_neighbors(db, demo)) < 20:
        return
    products = _products(db, now)
    _batch_orders(db, rng, now, demo, products)
    _demo_orders(db, now, demo, products)
    _groups(db, rng, now, demo, only_live=False)


def backfill(db: Session, now: datetime | None = None) -> str:
    """在已有数据的库上补社区优选演示数据，返回做了什么。可以反复跑：
    没有商品就整套补上；有商品就只补「现在这一批」的邻居订单和还没截止的接龙（已经有就跳过）。"""
    now = now or utcnow()
    rng = random.Random(f"{SEED}:{now:%Y%m%d%H}")
    demo = _demo(db)
    if demo is None:
        return "没有演示居民（1栋），跳过"
    if not db.scalar(select(func.count()).select_from(SelectProduct)):
        seed(db, rng, now)
        db.commit()
        return "整套补上了"
    done = []
    _, pickup = batch(now)
    has_batch = db.scalar(
        select(func.count())
        .select_from(SelectOrder)
        .where(SelectOrder.pickup_on == pickup, SelectOrder.resident_id != demo.id)
    )
    if not has_batch:
        _batch_orders(db, rng, now, demo, list(db.scalars(select(SelectProduct).where(SelectProduct.kind == "daily"))))
        done.append("这一批邻居订单")
    if not db.scalar(select(func.count()).select_from(SelectGroup).where(SelectGroup.deadline > now)):
        _groups(db, rng, now, demo, only_live=True)
        done.append("接龙")
    db.commit()
    return f"补了{'、'.join(done)}" if done else "都有了，跳过"
