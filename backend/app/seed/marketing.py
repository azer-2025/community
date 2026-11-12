"""演示营销内容（B，D-216）：已通过的 5 家商户各几条发过、确认过、还在改的稿子；三成居民打开了「接收周边商户消息」，
最近发布的推送过；居民浏览、点击过一些。文案是照 agents/marketing-copy/prompt.md 手写的样稿，只用商品表里的价格，
不是模型生成的（演示库不调模型）。都是演示数据。"""

import random
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.marketing import MarketingContent, MarketingEvent, MarketingOptin, MarketingPush
from ..models.merchant import Merchant, MerchantUser
from ..models.shop import ShopProduct
from ..rules.marketing import PUSH_PER_WEEK
from ..services.marketing import check, shape, week_start
from ..timeutil import CN

REQUIRES = ("merchant", "shop", "houses")

# 商户名 → [(渠道, 状态, 几天前, 用到的商品, 正文)]
POSTS = {
    "老街坊早餐铺": [
        (
            "moments",
            "published",
            1,
            ("热干面", "豆皮"),
            "老街坊早餐铺每天早上 6 点开门。\n热干面 7 元一碗，豆皮 8 元一份。\n在周边好店下单，到店报号就能取，不用排队。",
        ),
        (
            "xhs",
            "published",
            4,
            ("热干面", "蛋酒"),
            "标题：社区东门对面的早餐铺 ☀️\n"
            "我们店在汉阳澍社区东门对面，每天早上 6 点开门，到下午 1 点。\n\n"
            "这次想推荐的是热干面和蛋酒。热干面 7 元一碗，蛋酒 5 元一碗，早上来一套刚好。\n\n"
            "赶时间的街坊可以在居民端「周边好店」先下单，到了报取货号，拿了就走。\n\n"
            "#汉阳早餐 #热干面 #社区小店",
        ),
        (
            "douyin",
            "draft",
            0,
            ("热干面",),
            "1｜3秒｜锅里烫面的特写｜早上 6 点，热干面开卖\n"
            "2｜5秒｜面捞进碗里、淋芝麻酱｜7 块钱一碗\n"
            "3｜5秒｜柜台上摆好的豆皮｜豆皮 8 块一份\n"
            "4｜4秒｜店门口招牌｜东门对面，周边好店能下单\n"
            "建议配乐：轻快",
        ),
    ],
    "鲜多多生鲜": [
        (
            "moments",
            "published",
            2,
            ("洪湖莲藕",),
            "鲜多多这周到了洪湖莲藕。\n9.9 元一斤，东门店、南门店都有。\n周边好店能下单，满了送货上门。",
        ),
        (
            "moments",
            "confirmed",
            0,
            ("土鸡蛋（10 个）",),
            "土鸡蛋到货了，15 元 10 个。\n东门店有，周边好店下单可以送上门。",
        ),
        (
            "xhs",
            "withdrawn",
            9,
            ("砂糖橘",),
            "标题：南门店的砂糖橘\n砂糖橘 5 元一斤，在南门店。\n\n#砂糖橘 #汉阳水果 #社区生鲜",
        ),
    ],
    "小林理发": [
        (
            "moments",
            "published",
            3,
            ("学生剪发",),
            "小林理发 11 月学生剪发 15 元，带学生证。\n每天 9 点到晚上 9 点，北门 8 号商铺。",
        ),
        ("moments", "draft", 0, ("男士剪发",), "男士剪发 25 元，〔待补：这次的活动时间〕。\n店在北门 8 号商铺。"),
    ],
    "好邻居便利店": [
        (
            "moments",
            "published",
            0,
            ("纯牛奶 250ml", "面包"),
            "好邻居便利店早上 7 点开门。\n纯牛奶 3.5 元一盒，面包 6 元一个，上班路上顺手带。\n2 栋底商，周边好店能下单。",
        ),
        (
            "douyin",
            "published",
            5,
            ("矿泉水 550ml", "方便面"),
            "1｜3秒｜便利店门口亮灯｜晚上 11 点前都开着\n"
            "2｜4秒｜货架上的矿泉水｜矿泉水 2 块一瓶\n"
            "3｜4秒｜方便面货架｜方便面 4.5 块\n"
            "4｜5秒｜收银台｜周边好店下单，送到楼下\n"
            "5｜4秒｜2 栋底商门口｜2 栋底商，好邻居便利店\n"
            "建议配乐：轻快",
        ),
    ],
    "周记卤味": [
        (
            "moments",
            "published",
            1,
            ("卤鸭脖", "卤藕片"),
            "周记卤味上午 10 点开门。\n卤鸭脖 38 元一斤，卤藕片 16 元一斤。\n西门 3 号商铺，周边好店能下单。",
        ),
        (
            "xhs",
            "draft",
            0,
            ("卤鸭翅",),
            "标题：西门的卤味店 \n卤鸭翅 42 元一斤，全城最好吃。\n\n#汉阳卤味 #鸭翅 #社区小店",
        ),
    ],
}


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    owners = {u.merchant_id: u for u in db.scalars(select(MerchantUser).where(MerchantUser.role == "owner"))}
    residents = list(db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)))
    opted = [r for r in residents if rng.random() < 0.3]
    received: dict[tuple, int] = {}  # (房屋, 那周周一) → 收了几条，照规则不超过 PUSH_PER_WEEK
    db.add_all(MarketingOptin(resident_id=r.id, created_at=now - timedelta(days=10)) for r in opted)
    for name, posts in POSTS.items():
        m = db.scalar(select(Merchant).where(Merchant.name == name))
        owner = owners[m.id]
        goods = {
            p.name: p for p in db.scalars(select(ShopProduct).where(ShopProduct.store_id.in_([s.id for s in m.stores])))
        }
        for channel, status, days, names, body in posts:
            at = now - timedelta(days=days, hours=rng.randint(1, 6))
            c = MarketingContent(
                merchant_id=m.id,
                channel=channel,
                body=body,
                product_ids=[goods[n].id for n in names],
                brief={"tone": "亲切", "promo": "", "points": ""},
                flagged=check(body),
                status=status,
                created_by=owner.id,
                created_at=at,
                **{k: v for k, v in shape(channel, body).items() if k in ("title", "tags", "shots")},
            )
            if status != "draft":
                c.confirmed_by, c.confirmed_at = owner.id, at + timedelta(minutes=20)
            if status in ("published", "withdrawn"):
                c.published_at = at + timedelta(minutes=25)
            if status == "withdrawn":
                c.withdrawn_at = at + timedelta(days=3)
            db.add(c)
            db.flush()
            if status == "published":
                _reach(db, rng, c, residents, opted, received, days, now)


