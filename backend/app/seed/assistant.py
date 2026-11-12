"""私人助理演示数据（A，D-136）：演示登录的居民（1 栋第一位绑定的居民）今天、明天、这周的几条日程和提醒，
几条待办（有过期没做的、今天勾掉的），一份起草好的请假邮件。时间都按灌数据那一刻的北京时间算。

已有库（测试服务器）补灌：`python -m app.seed.assistant`，这位居民还没有事项时才灌。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.assistant import AssistantDraft, AssistantItem
from ..models.houses import Building, House, Resident
from ..services.assistant import apply
from ..timeutil import cn_date

REQUIRES = ("houses",)
DEMO_BUILDING = "1栋"  # 和 routers/dev_demo.py 的演示楼一致

# (几天后, 种类, 标题, 几点, 结束, 提前提醒, 备注, 一句话原话, 做完了)
ITEMS = [
    (
        0,
        "event",
        "带妈妈去医院复查",
        "15:00",
        "16:30",
        60,
        "同济医院心内科，带上医保卡和上次的检查单",
        "今天下午三点带妈妈去医院复查",
        False,
    ),
    (0, "reminder", "给爸爸打视频电话", "20:00", "", 0, "", "晚上八点提醒我给爸爸打视频", False),
    (0, "todo", "交这个月的物业费", "", "", None, "可以在家庭管家里缴", "", False),
    (0, "todo", "给孩子班主任回消息", "", "", None, "", "", True),
    (-1, "todo", "预约燃气灶维修", "", "", None, "灶台右边打不着火", "", False),
    (-1, "event", "小区业主大会", "19:00", "20:30", 30, "社区活动中心二楼", "", True),
    (1, "event", "社区老年大学报名", "09:30", "", 30, "带一寸照片两张", "明天上午九点半去老年大学报名", False),
    (1, "reminder", "关阳台的窗户", "18:00", "", 0, "天气预报说明晚有雨", "", False),
    (3, "event", "家庭聚餐", "18:30", "20:30", 1440, "订了望江楼湘菜馆，8 个人", "", False),
    (5, "event", "孩子学校家长会", "14:00", "16:00", 60, "三年级二班", "", False),
    (None, "todo", "买菜：西红柿、鸡蛋、小葱", "", "", None, "", "", False),
]

DRAFT = {
    "kind": "email",
    "scene": "leave",
    "tone": "formal",
    "to": "王经理",
    "points": "明天下午要带妈妈去医院复查，请半天假，手头的周报今晚发出",
    "subject": "请假申请：明天下午半天",
    "content": "王经理您好：\n\n我明天下午需要陪母亲去医院复查，想请半天假（明天 13:00～18:00）。"
    "手头的周报我今晚整理好发给您，其他工作已和同事交接，有急事可以随时电话联系我。\n\n给您添麻烦了，谢谢！\n\n【姓名】\n【日期】",
}


def demo_resident(db: Session) -> Resident | None:
    return db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    me = demo_resident(db)
    if me is None:
        return
    today = cn_date(now)
    created = now - timedelta(days=2)
    for days, kind, title, at, end, before, note, said, done in ITEMS:
        item = AssistantItem(resident_id=me.id, said=said, created_at=created)
        fields = {
            "kind": kind,
            "title": title,
            "note": note,
            "day": today + timedelta(days=days) if days is not None else None,
            "time": at,
            "end_time": end,
            "remind_before": before,
        }
        apply(item, fields, now)
        if done:
            item.done, item.done_at = True, now - timedelta(hours=rng.randint(1, 3))
        db.add(item)
    db.add(AssistantDraft(resident_id=me.id, created_at=now - timedelta(days=1), **DRAFT))


def main() -> None:
    """已有库补灌：演示居民还没有私人助理事项时才灌。"""
    from ..db import SessionLocal
    from ..schema import ensure_up_to_date
    from ..timeutil import utcnow
    from . import SEED

    ensure_up_to_date()
    with SessionLocal() as db:
        me = demo_resident(db)
        if me is None:
            print("没有演示居民（1栋），先灌演示数据")
            return
        if db.scalar(select(AssistantItem.id).where(AssistantItem.resident_id == me.id).limit(1)):
            print("演示居民已有私人助理事项，不重复灌")
            return
        seed(db, random.Random(f"{SEED}:assistant"), utcnow())
        db.commit()
        print(f"灌好了：{me.name} 的 {len(ITEMS)} 条事项、1 份草稿")


if __name__ == "__main__":
    main()
