"""演示居民的站内信（D-119，居民端「消息」）：近 6 天各服务发来的通知，最近几条没看过。

演示居民是 1 栋第一位已绑定的居民（和 /api/dev/demo-login 同一位）；同楼前几位居民也各给几条，换人登录也有东西看。
快递那条用本户真有的待取包裹的取件码；链接都指向居民端已有的页面，没有链接的点开就地展开全文。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Building, House, Resident
from ..models.parcels import Parcel
from ..rules.parcels import WAITING
from ..services import notify

REQUIRES: tuple[str, ...] = ("houses", "parcels")

DEMO_BUILDING = "1栋"
OTHERS = 4  # 同楼再给几位居民发
UNREAD = 3  # 最近几条没看过

# (几小时前, 功能, 标题, 正文, 链接)；按时间从新到旧
MESSAGES = [
    (0.4, "parcels", "快递到驿站了", "你有一件快递到小区驿站了，取件码 {code}，驿站 9:00～21:00 开门。", ""),
    (
        2.5,
        "drawing",
        "冲印商接单了",
        "你的冲印单（6 寸照片 × 4）冲印商已经接单，印好就送到小区驿站，到了会再告诉你。",
        "/s/drawing/",
    ),
    (
        5,
        "medication",
        "该吃午饭后的药了",
        "苯磺酸氨氯地平片 1 片，饭后温水送服。吃过了在用药提醒里点一下「吃过了」。",
        "/s/medication/",
    ),
    (
        26,
        "community",
        "邻居回复了你的求助",
        "3 单元的邻居说家里有梯子可以借，私信里约个时间吧。",
        "/s/community/",
    ),
    (
        30,
        "notices",
        "明天上午 9 点到 11 点停水",
        "因二次供水水箱清洗，1 栋、2 栋明天上午 9:00～11:00 停水，请提前储水。"
        "恢复供水后如果水发黄，放水 2～3 分钟就好。有问题打物业电话 027-8866 1234。",
        "",
    ),
    (
        52,
        "tickets",
        "师傅已经修好了",
        "你报的「厨房水龙头漏水」李师傅已经修好，换了阀芯。满意的话给师傅评个价吧。",
        "",
    ),
    (
        75,
        "drawing",
        "你的春节贺卡画好了",
        "国风工笔的春节贺卡画好了，可以保存、发给家人，也可以冲印成对折贺卡。",
        "/s/drawing/works",
    ),
    (
        98,
        "bills",
        "物业费账单出来了",
        "11 月物业费 186.40 元，月底前在家庭管家里说「交物业费」就能交。",
        "",
    ),
    (
        122,
        "community",
        "你的帖子有 5 个邻居点赞",
        "「谁家丢了一只橘猫？」有 5 个邻居点赞、2 条评论。",
        "/s/community/",
    ),
    (
        140,
        "notices",
        "周六上午社区义诊",
        "周六 9:00～11:30 在小区广场有社区卫生服务中心的义诊，量血压、测血糖免费，带上医保卡。",
        "",
    ),
]


def _residents(db: Session) -> list[Resident]:
    return list(
        db.scalars(
            select(Resident)
            .join(House, Resident.house_id == House.id)
            .join(Building, House.building_id == Building.id)
            .where(Building.name == DEMO_BUILDING, Resident.activated)
            .order_by(Resident.id)
            .limit(1 + OTHERS)
        )
    )


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    people = _residents(db)
    for n, resident in enumerate(people):
        waiting = db.scalars(
            select(Parcel.pickup_code).where(Parcel.house_id == resident.house_id, Parcel.status == WAITING)
        ).first()
        code = waiting or f"{rng.randint(1, 9)}-{rng.randint(1, 6)}-{rng.randint(1000, 9999)}"
        # 演示居民全部 10 条；其他人随机挑一半
        picked = MESSAGES if n == 0 else sorted(rng.sample(MESSAGES, len(MESSAGES) // 2))
        # 从旧到新发：收件箱按编号倒排，编号要和时间先后一致
        for i, (hours, biz, title, body, link) in reversed(list(enumerate(picked))):
            if biz == "parcels" and not waiting and n:
                continue
            at = now - timedelta(hours=hours, minutes=rng.randint(0, 20))
            (m,) = notify.send(
                db, biz=biz, title=title, body=body.format(code=code), link=link, channels=("app",), resident=resident
            )
            m.created_at = at
            m.read_at = None if i < UNREAD else min(at + timedelta(minutes=rng.randint(5, 600)), now)
