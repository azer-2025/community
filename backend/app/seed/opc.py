"""社区 OPC 演示数据（D-124）：10 位主理人（8 家已入驻、1 家审核中、1 家没通过）、他们接过并解决的需求、
几条等人接的需求、3 个共享空间和近几天的预约、4 场活动和报名。

主理人主页上的「完成需求」是现算的：这里给每家已入驻的主理人灌几条他被选中、已解决的需求帖，数字就来自这些帖子。
"""

import random
from datetime import UTC, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.community import CommunityHelpOffer, CommunityMessage, CommunityPointLog, CommunityPost
from ..models.houses import Resident
from ..models.opc import OpcBooking, OpcEvent, OpcSignup, OpcSpace, OpcStudio
from ..models.staff import Staff
from ..rules.community import THANKS_POINTS
from ..rules.opc import SLOTS
from ..services import community
from ..timeutil import CN, cn_date

REQUIRES = ("houses", "staff", "community")

# (昵称, 工作室名, 领域, 简介, [(服务, 价格)], [标签], 状态, 解决过的需求)
STUDIOS = [
    (
        "林晓设计",
        "晓林设计工作室",
        "design",
        "做了 8 年平面设计，前 4A 广告公司美术。现在在家接单，海报、logo、菜单、婚礼请柬都做，楼下小店的招牌也是我画的。",
        [("海报设计", "200 元起"), ("Logo 设计", "800 元起"), ("菜单 / 价目表", "150 元"), ("请柬喜帖", "100 元起")],
        ["改到满意", "当天出初稿"],
        "approved",
        [
            ("帮忙做个超市开业海报", "楼下小超市下周开业，想要一张 A1 的海报，喜庆点。", "other"),
            ("孩子幼儿园要一个班徽", "大班毕业，老师让家长帮忙设计个班徽，有偿。", "other"),
            ("广场舞队想要个队服图案", "我们队叫「汉阳澍夕阳红」，想印在 T 恤上。", "other"),
            ("老人 80 大寿想做个电子请柬", "下个月给我爸过 80 大寿，想做个能发微信的请柬。", "other"),
        ],
    ),
    (
        "阿杰写代码",
        "小杰数字工作室",
        "dev",
        "前大厂后端，现在自己接小程序和网站。小店点单小程序、预约系统、Excel 自动化都做过，社区里的店优惠。",
        [("点单小程序", "3000 元起"), ("企业官网", "2000 元起"), ("Excel 自动化", "300 元起")],
        ["可开发票", "一年免费维护"],
        "approved",
        [
            ("店里想做个会员积分小程序", "我在小区门口开奶茶店，想让老顾客扫码积分。", "ask"),
            ("每月对账表格太麻烦了", "家里开五金店，每月对账要两天，有没有办法自动算。", "ask"),
        ],
    ),
    (
        "陈陈拍照",
        "光影小陈摄影",
        "media",
        "社区里的摄影师，证件照、全家福、宝宝周岁、活动跟拍都接。上门拍，修图快。",
        [
            ("证件照（含精修）", "40 元"),
            ("全家福上门拍", "399 元"),
            ("活动跟拍", "300 元/小时"),
            ("短视频剪辑", "150 元/条"),
        ],
        ["上门拍摄", "两天出片"],
        "approved",
        [
            ("孩子入学要证件照", "要白底一寸照，小区里有人能拍吗？", "hand"),
            ("想给爸妈拍张全家福", "过年一家人难得聚齐，想在小区花园拍几张。", "hand"),
            ("社区运动会需要拍照", "楼栋组织的趣味运动会，想找人帮忙拍拍。", "hand"),
            ("老照片想翻拍存下来", "家里有一本老相册，想翻拍成电子版。", "hand"),
            ("宝宝周岁想拍一组照片", "下周六周岁，想在家里拍。", "hand"),
        ],
    ),
    (
        "苏苏的笔",
        "苏苏文案社",
        "write",
        "前杂志编辑，现在帮小店写公众号、小红书笔记，也帮人改简历、写申请材料。",
        [("公众号代写", "300 元/篇"), ("小红书运营", "1500 元/月"), ("简历精修", "200 元")],
        ["编辑出身", "懂本地店"],
        "approved",
        [
            ("帮忙改一下求职简历", "想换工作，简历写得太干，求帮忙润色。", "ask"),
            ("烘焙店想做小红书", "刚开的烘焙小店，不会写笔记，想找人代运营。", "ask"),
        ],
    ),
    (
        "王老师",
        "王老师小学数学",
        "edu",
        "退休小学数学老师，教了 30 年。现在在家带几个孩子做作业、讲思路，不刷题。",
        [("小学数学辅导", "80 元/小时"), ("暑期思维课", "1200 元/期")],
        ["退休教师", "小班 3 人"],
        "approved",
        [
            ("三年级数学应用题总是错", "孩子一到应用题就不会，想找老师讲讲思路。", "ask"),
            ("暑假想给孩子找个托管", "双职工，暑假白天想找地方写作业。", "ask"),
            ("孩子分数学不明白", "四年级分数，讲了好几遍还是不懂。", "ask"),
        ],
    ),
    (
        "芳姐烘焙",
        "芳姐私房烘焙",
        "craft",
        "在家做蛋糕和面包，用动物奶油、不加防腐剂。生日蛋糕提前两天订，小区内免费送。",
        [("生日蛋糕 6 寸", "168 元"), ("吐司面包", "25 元"), ("烘焙体验课", "98 元/人")],
        ["动物奶油", "小区内配送"],
        "approved",
        [
            ("老人生日想订个低糖蛋糕", "我妈有点血糖高，想订个少糖的蛋糕。", "other"),
            ("孩子班级活动要 30 个纸杯蛋糕", "周五班级活动，想订 30 个小蛋糕。", "other"),
        ],
    ),
    (
        "刘会计",
        "刘姐财税服务",
        "consult",
        "注册会计师，做了 15 年账。给个体户、小公司记账报税，也帮居民算个税、办退税。",
        [("个体户记账报税", "200 元/月"), ("个税汇算", "50 元"), ("注册个体户", "300 元")],
        ["注册会计师", "免费咨询 15 分钟"],
        "approved",
        [
            ("个税汇算不会弄", "今年有两份工资，个税汇算看不懂。", "ask"),
            ("想注册个个体户", "打算在家接设计单，要不要办营业执照？", "ask"),
        ],
    ),
    (
        "小周剪辑",
        "周末视频工作室",
        "media",
        "做短视频剪辑和抖音账号代运营，帮好几家社区小店拍过探店视频。",
        [("探店视频", "500 元/条"), ("抖音代运营", "2000 元/月")],
        ["懂流量", "三天交片"],
        "approved",
        [("理发店想拍个抖音", "小区门口理发店，想拍几条短视频引流。", "other")],
    ),
    (
        "安妮",
        "安妮英语角",
        "edu",
        "英语专业八级，在外企做过翻译。想在社区开小班口语课，也接文件翻译。",
        [("少儿英语口语", "100 元/小时"), ("文件翻译", "150 元/千字")],
        ["专八", "外企翻译"],
        "pending",
        [],
    ),
    (
        "老马修车",
        "老马电动车修理",
        "other",
        "修电动车、自行车，换电池换胎。",
        [("修电动车", "面议")],
        [],
        "rejected",
        [],
    ),
]
REJECT_REASON = "简介和服务写得太简单，补上从业经历、收费标准，再说明在哪里修（楼道里不能修车）"

