"""演示数据保鲜（D-264）：种子活动放着会过期，报名就 409。

做法和 `services/shop_demo.py`（D-227）一样：**只在 DEV_MODE** 下，把已发布、已经结束的活动
整体往后顺延整周，保持星期几和时长不变；没结束的不动。生产环境直接返回 0，不碰任何数据。
"""

import logging
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DEV_MODE
from ..models.community import CommunityItem, CommunityTalent, CommunityTalentOrder, CommunityTalentSlot
from ..models.houses import Building, House, Resident
from ..models.notices import Notice
from ..timeutil import cn_date
from . import jobs

log = logging.getLogger(__name__)
WEEK = timedelta(days=7)
GRACE = timedelta(days=1)  # 留一天缓冲：明天结束的也算"还能报"


def _shift(start: datetime, end: datetime, now: datetime) -> timedelta:
    """算要往后挪多少周，才能让结束时间落在「明天之后」。"""
    delta = WEEK
    while end + delta < now + GRACE:
        delta += WEEK
    return delta


DEMO_TALENTS = [
    ("editing", "手机短视频剪辑 · 从拍摄到配乐", 80),
    ("tutor", "家庭辅导 · 小学阅读与作业答疑", 45),
    ("cooking", "上门做饭 · 三菜一汤，食材自备", 60),
    ("other", "绿植养护 · 换盆、修剪与阳台打理", 30),
    ("housekeeping", "居家保洁 · 两小时日常清洁与收纳", 80),
    ("repair", "家电维修 · 小家电检测与故障排查", 50),
]
DEMO_ITEMS = [
    ("整租一居室 · 月租", "other", "朝南一室一厅，近社区公园，家电齐全", 1600, "house"),
    ("家用电钻工具套装", "tool", "含钻头、卷尺和收纳箱，适合日常安装", 65, "goods"),
    ("儿童绘本套装 · 12 册", "book", "适合 3 至 6 岁亲子共读，免费送给邻居", 0, "goods"),
    ("整租两居室 · 月租", "other", "两室一厅 89㎡，带阳台，押一付三", 2500, "house"),
    ("便携折叠露营桌", "outdoor", "木纹桌面，附收纳袋，小区内自提", 45, "goods"),
    ("九成新儿童平衡车", "baby", "座椅高度可调，适合 2 至 4 岁儿童", 80, "goods"),
]


def _demo_home(db: Session) -> House:
    name = "邻里社区服务楼"
    building = db.scalar(select(Building).where(Building.name == name))
    if building is None:
        building = db.scalar(
            select(Building)
            .join(House)
            .join(Resident)
            .where(Building.name == "邻里社区演示楼", House.room == "演示户", Resident.phone == "演示社区-items")
        )
        if building:
            building.name = name
    if building is None:
        building = Building(name=name)
        db.add(building)
        db.flush()
    house = db.scalar(select(House).filter_by(building_id=building.id, unit="1", room="服务室"))
    if house is None:
        house = db.scalar(
            select(House)
            .join(Resident)
            .where(House.building_id == building.id, House.room == "演示户", Resident.phone == "演示社区-items")
        )
        if house:
            house.room = "服务室"
    if house is None:
        house = House(building_id=building.id, unit="1", room="服务室")
        db.add(house)
        db.flush()
    return house


def _demo_owner(db: Session, home: House, skill: str) -> Resident:
    phone = f"演示社区-{skill}"
    owner = db.scalar(select(Resident).filter_by(house_id=home.id, phone=phone))
    if owner is None:
        owner = Resident(house_id=home.id, name="社区邻居", phone=phone)
        db.add(owner)
        db.flush()
    if owner.name == "演示邻居":
        owner.name = "社区邻居"
    return owner


def ensure_listings(db: Session, now: datetime) -> None:
    """演示环境专用户，不占用联调居民的入驻资格，也不重置已处理订单或下架记录。"""
    if not DEV_MODE:
        return
    home = _demo_home(db)
    # 北京时间明天起连续三天，每天 15:00，数据库存 UTC。
    base = datetime.combine(cn_date(now), datetime.min.time()).replace(hour=7)
    for skill, intro, price in DEMO_TALENTS:
        owner = _demo_owner(db, home, skill)
        talent = db.scalar(select(CommunityTalent).filter_by(resident_id=owner.id))
        if talent is None:
            talent = CommunityTalent(
                resident_id=owner.id,
                skills=[skill],
                intro=intro,
                price_fen=price * 100,
                service_area="本小区",
                accepts_home=True,
                status="active",
            )
            db.add(talent)
            db.flush()
        if talent.intro.endswith("（演示）"):
            talent.intro = talent.intro.removesuffix("（演示）")
        if talent.service_area == "演示小区":
            talent.service_area = "本小区"
        if talent.status != "active":
            continue
        slots = list(db.scalars(select(CommunityTalentSlot).filter_by(talent_id=talent.id)))
        starts = {slot.start_at for slot in slots}
        for slot in slots:
            if (
                slot.state == "free"
                and slot.start_at <= now
                and not db.scalar(select(CommunityTalentOrder.id).filter_by(slot_id=slot.id))
            ):
                db.delete(slot)
        for day in (1, 2, 3):
            start = base + timedelta(days=day)
            if start not in starts:
                db.add(CommunityTalentSlot(talent_id=talent.id, start_at=start, end_at=start + timedelta(hours=2)))
    seller = _demo_owner(db, home, "items")
    titles = set()
    for item in db.scalars(select(CommunityItem).where(CommunityItem.owner_id == seller.id)):
        titles.add(item.title)
        item.description = item.description.removeprefix("【演示】")
        if item.place == "演示小区":
            item.place = "本小区"
    for title, category, description, yuan, kind in DEMO_ITEMS:
        if title not in titles:
            db.add(
                CommunityItem(
                    owner_id=seller.id,
                    title=title,
                    category=category,
                    kind=kind,
                    unit="月" if kind == "house" else "件",
                    description=description,
                    price_fen=yuan * 100,
                    place="本小区",
                )
            )
    db.commit()


def refresh(db: Session, now: datetime) -> int:
    """把过期的已发布活动顺延到未来；返回挪了几场。"""
    if not DEV_MODE:
        return 0
    ensure_listings(db, now)
    rows = list(db.scalars(select(Notice).where(Notice.kind == "activity", Notice.published.is_(True))))
    moved = 0
    for notice in rows:
        end = notice.end_at or notice.start_at
        start = notice.start_at or end
        if end is None or start is None or end >= now:
            continue
        delta = _shift(start, end, now)
        notice.start_at = start + delta
        notice.end_at = end + delta
        moved += 1
    if moved:
        db.commit()
        log.info("演示活动顺延了 %d 场", moved)
    return moved


@jobs.daily("community.refresh_demo", "05:10")
def refresh_job(db: Session, now: datetime) -> int:
    """每天 05:10 跑一次：演示活动永远在「这周」。"""
    return refresh(db, now)
