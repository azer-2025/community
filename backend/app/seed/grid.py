"""网格员孙网格近两周的走访记录（网格助手，B）：有的要跟进、有的已跟进完、有的待办已过期。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.grid import GridVisit
from ..models.houses import House
from ..models.staff import Staff
from ..timeutil import cn_date

REQUIRES: tuple[str, ...] = ("staff", "houses")

# (几天前, 事项, 情况, 诉求, 待办, 待办几天后到期, 是否已跟进完)
VISITS = [
    (13, "日常走访", "家中两位老人，身体还行，子女在外地。", "希望楼下多装两个座椅。", "", None, False),
    (
        11,
        "独居老人探访",
        "老人腿脚不便，近一周没下楼，冰箱里菜不多。",
        "想有人帮忙买菜。",
        "联系社区志愿者每周上门一次",
        3,
        True,
    ),
    (9, "安全检查", "楼道里堆了旧纸箱和一辆电动车。", "", "提醒住户清理楼道杂物，电动车停到充电点", 2, True),
    (
        7,
        "政策宣传",
        "讲了高龄津贴的申请条件，家里有一位 82 岁老人。",
        "问高龄津贴怎么申请。",
        "帮老人准备高龄津贴申请材料",
        5,
        False,
    ),
    (
        5,
        "矛盾调解",
        "楼上楼下因为漏水有矛盾，楼下天花板有水印。",
        "希望物业来看看是哪里漏的。",
        "约物业维修主管和两家一起上门看",
        1,
        False,
    ),
    (3, "日常走访", "新搬来的租户，还没在居民端登录。", "", "", None, False),
    (2, "独居老人探访", "老人说晚上起夜看不清，走廊灯坏了。", "修走廊灯。", "确认走廊灯报修后修好了没有", 4, False),
    (1, "政策宣传", "讲了垃圾分类投放时间，住户表示知道了。", "", "", None, False),
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    staff = db.scalar(select(Staff).where(Staff.role == "grid"))
    houses = db.scalars(select(House).order_by(House.id)).all()
    for days, topic, notes, needs, follow_up, due_in, done in VISITS:
        house = rng.choice(houses)
        visited = now - timedelta(days=days, hours=rng.randint(0, 6))
        db.add(
            GridVisit(
                staff_id=staff.id,
                house_id=house.id,
                resident_id=house.residents[0].id if rng.random() < 0.8 else None,
                visited_at=visited,
                topic=topic,
                notes=notes,
                needs=needs,
                follow_up=follow_up,
                follow_up_on=cn_date(visited) + timedelta(days=due_in) if due_in is not None else None,
                done_at=visited + timedelta(days=1) if done else None,
            )
        )
