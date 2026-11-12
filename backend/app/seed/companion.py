"""老人陪伴演示数据（D-134）：听戏曲目；演示登录的居民和第一位老人各有几句陪伴聊天，第一位老人最近连着低落、
家属（演示居民，seed/medication.py 已把他登记成这位老人的授权家属）收到了提醒；演示居民给老人留过两句话。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.companion import CompanionAlert, CompanionMessage, CompanionOpera, CompanionPaper, CompanionTurn
from ..models.elders import Elder, FamilyContact
from ..models.houses import Building, House, Resident
from ..rules import companion as rules
from ..services import notify
from ..timeutil import cn_date

REQUIRES = ("houses", "elders", "medication", "notices")
DEMO_BUILDING = "1栋"

# (标题, 剧种, 简介, 外部收听链接)：只放链接和介绍，不放音频
OPERAS = [
    (
        "《贵妃醉酒》选段",
        "京剧",
        "梅派代表作，「海岛冰轮初转腾」一段最有名。",
        "https://www.bilibili.com/search?keyword=贵妃醉酒",
    ),
    (
        "《女驸马》·谁料皇榜中状元",
        "黄梅戏",
        "严凤英、马兰都唱过，轻快好听，跟着就能哼。",
        "https://www.bilibili.com/search?keyword=女驸马",
    ),
    (
        "《天仙配》·夫妻双双把家还",
        "黄梅戏",
        "家喻户晓的对唱，「树上的鸟儿成双对」。",
        "https://www.bilibili.com/search?keyword=夫妻双双把家还",
    ),
    (
        "《葛麻》",
        "楚剧",
        "湖北地方戏，诙谐风趣，武汉老人最熟的楚剧之一。",
        "https://www.bilibili.com/search?keyword=楚剧葛麻",
    ),
    (
        "《站花墙》",
        "楚剧",
        "楚剧传统戏，唱腔婉转，汉腔汉调听着亲切。",
        "https://www.bilibili.com/search?keyword=楚剧站花墙",
    ),
    (
        "《红楼梦》·天上掉下个林妹妹",
        "越剧",
        "徐玉兰、王文娟的经典对唱。",
        "https://www.bilibili.com/search?keyword=天上掉下个林妹妹",
    ),
    (
        "《花木兰》·谁说女子不如男",
        "豫剧",
        "常香玉的名段，铿锵有力。",
        "https://www.bilibili.com/search?keyword=谁说女子不如男",
    ),
    (
        "《智取威虎山》·打虎上山",
        "京剧",
        "样板戏名段，「穿林海跨雪原」。",
        "https://www.bilibili.com/search?keyword=打虎上山",
    ),
]

DEMO_CHAT = [
    ("今天早上去公园打了一圈太极", "happy", "打太极好啊，身子骨都活动开了！今天公园里人多不多？"),
    ("人不少，碰到老同事聊了半天", "happy", "碰到老同事真难得，你们都聊了些什么呀？"),
]
ELDER_CHAT = [
    ("今天天气还不错", "calm", "是啊，太阳出来暖和多了。您今天出门走了走吗？"),
    ("没出去，腿有点疼，一个人在屋里坐着", "low", "腿疼就先歇着，别硬撑。要是一直疼，跟家里人说一声，陪您去看看。"),
    ("儿子好久没回来了", "lonely", "您想他了吧。要不要给他打个电话，听听声音也好？"),
    ("他忙，不好打扰他", "lonely", "孩子再忙，接到您的电话也会高兴的。您也可以在这里给他留句话。"),
]
MESSAGES = [
    ("妈，这周末我带孩子回来吃饭，您别做太多菜啊。", 2, True),
    ("天冷了，晚上出门记得加件衣服，降压药按时吃。", 0, False),
]


def demo_resident(db: Session) -> Resident | None:
    return db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()


def add_chat(db: Session, who: Resident, rows, start: datetime) -> None:
    for i, (said, mood, reply) in enumerate(rows):
        at = start + timedelta(minutes=7 * i)
        db.add(CompanionTurn(resident_id=who.id, role="elder", text=said, mood=mood, created_at=at))
        db.add(CompanionTurn(resident_id=who.id, role="ai", text=reply, created_at=at + timedelta(seconds=5)))


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    for i, (title, genre, intro, link) in enumerate(OPERAS):
        db.add(CompanionOpera(title=title, genre=genre, intro=intro, link=link, sort=(i + 1) * 10))
    demo = demo_resident(db)
    elder = db.scalars(select(Elder).where(Elder.resident_id.is_not(None)).order_by(Elder.id)).first()
    if demo is None or elder is None or elder.resident_id == demo.id:
        return
    add_chat(db, demo, DEMO_CHAT, now - timedelta(hours=3))
    old = elder.resident
    # 前几天：情绪平稳、开心居多
    for days in range(6, 0, -1):
        mood = rng.choice(["calm", "calm", "happy", "low"])
        at = now - timedelta(days=days, hours=rng.randint(1, 5))
        db.add(
            CompanionTurn(resident_id=old.id, role="elder", text="今天吃了饭，看了会儿电视", mood=mood, created_at=at)
        )
        db.add(
            CompanionTurn(
                resident_id=old.id, role="ai", text="吃得好、歇得好就好。电视里看了什么节目呀？", created_at=at
            )
        )
    add_chat(db, old, ELDER_CHAT, now - timedelta(hours=2))
    # 最近连着 3 句低落、孤独：告诉过家属
    if demo.phone not in {c.phone for c in elder.contacts}:
        elder.contacts.append(FamilyContact(name=demo.name, phone=demo.phone, relation="子女", priority=3))
    elder.consent_at = elder.consent_at or now - timedelta(days=5)
    db.add(CompanionAlert(resident_id=old.id, mood="lonely", told=1, created_at=now - timedelta(hours=1)))
    notify.send(
        db,
        biz="companion",
        title=f"{old.name}最近有点{rules.MOODS['lonely']}",
        body=f"{old.name}这几次和陪伴聊天，情绪都比较{rules.MOODS['lonely']}。方便的话打个电话、回家看看，或者在「老人陪伴」里给他留句话。",
        link=f"/s/companion/family?e={old.id}",
        channels=rules.FAMILY_CHANNELS,
        resident=demo,
    )
    for text, days, played in MESSAGES:
        at = now - timedelta(days=days, hours=4)
        db.add(
            CompanionMessage(
                elder_id=old.id,
                from_id=demo.id,
                text=text,
                created_at=at,
                played_at=at + timedelta(hours=1) if played else None,
            )
        )
    db.add(
        CompanionPaper(
            resident_id=old.id,
            day=cn_date(now),
            text="早上好！今天社区里有几件事跟您说说。社区这周组织了义诊，量血压、测血糖都不要钱，在社区服务中心一楼。"
            "天气转凉了，早晚出门多穿一件，晨练别太早，等太阳出来再去。还有，接到陌生电话说要转账的，一律先挂掉，问问家里人。",
        )
    )
