"""家庭安防演示数据（A，D-104、D-137）：演示居民家绑了门口摄像头、燃气、烟感、门磁四个设备，现在在家撤防；
近一周有几条事件：门口有人停留（布防时、推了）、做饭油烟让烟感报了一次「注意」（标了误报）、门被打开（撤防中、只记不推）、
楼上高空抛物（待处理）。烟感那条撤防时也推（燃气、烟感不管布防撤防都推）。

截图要写进对象存储，所以和相册一样只在测试服务器（有 DEMO_PHOTOS_DIR）配截图；本地、CI 没有存储，事件不带截图。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DEMO_PHOTOS_DIR, has_demo_photos
from ..models.houses import Building, House, Resident
from ..models.security_home import SecurityArm, SecurityDevice, SecurityEvent
from ..rules import security_home as rules
from ..services import security_home as svc
from ..services.household import group_of

REQUIRES = ("houses",)
DEMO_BUILDING = "1栋"

DEVICES = [("camera", "门口"), ("gas", "厨房"), ("smoke", "客厅"), ("door", "入户门")]
# (几小时前, 设备类型, 事件, 级别, 布防, 状态, 说明)
EVENTS = [
    (150, "camera", "stranger", "warn", True, "handled", ""),
    (100, "smoke", "smoke", "warn", False, "false_alarm", "烟雾浓度 0.05 dB/m，可能是做饭油烟"),
    (30, "door", "door_open", "warn", False, "new", ""),
    (5, "camera", "throw", "warn", False, "new", ""),
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    me = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()
    if me is None:
        return
    household = group_of(me)
    devices = {}
    for n, (kind, name) in enumerate(DEVICES, 1):
        d = SecurityDevice(
            no=f"HYS-{kind.upper()}-{me.house_id:04d}{n}",
            kind=kind,
            name=name,
            house_id=me.house_id,
            household=household,
            bound_by=me.id,
            bound_at=now - timedelta(days=12),
            last_seen=now - timedelta(hours=rng.randint(1, 20)),
        )
        db.add(d)
        devices[kind] = d
    db.add(SecurityArm(house_id=me.house_id, household=household, armed=False, changed_by=me.name, changed_at=now))
    db.flush()
    with_photos = has_demo_photos(DEMO_PHOTOS_DIR)
    people = svc.members(db, me.house_id, household)
    for hours, kind, event, level, armed, status, detail in EVENTS:
        at = now - timedelta(hours=hours, minutes=rng.randint(0, 50))
        device = devices[kind]
        snap = svc.store_snapshot(db, svc.fake_frame(device, event, at), device.no).id if with_photos else None
        pushed = armed or rules.EVENT_TYPES[event][3]
        db.add(
            SecurityEvent(
                device_id=device.id,
                house_id=me.house_id,
                household=household,
                kind=event,
                level=level,
                at=at,
                detail=detail,
                snapshot_id=snap,
                armed=armed,
                notified=len(people) if pushed else 0,
                status=status,
                handled_by=me.name if status != "new" else "",
                handled_at=at + timedelta(minutes=12) if status != "new" else None,
                simulated=True,
                created_at=at,
            )
        )