# 等人接的需求（发需求的是普通居民）
OPEN_NEEDS = [
    ("想找人做个家族群的年终相册", "一家人一年的照片，想做成能翻页的电子相册，过年发群里。", "other"),
    ("五金店想上美团外卖，不会弄", "店里想开外卖，上架商品、拍图都不会，求懂的邻居帮帮。", "ask"),
    ("小区读书会需要一张活动海报", "每月一次读书会，想要一张好看点的海报贴在电梯里。", "other"),
    ("孩子想学吉他，有没有老师", "初二，想周末学吉他，最好在小区附近。", "ask"),
]

# (名称, 类型, 座位, 位置, 设施)
SPACES = [
    ("共享工位区", "desk", 12, "社区服务中心 2 楼东侧", ["WiFi", "打印机", "储物柜", "咖啡"]),
    ("洽谈室", "room", 6, "社区服务中心 2 楼 201", ["投屏", "白板"]),
    ("直播间", "room", 2, "社区服务中心 2 楼 203", ["补光灯", "声卡", "绿幕"]),
]

# (标题, 类型, 几天后, 几点开始, 时长小时, 地点, 主讲, 简介, 名额, 已报)
EVENTS = [
    (
        "AI 工具实战：一个人也能接设计单",
        "class",
        2,
        "19:30",
        2,
        "社区服务中心 2 楼洽谈室",
        "晓林设计工作室",
        "用 AI 出初稿、改稿、做提案，一个人怎么把效率翻倍。带上电脑。",
        20,
        14,
    ),
    (
        "OPC 主理人周五茶话会",
        "salon",
        4,
        "15:00",
        2,
        "社区服务中心 2 楼共享工位区",
        "社区运营 小张",
        "新老主理人认识一下，聊聊这个月接了什么单、踩了什么坑。有茶有点心。",
        30,
        11,
    ),
    (
        "个体户怎么记账报税",
        "class",
        6,
        "10:00",
        1.5,
        "社区服务中心 2 楼洽谈室",
        "刘姐财税服务",
        "注册个体户要不要办执照、每月怎么报税、哪些钱能抵扣，讲完现场答疑。",
        15,
        15,
    ),
    (
        "社区商户 × 主理人 供需对接会",
        "match",
        9,
        "14:30",
        2,
        "社区服务中心 1 楼多功能厅",
        "物业 · 社区运营",
        "小区周边 12 家商户带着需求来：做海报、拍视频、写公众号、做小程序，主理人现场接单。",
        40,
        9,
    ),
]

