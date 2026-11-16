"""社区治理演示数据（D-147）：随手拍报事（各种进度，有演示账号自己报的，也有邻居报的、有人点了「我也遇到了」）、
置顶一条公告、志愿活动（招募中的、报满的、已经结束的）和演示账号的志愿记录（累计时长、徽章）。

报事照片、办结照片没有演示图（不编造照片），页面上就是没有照片的样子。
测试服务器的库已经有数据、seed 只在空库跑：用 backfill(db) 在现有库上补灌，已经有报事 / 志愿活动的就跳过那一块。
"""

import random
from datetime import datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.gov import (
    GovNoticePin,
    GovReport,
    GovReportEvent,
    GovReportMetoo,
    GovVolunteer,
    GovVolunteerSignup,
)
from ..models.houses import Building, House, Resident
from ..models.notices import Notice
from ..models.staff import Staff
from ..rules import gov as rules
from ..timeutil import cn_date, utcnow

REQUIRES = ("houses", "staff", "notices")
DEMO_BUILDING = "1栋"

# (谁报的：demo / 邻居, 分类, 在哪, 地点说明, 一句话, 几小时前报的, 进度 [(状态, 几小时后, 说明)], 我也遇到了几人, 公开)
REPORTS = [
    (
        "demo",
        "light",
        "3栋",
        "东侧小路",
        "3 栋东边小路的路灯坏了一个多星期，晚上黑乎乎的，老人走路怕摔",
        30,
        [("accepted", 2, "已转物业电工，明天上午来换灯头"), ("processing", 20, "电工已到现场，在换灯头和镇流器")],
        4,
        True,
    ),
    (
        "demo",
        "road",
        "中心花园",
        "北边入口",
        "花园北边入口的井盖踩上去会晃，有点松动，小孩跑过去很危险",
        80,
        [
            ("accepted", 1, "已安排维修，先放了警示锥"),
            ("done", 26, "井盖底座重新垫平、换了防震圈，踩上去不晃了"),
        ],
        6,
        True,
    ),
    (
        "demo",
        "noise",
        "5栋",
        "楼下",
        "5 栋楼下最近每天晚上 10 点多还有人放音乐跳舞，声音很大",
        5,
        [],
        0,
        False,
    ),
    (
        "nb",
        "garbage",
        "垃圾分类站",
        "",
        "垃圾分类站旁边堆了好多装修垃圾，好几天没人清，味道很大",
        18,
        [("accepted", 3, "已联系清运公司，后天统一清运")],
        9,
        True,
    ),
    (
        "nb",
        "parking",
        "小区南门",
        "消防通道",
        "南门消防通道上天天停着两辆车，救护车都进不来",
        40,
        [("accepted", 1, "保安已贴提醒单"), ("processing", 6, "已联系车主，约好今天挪走")],
        12,
        True,
    ),
    (
        "nb",
        "green",
        "8栋",
        "单元门口",
        "8 栋门口的树枝长得太长，挡住了单元门的灯，也刮到人",
        60,
        [("accepted", 2, "绿化班组已排期"), ("done", 30, "多余树枝已修剪，单元门灯能照到了")],
        3,
        True,
    ),
    (
        "nb",
        "facility",
        "健身广场",
        "",
        "健身广场的漫步机有个踏板断了，螺丝露在外面",
        3,
        [],
        2,
        True,
    ),
    (
        "nb",
        "safety",
        "地下车库",
        "B 区出口",
        "地下车库 B 区出口有电动车在私拉电线充电，太危险了",
        9,
        [("accepted", 1, "网格员已到现场劝离，正在找车主")],
        5,
        True,
    ),
]

# (活动名, 类别, 地点, 第几天（负数是已经结束的）, 北京时间几点开始, 几小时, 要几人, 已报几人（不含演示账号）, 演示账号报了, 组织人, 介绍)
VOLUNTEERS = [
    (
        "周六清扫中心花园",
        "clean",
        "中心花园集合",
        2,
        9,
        2,
        12,
        7,
        True,
        "社区党群服务站",
        "捡拾垃圾、清理花坛落叶。手套、夹子、垃圾袋社区准备，穿方便活动的衣服来就行。",
    ),
    (
        "陪独居老人聊聊天",
        "elder",
        "1 栋架空层活动室",
        3,
        15,
        2,
        8,
        5,
        False,
        "社区党群服务站",
        "陪 1、2 栋的独居老人聊天、教用手机视频，结束后一起包饺子。",
    ),
    (
        "垃圾分类站点值守",
        "civil",
        "垃圾分类站",
        4,
        7,
        2,
        6,
        6,
        False,
        "物业服务中心",
        "早高峰在分类站提醒邻居分类投放，有不清楚的帮忙指一指。",
    ),
    (
        "四点半课堂作业辅导",
        "kids",
        "社区服务站二楼",
        5,
        16,
        2,
        5,
        2,
        False,
        "社区党群服务站",
        "陪放学的孩子写作业，会辅导小学数学、语文的邻居优先。",
    ),
    (
        "夜间平安巡逻",
        "safety",
        "小区南门保安亭",
        6,
        20,
        2,
        10,
        4,
        False,
        "网格员",
        "跟着保安和网格员绕小区走一圈，看看楼道杂物、电动车充电、门禁。",
    ),
    ("中心花园清扫", "clean", "中心花园集合", -6, 9, 2, 12, 11, True, "社区党群服务站", "捡拾垃圾、清理落叶。"),
    (
        "重阳节陪老人体检",
        "elder",
        "社区卫生服务站",
        -20,
        8,
        3,
        10,
        9,
        True,
        "社区卫生服务中心",
        "帮老人排队、取单、扶上扶下。",
    ),
    ("楼道杂物清理", "clean", "2 栋各楼层", -13, 14, 3, 8, 6, True, "物业服务中心", "帮老人把楼道杂物搬下楼。"),
    ("便民理发义剪", "help", "健身广场", -27, 9, 3, 6, 5, True, "社区党群服务站", "帮忙排号、维持秩序、打扫碎发。"),
    ("暑期护苗安全课", "kids", "社区服务站二楼", -45, 15, 2, 6, 6, True, "社区党群服务站", "给孩子讲防溺水、防拐骗。"),
    ("电动车充电劝导", "civil", "各栋单元门口", -34, 19, 2, 8, 7, False, "网格员", "提醒电动车不进楼、不私拉电线。"),
]


