"""接单赚钱演示数据（D-124、D-140）：10 位手艺人（8 位已上线、其中 2 位社区推荐，1 位审核中、1 位没通过）、
他们接过并解决的需求、几条等人接的需求。

手艺人主页上的「帮过几次」是现算的：这里给每位已上线的手艺人灌几条他被选中、已解决的需求帖，数字就来自这些帖子。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.community import CommunityHelpOffer, CommunityMessage, CommunityPointLog, CommunityPost
from ..models.houses import Resident
from ..models.opc import OpcStudio
from ..models.staff import Staff
from ..rules.community import THANKS_POINTS
from ..services import community

REQUIRES = ("houses", "staff", "community")

# (昵称, 招牌名, 分类, 简介, 有空的时间, [(活儿, 价格)], [标签], 状态, 解决过的需求, 推荐)
STUDIOS = [
    (
        "老马师傅",
        "老马家电维修",
        "repair",
        "在家电厂干了 20 年维修，退休了在小区里帮邻居修修。空调加氟、洗衣机不脱水、热水器打不着火都能看，换下来的零件给你看。",
        "每天上午、周末全天",
        [("空调清洗加氟", "上门 50 元起"), ("洗衣机维修", "上门 30 元起"), ("通下水", "40 元"), ("装灯具", "20 元/个")],
        ["老师傅", "小区内上门"],
        "approved",
        [
            ("洗衣机脱水响得厉害", "滚筒洗衣机一脱水就咣咣响，有懂的邻居帮忙看看吗？", "errand"),
            ("卫生间下水堵了", "洗手池下水特别慢，通了几次都不行。", "errand"),
            ("客厅吊灯想换个新的", "灯买好了，家里没人会装。", "errand"),
            ("热水器打不着火", "燃气热水器点了好几次都打不着。", "errand"),
            ("空调不制冷了", "开了半小时还是热风，是不是要加氟？", "errand"),
        ],
        True,
    ),
    (
        "芳姐烘焙",
        "芳姐私房烘焙",
        "craft",
        "在家做蛋糕和面包，用动物奶油、不加防腐剂。生日蛋糕提前两天订，小区内免费送。",
        "提前两天约，每天都做",
        [("生日蛋糕 6 寸", "168 元"), ("吐司面包", "25 元"), ("低糖蛋糕", "188 元")],
        ["动物奶油", "小区内配送"],
        "approved",
        [
            ("老人生日想订个低糖蛋糕", "我妈有点血糖高，想订个少糖的蛋糕。", "other"),
            ("孩子班级活动要 30 个纸杯蛋糕", "周五班级活动，想订 30 个小蛋糕。", "other"),
            ("周末想学做面包", "想跟会做的邻居学一次，愿意付材料费。", "other"),
        ],
        True,
    ),
    (
        "王老师",
        "王老师小学数学",
        "edu",
        "退休小学数学老师，教了 30 年。现在在家带几个孩子做作业、讲思路，不刷题。",
        "工作日 16:30 以后、周六上午",
        [("小学数学辅导", "80 元/小时"), ("作业陪写", "50 元/小时")],
        ["退休教师", "小班 3 人"],
        "approved",
        [
            ("三年级数学应用题总是错", "孩子一到应用题就不会，想找老师讲讲思路。", "errand"),
            ("暑假想给孩子找个托管", "双职工，暑假白天想找地方写作业。", "errand"),
            ("孩子分数学不明白", "四年级分数，讲了好几遍还是不懂。", "errand"),
        ],
        False,
    ),
    (
        "张阿姨",
        "张阿姨家政",
        "clean",
        "做家政 10 年，打扫、收纳、擦玻璃都行，自带工具。住 3 栋，叫我很方便。",
        "工作日白天",
        [("日常保洁", "40 元/小时"), ("擦玻璃", "8 元/平米"), ("收纳整理", "60 元/小时")],
        ["自带工具", "做事细"],
        "approved",
        [
            ("过年前想大扫除", "三室一厅，想请人打扫一天。", "errand"),
            ("搬家后东西太乱了", "想找人帮忙收拾衣柜和厨房。", "errand"),
        ],
        False,
    ),
    (
        "陈陈拍照",
        "光影小陈摄影",
        "media",
        "社区里的摄影师，证件照、全家福、宝宝周岁都接。上门拍，修图快。",
        "周末全天、工作日晚上",
        [("证件照（含精修）", "40 元"), ("全家福上门拍", "399 元"), ("老照片翻拍修复", "10 元/张")],
        ["上门拍摄", "两天出片"],
        "approved",
        [
            ("孩子入学要证件照", "要白底一寸照，小区里有人能拍吗？", "errand"),
            ("想给爸妈拍张全家福", "过年一家人难得聚齐，想在小区花园拍几张。", "errand"),
            ("老照片想翻拍存下来", "家里有一本老相册，想翻拍成电子版。", "errand"),
        ],
        False,
    ),
    (
        "小杰",
        "小杰电脑手机",
        "tech",
        "做 IT 的，下班帮邻居弄电脑手机：装软件、清病毒、换内存条，也耐心教老人用微信视频、手机挂号。",
        "工作日晚上、周末",
        [("电脑装系统", "80 元"), ("教老人用手机", "免费"), ("换内存 / 硬盘", "50 元工时")],
        ["教会为止", "老人免费"],
        "approved",
        [
            ("我妈想学用手机挂号", "老人不会用医院公众号，想找人教一下。", "errand"),
            ("电脑开机特别慢", "用了五年的笔记本，开机要五分钟。", "errand"),
        ],
        False,
    ),
    (
        "李姐",
        "李姐陪诊陪护",
        "care",
        "以前在医院做护工，现在帮邻居陪老人看病、取药、做检查，熟悉附近几家医院的流程。",
        "工作日白天，提前一天约",
        [("陪诊半天", "120 元"), ("代取药", "20 元/次"), ("陪老人散步", "30 元/小时")],
        ["做过护工", "熟悉医院"],
        "approved",
        [("老人要去医院复查", "我上班走不开，想请人陪老人去做个检查。", "errand")],
        False,
    ),
    (
        "刘会计",
        "刘姐财税代办",
        "consult",
        "注册会计师，做了 15 年账。给个体户记账报税，也帮居民算个税、办退税、填各种表。",
        "周末上午",
        [("个税汇算", "50 元"), ("个体户记账报税", "200 元/月"), ("帮填申请表", "免费咨询 15 分钟")],
        ["注册会计师"],
        "approved",
        [
            ("个税汇算不会弄", "今年有两份工资，个税汇算看不懂。", "errand"),
            ("想注册个个体户", "打算在家做烘焙，要不要办营业执照？", "errand"),
        ],
        False,
    ),
    (
        "安妮",
        "安妮英语角",
        "edu",
        "英语专业八级，在外企做过翻译。想在社区开小班口语课，也接文件翻译。",
        "周末下午",
        [("少儿英语口语", "100 元/小时"), ("文件翻译", "150 元/千字")],
        ["专八", "外企翻译"],
        "pending",
        [],
        False,
    ),
    (
        "老周",
        "老周修车",
        "repair",
        "修电动车、自行车，换电池换胎。",
        "",
        [("修电动车", "面议")],
        [],
        "rejected",
        [],
        False,
    ),
]
REJECT_REASON = "简介写得太简单，补上修了几年、收费标准，再说明在哪里修（楼道里不能修车、不能充电）"

# 等人接的需求（发需求的是普通居民）
OPEN_NEEDS = [
    ("想找人做个家族群的年终相册", "一家人一年的照片，想做成能翻页的电子相册，过年发群里。", "other"),
    ("冰箱冷藏室不凉了", "冷冻还行，冷藏室一点都不凉，有会修的邻居吗？", "errand"),
    ("借个婴儿推车用一周", "孩子奶奶来住几天，想借个推车带孙子下楼转转。", "borrow"),
    ("孩子想学吉他，有没有老师", "初二，想周末学吉他，最好在小区附近。", "errand"),
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    residents = list(db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)))
    if len(residents) < 30:
        return
    staff = db.scalar(select(Staff).order_by(Staff.id))
    owners = rng.sample(residents[3:], len(STUDIOS))  # 演示账号（第一位居民）自己不开主页，留给他去试
    others = [r for r in residents if r not in owners]

    pinned = 0
    for k, (nick, name, field, intro, available, services, tags, status, solved, pin) in enumerate(STUDIOS):
        owner = owners[k]
        community.profile_of(db, owner).nickname = nick
        joined = now - timedelta(days=rng.randint(12, 120))
        studio = OpcStudio(
            resident_id=owner.id,
            name=name,
            field=field,
            intro=intro,
            available=available,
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
        if pin:
            pinned += 1
            studio.pinned_at = now - timedelta(days=pinned)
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
                    (owner, f"你好，我是「{name}」，这个我能做"),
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

    db.flush()
