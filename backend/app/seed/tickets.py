"""近 14 天的工单，以及看板上固定可见的待派单、超时、快到期、改派工单（报修建单 / 工单进度，A / B）。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import House
from ..models.tickets import TicketEvent
from ..models.workers import Worker
from ..rules.tickets import CATEGORIES, URGENCY_LIMIT
from ..services.tickets import assign_ticket, create_ticket

REQUIRES = ("houses", "workers")

TICKET_SAMPLES = {
    "水电": ["卫生间灯不亮", "厨房插座没电", "空气开关老是跳闸", "热水器不出热水"],
    "管道漏水": ["厨房水槽下面漏水", "卫生间地漏返臭", "楼上渗水到我家天花板", "马桶堵了"],
    "门窗门锁": ["入户门锁芯坏了", "阳台推拉门卡住", "窗户关不严漏风"],
    "电梯": ["2 单元电梯异响", "1 单元电梯按钮失灵"],
    "燃气": ["厨房有燃气味"],
    "公共设施": ["楼道声控灯坏了", "单元门禁刷不开", "地下车库积水"],
    "其他": ["家里有老鼠", "快递柜打不开"],
}

# 演示用的完工照片占位图（web/admin/public/demo/）；正式照片由师傅端完工上传（W4）
DEMO_PHOTOS = ["/demo/photo-before.svg", "/demo/photo-after.svg", "/demo/photo-part.svg"]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    houses = db.scalars(select(House).order_by(House.id)).all()
    workers = db.scalars(select(Worker).order_by(Worker.id)).all()
    pics = random.Random(rng.random())  # 照片单独一个随机数，加减照片不打乱其他工单数据

    # 近 14 天，越早的越可能已完成
    for _ in range(86):
        category = rng.choices(list(TICKET_SAMPLES), weights=[22, 24, 12, 6, 2, 18, 6])[0]
        urgency = "critical" if category == "燃气" else rng.choices(["normal", "urgent"], weights=[78, 22])[0]
        created = now - timedelta(days=rng.uniform(0, 14) ** 1.1 if rng.random() < 0.9 else rng.uniform(0, 0.3))
        house = rng.choice(houses)
        resident = rng.choice(house.residents)
        t = create_ticket(
            db,
            house_id=house.id,
            resident_id=resident.id,
            category=category,
            urgency=urgency,
            title=rng.choice(TICKET_SAMPLES[category]),
            description="居民通过公众号对话报修，已附现场照片。",
            source=rng.choices(["ai", "manual"], weights=[68, 32])[0],
            actor="物业客服智能体",
            at=created,
        )
        age_hours = (now - created).total_seconds() / 3600
        skill = CATEGORIES[category]
        fit = [w for w in workers if skill in w.skills] or workers
        if age_hours > 0.4 or rng.random() < 0.5:
            assign_ticket(
                db,
                t,
                rng.choice(fit),
                "陈主管" if rng.random() < 0.3 else "派单规则",
                at=created + timedelta(minutes=rng.randint(2, 25)),
            )
            limit_h = URGENCY_LIMIT[urgency].total_seconds() / 3600
            done_prob = min(0.97, age_hours / (limit_h * 1.4))
            if rng.random() < done_prob:
                finished = created + timedelta(hours=rng.uniform(0.3, limit_h * 1.25))
                if finished < now:
                    t.status, t.finished_at = "done", finished
                    t.events.append(
                        TicketEvent(
                            at=finished - timedelta(minutes=20),
                            actor=t.worker.name,
                            action="待验收",
                            note="已拍照完成",
                            photos=pics.sample(DEMO_PHOTOS, pics.choice([1, 2, 2, 3])),
                        )
                    )
                    t.events.append(TicketEvent(at=finished, actor=resident.name, action="已完成", note="居民确认"))
                    if rng.random() < 0.7:
                        t.rating = rng.choices([5, 4, 3, 2], weights=[62, 26, 8, 4])[0]
                        t.comment = rng.choice(["师傅很快", "处理得很好", "", "等得有点久", "态度不错"])
            elif age_hours > 0.6:
                t.status = rng.choice(["processing", "assigned", "accepting"])
                if t.status != "assigned":
                    t.events.append(
                        TicketEvent(
                            at=t.assigned_at + timedelta(minutes=12),
                            actor=t.worker.name,
                            action="处理中",
                            note="已接单",
                        )
                    )

    # 固定几张需要处理的单，让看板上有“待派单 / 超时 / 快到期”可看
    # 最后一列是改派：(先派的师傅, 改派原因)，处理记录里能看到改派原因（B1-18）
    pinned = [
        ("燃气", "critical", "厨房有燃气味", None, timedelta(minutes=8), "pending", None),
        (
            "管道漏水",
            "urgent",
            "楼上渗水到我家天花板",
            workers[1],
            timedelta(hours=2, minutes=40),
            "assigned",
            (workers[4], "孙师傅在处理燃气特急单，改派黄师傅"),
        ),
        ("门窗门锁", "normal", "入户门锁芯坏了", workers[2], timedelta(hours=27), "processing", None),
        (
            "水电",
            "urgent",
            "空气开关老是跳闸",
            workers[0],
            timedelta(minutes=95),
            "processing",
            (workers[1], "居民要求换师傅"),
        ),
        ("公共设施", "normal", "单元门禁刷不开", None, timedelta(minutes=30), "pending", None),
    ]
    for category, urgency, title, worker, ago, status, reassigned in pinned:
        house = rng.choice(houses)
        t = create_ticket(
            db,
            house_id=house.id,
            resident_id=house.residents[0].id,
            category=category,
            urgency=urgency,
            title=title,
            description="居民通过公众号对话报修。",
            source="ai",
            actor="物业客服智能体",
            at=now - ago,
        )
        if worker and reassigned:
            first, reason = reassigned
            assign_ticket(db, t, first, "派单规则", at=t.created_at + timedelta(minutes=3))
            assign_ticket(db, t, worker, "陈主管", reason, at=t.created_at + timedelta(minutes=20))
            t.status = status
        elif worker:
            assign_ticket(db, t, worker, "派单规则", at=t.created_at + timedelta(minutes=3))
            t.status = status