def _demo(db: Session) -> Resident | None:
    return db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()


def _building(db: Session, r: Resident) -> str:
    house = db.get(House, r.house_id)
    b = db.get(Building, house.building_id) if house else None
    return b.name if b else ""


def reports(db: Session, rng: random.Random, now: datetime, demo: Resident, others: list[Resident]) -> None:
    staff = db.scalars(select(Staff).where(Staff.role.in_(rules.HANDLER_ROLES)).order_by(Staff.id)).first()
    for who, category, near, place, text, ago, steps, metoo, public in REPORTS:
        reporter = demo if who == "demo" else rng.choice(others)
        at = now - timedelta(hours=ago)
        status = steps[-1][0] if steps else "submitted"
        last = at + timedelta(hours=steps[-1][1]) if steps else at
        r = GovReport(
            resident_id=reporter.id,
            building=_building(db, reporter),
            near=near,
            place=place,
            category=category,
            category_by=rng.choice(("ai", "resident")),
            text=text,
            public=public,
            status=status,
            created_at=at,
            updated_at=min(last, now),
            done_at=min(last, now) if status == "done" else None,
        )
        db.add(r)
        db.flush()
        db.add(GovReportEvent(report_id=r.id, status="submitted", created_at=at))
        for step, after, note in steps:
            db.add(
                GovReportEvent(
                    report_id=r.id,
                    status=step,
                    note=note,
                    staff_id=staff.id if staff else None,
                    created_at=min(at + timedelta(hours=after), now),
                )
            )
        pool = [o for o in [demo, *others] if o.id != reporter.id]
        for fan in rng.sample(pool, min(metoo, len(pool))):
            db.add(
                GovReportMetoo(report_id=r.id, resident_id=fan.id, created_at=at + timedelta(hours=rng.uniform(0, ago)))
            )
        r.metoo_count = min(metoo, len(pool))


def volunteers(db: Session, rng: random.Random, now: datetime, demo: Resident, others: list[Resident]) -> None:
    for title, kind, place, day, hour, hours, need, signed, mine, organizer, intro in VOLUNTEERS:
        start = datetime.combine(cn_date(now) + timedelta(days=day), time(hour)) - timedelta(hours=8)  # 库里存 UTC
        v = GovVolunteer(
            title=title,
            kind=kind,
            place=place,
            start_at=start,
            end_at=start + timedelta(hours=hours),
            need=need,
            hours=hours,
            organizer=organizer,
            contact="027-84661234",
            intro=intro,
            created_at=min(start, now) - timedelta(days=7),
        )
        db.add(v)
        db.flush()
        takers = rng.sample(others, min(signed, len(others))) + ([demo] if mine else [])
        for t in takers[: v.need]:
            db.add(
                GovVolunteerSignup(
                    volunteer_id=v.id,
                    resident_id=t.id,
                    created_at=v.created_at + timedelta(hours=rng.uniform(1, 100)),
                )
            )


def pin_notice(db: Session) -> None:
    first = db.scalars(
        select(Notice).where(Notice.published, Notice.kind == "notice").order_by(Notice.created_at.desc())
    ).first()
    if first and not db.scalar(select(GovNoticePin).where(GovNoticePin.notice_id == first.id)):
        db.add(GovNoticePin(notice_id=first.id))


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    demo = _demo(db)
    if demo is None:
        return
    others = list(db.scalars(select(Resident).where(Resident.activated, Resident.id != demo.id).order_by(Resident.id)))
    if not others:
        return
    reports(db, rng, now, demo, others)
    volunteers(db, rng, now, demo, others)
    pin_notice(db)


def backfill(db: Session) -> str:
    """在已有数据的库上补灌（测试服务器用）：没有报事的补报事，没有志愿活动的补志愿活动，没有置顶的置顶最新一条公告。"""
    demo = _demo(db)
    if demo is None:
        return "没有演示账号（1栋已激活的居民），没补"
    others = list(db.scalars(select(Resident).where(Resident.activated, Resident.id != demo.id).order_by(Resident.id)))
    rng, now, done = random.Random(147), utcnow(), []
    if not db.scalar(select(GovReport.id).limit(1)):
        reports(db, rng, now, demo, others)
        done.append(f"报事 {len(REPORTS)} 条")
    if not db.scalar(select(GovVolunteer.id).limit(1)):
        volunteers(db, rng, now, demo, others)
        done.append(f"志愿活动 {len(VOLUNTEERS)} 个")
    if not db.scalar(select(GovNoticePin.id).limit(1)):
        pin_notice(db)
        done.append("置顶公告")
    db.commit()
    return "补了：" + "、".join(done) if done else "都有了，没补"