BOOKINGS = 14  # 近 3 天随机灌这么多预约


def _cn(day, hhmm: str) -> datetime:
    return datetime.combine(day, time.fromisoformat(hhmm), CN).astimezone(UTC).replace(tzinfo=None)


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    residents = list(db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)))
    if len(residents) < 30:
        return
    staff = db.scalar(select(Staff).order_by(Staff.id))
    me = residents[0]
    owners = rng.sample(residents[3:], len(STUDIOS))  # 演示账号（第一位居民）自己不开工作室，留给他去申请入驻
    others = [r for r in residents if r not in owners]

    for k, (nick, name, field, intro, services, tags, status, solved) in enumerate(STUDIOS):
        owner = owners[k]
        community.profile_of(db, owner).nickname = nick
        joined = now - timedelta(days=rng.randint(12, 120))
        studio = OpcStudio(
            resident_id=owner.id,
            name=name,
            field=field,
            intro=intro,
            services=[{"name": n, "price": p} for n, p in services],
            tags=tags,
            status=status,
            reject_reason=REJECT_REASON if status == "rejected" else "",
            created_at=joined - timedelta(days=1),
            updated_at=now - timedelta(hours=5) if status != "approved" else joined - timedelta(days=1),
        )
        if status in ("approved", "rejected") and staff:
            studio.reviewed_by, studio.reviewed_at = staff.id, joined
        if status == "approved":
            studio.approved_at = joined
        db.add(studio)

        for j, (title, body, kind) in enumerate(solved):
            asker = rng.choice([r for r in others if r.id != owner.id])
            when = now - timedelta(days=rng.randint(1, 28), hours=rng.randint(0, 12))
            post = CommunityPost(
                kind="help", resident_id=asker.id, title=title, body=body, help_kind=kind, created_at=when
            )
            db.add(post)
            db.flush()
            line = CommunityHelpOffer(post_id=post.id, resident_id=owner.id, created_at=when + timedelta(minutes=25))
            db.add(line)
            db.flush()
            for m, (who, text) in enumerate(
                [
                    (owner, f"你好，我是「{name}」的主理人，这个我能做"),
                    (asker, "太好了，怎么收费？"),
                    (owner, services[0][1]),
                ]
            ):
                db.add(
                    CommunityMessage(
                        offer_id=line.id,
                        resident_id=who.id,
                        body=text,
                        created_at=line.created_at + timedelta(minutes=m * 4),
                        read_at=line.created_at + timedelta(minutes=m * 4 + 1),
                    )
                )
            post.status, post.helper_id = "solved", owner.id
            post.solved_at, post.thanked = when + timedelta(days=1 + j % 2), True
            post.like_count = rng.randint(1, 9)
            community.profile_of(db, owner).points += THANKS_POINTS
            db.add(
                CommunityPointLog(
                    resident_id=owner.id,
                    points=THANKS_POINTS,
                    reason=f"帮邻居：{title}"[:60],
                    post_id=post.id,
                    created_at=post.solved_at,
                )
            )

    for title, body, kind in OPEN_NEEDS:
        asker = rng.choice(others[1:])
        when = now - timedelta(hours=rng.randint(2, 40))
        db.add(
            CommunityPost(kind="help", resident_id=asker.id, title=title, body=body, help_kind=kind, created_at=when)
        )

    spaces = []
    for i, (name, kind, seats, place, facilities) in enumerate(SPACES):
        s = OpcSpace(name=name, kind=kind, seats=seats, place=place, facilities=facilities, sort=i)
        db.add(s)
        spaces.append(s)
    db.flush()
    today = cn_date(now)
    taken: set[tuple] = set()
    for _ in range(BOOKINGS):
        space = rng.choice(spaces)
        day = today + timedelta(days=rng.randint(0, 2))
        slot = rng.choice(list(SLOTS))
        who = rng.choice(owners[:8])
        if _cn(day, SLOTS[slot][1]) <= now or (space.id, day, slot, who.id) in taken:
            continue
        if space.kind == "room" and any(t[:3] == (space.id, day, slot) for t in taken):
            continue
        taken.add((space.id, day, slot, who.id))
        db.add(
            OpcBooking(space_id=space.id, resident_id=who.id, day=day, slot=slot, created_at=now - timedelta(hours=3))
        )

    for title, kind, days, start, hours, place, host, intro, cap, signed in EVENTS:
        starts = _cn(today + timedelta(days=days), start)
        e = OpcEvent(
            title=title,
            kind=kind,
            starts_at=starts,
            ends_at=starts + timedelta(hours=hours),
            place=place,
            host=host,
            intro=intro,
            capacity=cap,
            created_at=now - timedelta(days=5),
        )
        db.add(e)
        db.flush()
        for r in rng.sample([r for r in residents if r.id != me.id], signed):
            db.add(OpcSignup(event_id=e.id, resident_id=r.id, created_at=now - timedelta(hours=rng.randint(1, 90))))
    db.flush()