def _reach(db, rng, c: MarketingContent, residents, opted, received, days: int, now: datetime) -> None:
    """发布 3 天以内的推送过（每户每周收满 2 条的不再推）；居民浏览、点击过一些（点击的一定浏览过）。"""
    if days <= 3 and opted:
        c.pushed_at = c.published_at + timedelta(minutes=5)
        week = week_start(c.pushed_at.replace(tzinfo=UTC).astimezone(CN).date())
        full = {h for (h, w), n in received.items() if w == week and n >= PUSH_PER_WEEK}
        for h in {r.house_id for r in opted} - full:
            received[(h, week)] = received.get((h, week), 0) + 1
        for r in opted:
            if r.house_id in full:
                continue
            opened = c.pushed_at + timedelta(hours=rng.uniform(0.2, 20)) if rng.random() < 0.35 else None
            db.add(
                MarketingPush(
                    content_id=c.id,
                    resident_id=r.id,
                    house_id=r.house_id,
                    created_at=c.pushed_at,
                    opened_at=opened if opened and opened < now else None,
                )
            )
    for r in rng.sample(residents, k=min(len(residents), rng.randint(15, 40))):
        when = c.published_at + timedelta(hours=rng.uniform(0.5, 24 * max(1, days)))
        if when >= now:
            continue
        day = when.replace(tzinfo=UTC).astimezone(CN).date()
        db.add(MarketingEvent(content_id=c.id, resident_id=r.id, kind="view", day=day, created_at=when))
        if rng.random() < 0.3:
            db.add(MarketingEvent(content_id=c.id, resident_id=r.id, kind="click", day=day, created_at=when))
