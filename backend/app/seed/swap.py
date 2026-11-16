"""邻里闲置演示数据（A，D-132）：小区里十来件闲置（有免费送的、已约好的、已出的），演示居民自己发了两件
（一件有邻居想要、一件已出），也点过别人的「我想要」。

每件一张照片（AI 生成的随手拍，DEMO_PHOTOS_DIR 里 idle-*.jpg，不进仓库，见 docs/deploy.md）：要写对象存储，
和邻里社区一样只在测试服务器（有 DEMO_PHOTOS_DIR）带图；本地、CI 没有存储，不带图（居民端按分类显示图标）。
识图估价要真拍照试。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DEMO_PHOTOS_DIR, has_demo_photos
from ..models.houses import Building, House, Resident
from ..models.swap import SwapItem, SwapPhoto, SwapWant
from ..services import photos
from ..services.swap import SERVICE

REQUIRES = ("houses",)
DEMO_BUILDING = "1栋"  # 和 routers/dev_demo.py 的演示楼一致

# (标题, 描述, 分类, 成色, 价钱元, 自提地点, 几小时前)；照片按顺序对 PHOTOS
ITEMS = [
    ("宝宝餐椅 可折叠", "孩子大了用不上，可调三档高度，餐盘可拆洗，无破损。", "baby", "good", 60, "3栋楼下", 5),
    (
        "九成新电饭煲 4L",
        "美的电饭煲，搬家多出来一个，功能都好用，内胆无划痕。",
        "appliance",
        "like_new",
        80,
        "5栋大堂",
        20,
    ),
    (
        "小学一二年级绘本 20 本",
        "孩子看完的绘本，有几本有铅笔印，免费送给需要的小朋友。",
        "books",
        "used",
        0,
        "2栋门口",
        30,
    ),
    ("儿童自行车 16 寸", "带辅助轮，适合 4～7 岁，轮胎气足，车把有点掉漆。", "sports", "good", 120, "小区东门", 48),
    ("宜家书架 白色", "五层书架，80 厘米宽，需要自己来搬，可以帮忙拆。", "furniture", "good", 50, "6栋 2 单元", 60),
    ("瑜伽垫 加厚", "买了没怎么用，紫色 10mm，送收纳绑带。", "sports", "like_new", 25, "1栋楼下", 72),
    ("多肉花盆 一堆", "大大小小十几个陶瓷花盆，搬家不带走了，免费送。", "daily", "used", 0, "4栋花坛边", 80),
    ("Kindle 电子书", "第十代，屏幕无划痕，带保护套和数据线。", "digital", "good", 260, "小区南门", 96),
    ("冬季羽绒服 女款 M", "白鸭绒，穿过一季，干洗过，颜色藏青。", "clothes", "good", 150, "2栋大堂", 110),
    ("婴儿推车", "可坐可躺，轻便折叠，篮子有点旧。", "baby", "used", 180, "3栋楼下", 130),
]
MINE = [
    (
        "落地台灯 暖光",
        "护眼落地灯，三档调光，灯杆可弯，换了新的所以出掉。",
        "furniture",
        "good",
        45,
        "1栋楼下",
        8,
        "on",
    ),
    ("考研英语资料一套", "真题和单词书，有笔记，免费送给需要的同学。", "books", "used", 0, "1栋楼下", 200, "sold"),
]
# ITEMS、MINE 依次对应的照片（DEMO_PHOTOS_DIR 里的文件名，不带 .jpg）
PHOTOS = [
    "idle-high-chair-0",
    "idle-rice-cooker-0",
    "idle-picture-books-0",
    "idle-kid-bike-0",
    "idle-bookshelf-0",
    "idle-yoga-mat-0",
    "idle-flower-pots-0",
    "idle-ereader-0",
    "idle-down-jacket-0",
    "idle-stroller-0",
    "idle-floor-lamp-0",
    "idle-study-books-0",
]
WANT_NOTES = [
    "我想要，今晚七点后方便吗？",
    "还在吗？明天上午可以来拿",
    "想要，可以便宜一点吗",
    "给孩子用，周末来取可以吗",
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    demo = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()
    others = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()
    others = [r for r in others if demo and r.house_id != demo.house_id]
    if demo is None or len(others) < 6:
        return
    items = []
    for i, (title, desc, cat, cond, price, pickup, hours) in enumerate(ITEMS):
        when = now - timedelta(hours=hours)
        status = "reserved" if i == 3 else "on"
        item = SwapItem(
            resident_id=others[i % len(others)].id,
            title=title,
            description=desc,
            category=cat,
            condition=cond,
            price_fen=price * 100,
            pickup=pickup,
            status=status,
            created_at=when,
            updated_at=when,
        )
        db.add(item)
        items.append(item)
    for title, desc, cat, cond, price, pickup, hours, status in MINE:
        when = now - timedelta(hours=hours)
        item = SwapItem(
            resident_id=demo.id,
            title=title,
            description=desc,
            category=cat,
            condition=cond,
            price_fen=price * 100,
            pickup=pickup,
            status=status,
            created_at=when,
            updated_at=when,
            sold_at=when + timedelta(hours=20) if status == "sold" else None,
        )
        db.add(item)
        items.append(item)
    db.flush()
    if has_demo_photos(DEMO_PHOTOS_DIR):
        for item, name in zip(items, PHOTOS, strict=True):
            path = DEMO_PHOTOS_DIR / f"{name}.jpg"
            p = photos.from_bytes(db, SERVICE, path.read_bytes(), path.name, "system:seed")
            db.add(
                SwapPhoto(
                    resident_id=item.resident_id,
                    item_id=item.id,
                    file_id=p.large.id,
                    thumb_id=p.thumb.id,
                    width=p.width,
                    height=p.height,
                    created_at=item.created_at,
                )
            )

    def want(item: SwapItem, who: Resident, status: str, hours_after: int) -> None:
        when = item.created_at + timedelta(hours=hours_after)
        db.add(
            SwapWant(
                item_id=item.id,
                resident_id=who.id,
                note=rng.choice(WANT_NOTES),
                status=status,
                created_at=when,
                updated_at=when,
            )
        )
        item.want_count += status != "withdrawn"

    lamp, notes = items[-2], items[-1]
    want(lamp, others[1], "waiting", 1)
    want(lamp, others[4], "waiting", 3)
    want(notes, others[2], "chosen", 2)
    want(notes, others[3], "passed", 4)
    want(items[3], others[5], "chosen", 5)  # 已约好的自行车
    want(items[0], demo, "waiting", 1)  # 演示居民想要宝宝餐椅
    want(items[6], demo, "waiting", 2)
    for item in items[1:3]:
        want(item, others[(item.id + 2) % len(others)], "waiting", 2)
