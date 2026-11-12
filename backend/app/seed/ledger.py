"""家庭账本演示数据（D-131）：演示登录的居民（1 栋第一位绑定的居民）这一户，上个月和这个月的日常收支，
有手工记的、拍小票的、导入微信账单的，这样打开就能看到月度分析和分类占比；节省建议要点了才让大模型生成，不预先灌。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Building, House, Resident
from ..models.ledger import LedgerEntry
from ..services import household
from ..timeutil import cn_date

REQUIRES = ("houses",)
DEMO_BUILDING = "1栋"  # 和 routers/dev_demo.py 的演示楼一致

# (分类, 商家, 备注, 最少元, 最多元, 一个月几笔, 来源)
EXPENSES = [
    ("grocery", "鲜丰生鲜", "买菜", 18, 65, 9, "manual"),
    ("grocery", "社区菜市场", "", 12, 40, 5, "receipt"),
    ("food", "美团外卖", "午饭", 25, 48, 6, "import"),
    ("food", "老汉口热干面", "过早", 6, 12, 7, "import"),
    ("daily", "惠民超市", "纸巾洗衣液", 30, 120, 3, "receipt"),
    ("transport", "武汉地铁", "", 2, 6, 8, "import"),
    ("transport", "滴滴出行", "", 15, 38, 2, "import"),
    ("utility", "国家电网", "电费", 160, 260, 1, "import"),
    ("utility", "武汉燃气", "燃气费", 60, 110, 1, "import"),
    ("housing", "汉阳澍物业", "物业费", 260, 260, 1, "manual"),
    ("medical", "康宁社区药房", "降压药", 45, 90, 1, "receipt"),
    ("education", "小星星英语", "培训课", 480, 480, 1, "manual"),
    ("fun", "爱奇艺", "会员", 25, 25, 1, "import"),
    ("clothing", "优衣库", "秋装", 199, 399, 1, "import"),
    ("gift", "微信红包", "同事结婚", 500, 500, 1, "import"),
]
INCOMES = [("salary", "单位", "工资", 9800, 9800), ("pension", "社保", "退休金", 3600, 3600)]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    demo = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()
    if demo is None:
        return
    group = household.group_of(demo)
    today = cn_date(now)
    this_month = today.replace(day=1)
    last_month = (this_month - timedelta(days=1)).replace(day=1)
    months = [(last_month, this_month - timedelta(days=1)), (this_month, today)]
    for n, (start, end) in enumerate(months):
        span = (end - start).days + 1
        for cat, merchant, note, lo, hi, times, source in EXPENSES:
            # 这个月按已经过去的天数少记几笔；上个月买菜、外卖多一些，比较时能看出变化
            count = max(1, round(times * span / 30)) if n else times + (2 if cat in ("food", "grocery") else 0)
            for _ in range(count):
                db.add(
                    LedgerEntry(
                        house_id=demo.house_id,
                        house_group=group,
                        kind="expense",
                        amount_fen=rng.randint(lo * 100, hi * 100),
                        category=cat,
                        merchant=merchant,
                        note=note,
                        spent_on=start + timedelta(days=rng.randrange(span)),
                        source=source,
                        trade_no=f"demo{rng.randrange(10**12):012d}" if source == "import" else "",
                        created_by=demo.id,
                        created_at=now - timedelta(days=rng.randint(0, 40)),
                    )
                )
        for cat, merchant, note, lo, _hi in INCOMES:
            pay_day = start + timedelta(days=min(9, span - 1))
            if pay_day <= end:
                db.add(
                    LedgerEntry(
                        house_id=demo.house_id,
                        house_group=group,
                        kind="income",
                        amount_fen=lo * 100,
                        category=cat,
                        merchant=merchant,
                        note=note,
                        spent_on=pay_day,
                        source="manual",
                        created_by=demo.id,
                    )
                )
