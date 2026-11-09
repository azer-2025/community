"""驿站员钱驿站近 4 天的入库记录（快递驿站，B）：今天的大多还没取，前几天的大多取走了，有几件没对上住户。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.parcels import Parcel
from ..models.staff import Staff
from ..timeutil import cn_date, cn_day_start

REQUIRES: tuple[str, ...] = ("staff", "houses")

# 快递公司 → 运单号开头、后面几位数字（演示用，照各家常见的样子）
NUMBERS = {
    "中通": ("7", 14),
    "圆通": ("YT", 13),
    "韵达": ("43", 13),
    "申通": ("77", 13),
    "极兔": ("JT", 13),
    "顺丰": ("SF", 13),
    "京东": ("JDVA", 11),
    "邮政": ("98", 11),
}
WEIGHTS = [26, 22, 18, 10, 10, 6, 6, 2]
# (几天前, 件数, 已取件数, 没对上住户的件数)
DAYS = [(3, 6, 4, 1), (2, 7, 6, 1), (1, 8, 7, 0), (0, 9, 3, 1)]
SHELVES = ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2"]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    staff = db.scalar(select(Staff).where(Staff.role == "station"))
    residents = db.scalars(select(Resident).order_by(Resident.id)).all()
    tails = {r.phone[-4:] for r in residents}
    today = cn_day_start(cn_date(now))
    seq = 401
    for days_ago, count, picked, unmatched in DAYS:
        day_start = today - timedelta(days=days_ago)
        # 其他天在 9 点到 20 点之间；今天的从 9 点排到现在（还不到 9 点就从 0 点排起）
        if days_ago == 0:
            opens = day_start + timedelta(hours=9)
            start = opens if now > opens else day_start
            span = int((now - start).total_seconds() // 60)
            times = sorted(now - timedelta(minutes=rng.randint(0, max(span - 1, 0))) for _ in range(count))
        else:
            times = sorted(day_start + timedelta(hours=9, minutes=rng.randint(0, 11 * 60)) for _ in range(count))
        for i, in_at in enumerate(times):
            carrier = rng.choices(list(NUMBERS), WEIGHTS)[0]
            head, digits = NUMBERS[carrier]
            if i < unmatched:
                tail = next(t for t in (f"{rng.randint(0, 9999):04d}" for _ in range(100)) if t not in tails)
                house_id = None
            else:
                r = rng.choice(residents)
                tail, house_id = r.phone[-4:], r.house_id
            gone = i < picked
            db.add(
                Parcel(
                    tracking_no=head + "".join(rng.choice("0123456789") for _ in range(digits)),
                    carrier=carrier,
                    phone_tail=tail,
                    house_id=house_id,
                    pickup_code=f"{rng.choice(SHELVES)}-{seq:04d}",
                    status="picked" if gone else "waiting",
                    source="manual",
                    in_at=in_at,
                    out_at=min(in_at + timedelta(hours=rng.randint(1, 30)), now) if gone else None,
                    operator_id=staff.id,
                )
            )
            seq += 1
