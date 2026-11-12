"""学情周报演示数据（D-135）：社区托管、兴趣班 6 家演示机构；演示孩子「小雨」上一周的周报已经生成过一份。

点评是写好的演示文字（正式生成时由模型写）。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.study import ChildGuardian, ChildProfile
from ..models.weekly import WeeklyOrg, WeeklyReport
from ..services.weekly import pick_orgs, summary, week_start_of
from ..timeutil import cn_date, cn_day_start

REQUIRES = ("study", "speaking", "essay", "picturebook")

ORGS = [
    (
        "托管",
        "汉阳澍社区四点半课堂",
        ["作业辅导", "数学", "阅读"],
        6,
        12,
        "社区服务中心二楼",
        "周一至周五 16:30–18:30",
        "公益，每月 100 元材料费",
        "027-8461 2301",
        "社区和街道合办，放学后接孩子到社区写作业，大学生志愿者辅导。",
    ),
    (
        "托管",
        "阳光小屋晚托中心",
        ["作业辅导", "语文", "数学"],
        6,
        12,
        "汉阳澍 3 栋底商 108",
        "周一至周五 16:00–19:30",
        "每月 1280 元（含晚餐）",
        "027-8461 5520",
        "老师一对多辅导作业，提供晚餐，19:30 前家长接。",
    ),
    (
        "兴趣班",
        "小橡树英语口语社",
        ["英语", "英语口语"],
        5,
        12,
        "邻里中心 B 座 3 楼",
        "周六 9:00–11:00",
        "每期 12 次 1680 元",
        "027-8461 7788",
        "外教和中教搭班，情景对话、绘本英文剧场，8 人小班。",
    ),
    (
        "兴趣班",
        "墨香少儿作文馆",
        ["作文", "阅读", "语文"],
        7,
        15,
        "邻里中心 B 座 2 楼",
        "周日 14:00–16:00",
        "每期 10 次 1500 元",
        "027-8461 6633",
        "先读后写，带孩子观察生活、积累素材，每次课当堂成文并面批。",
    ),
    (
        "兴趣班",
        "社区绘本馆亲子阅读会",
        ["阅读", "绘本"],
        3,
        9,
        "社区图书室",
        "每周六 15:00–16:00",
        "免费，需提前报名",
        "027-8461 2300",
        "志愿者故事妈妈带读绘本，读完做手工，家长可以陪同。",
    ),
    (
        "兴趣班",
        "思维小达人数学营",
        ["数学", "思维"],
        7,
        13,
        "汉阳澍 5 栋会所",
        "周六 14:00–15:30",
        "每期 12 次 1800 元",
        "027-8461 9090",
        "用游戏和动手操作学数学，培养解题思路，不超前不刷题。",
    ),
]

COMMENT = (
    "小雨这周学习很规律，七天里有五天打开了学习服务，每次二三十分钟，节奏很好。数学题问了不少，"
    "大部分都在成长伙伴的引导下自己想出来了，乘除法越来越熟练。英语口语练了自我介绍和点餐两个场景，"
    "敢开口、句子也比较完整，就是「a / an」这类小细节还要注意。作文《我的好朋友》选材真实，"
    "如果能把事情经过写得再细一点会更打动人。整体来看，小雨愿意主动学、坚持得也不错，值得表扬。"
)
ADVICE = [
    "每天睡前陪小雨读一本绘本，读完让她用自己的话讲一遍故事。",
    "周末吃饭点菜时，让小雨用英语说一句「I'd like…」，把口语用起来。",
    "写作文前先和小雨聊聊要写的那件事，问问「当时谁说了什么、你怎么想的」。",
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    for kind, name, tags, low, high, address, hours, price, phone, intro in ORGS:
        db.add(
            WeeklyOrg(
                kind=kind,
                name=name,
                tags=tags,
                age_min=low,
                age_max=high,
                address=address,
                hours=hours,
                price=price,
                phone=phone,
                intro=intro,
            )
        )
    db.flush()
    child = db.scalars(select(ChildProfile).where(ChildProfile.nickname == "小雨").order_by(ChildProfile.id)).first()
    if child is None:
        return
    db.refresh(child)
    last_week = week_start_of(cn_date(now)) - timedelta(days=7)
    data = summary(db, child, last_week)
    parent = db.scalar(select(ChildGuardian.resident_id).where(ChildGuardian.child_id == child.id))
    db.add(
        WeeklyReport(
            child_id=child.id,
            week_start=last_week,
            data=data,
            comment=COMMENT,
            advice=ADVICE,
            org_ids=[o.id for o in pick_orgs(db, child, data)],
            created_by=parent,
            created_at=cn_day_start(last_week + timedelta(days=6)) + timedelta(hours=20),
        )
    )
