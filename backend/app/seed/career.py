"""社区招聘演示数据（A，D-136、D-148）：社区发布的 16 个岗位——社区岗位 6 个（居委会、物业、长者食堂、保洁、志愿、义诊帮工）、
周边商户 3 个、居民家里 3 个（社区上门核实过）、写字楼企业 4 个；演示登录的居民有一份简历、一次简历优化、
投过两个岗位（一个社区已转给用人方、一个约了面试）、登记过求职意向（社区推荐了一个岗位）、做过一场模拟面试。
发布方、岗位、薪资都是演示数据，不是真实招聘。

写字楼企业的岗位挂到库里已有的企业上（编号小于联调数据的 900001），没有就建 3 家演示企业。
已有库（测试服务器）补灌用 backfill(db)：没有社区、商户、居民家里的岗位才补，旧的企业岗位补上核实和离小区多远；
`python -m app.seed.career` 就是跑 backfill。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.career import (
    CareerApplication,
    CareerIntent,
    CareerInterview,
    CareerJob,
    CareerResume,
    CareerReview,
)
from ..models.enterprise import Enterprise
from ..timeutil import iso
from .assistant import demo_resident

REQUIRES = ("houses",)
FIXTURE_FIRST_ID = 900001  # app/fixtures 的联调企业从这个编号起，不挂演示岗位
VERIFIER = "社区招聘专员 刘敏"

ENTERPRISES = [
    ("武汉云帆数字科技有限公司", "9142010500000JOB01", "汉阳澍写字楼 A 座 1505", 60, "软件和信息技术服务业"),
    ("汉阳澍物业服务有限公司", "9142010500000JOB02", "汉阳澍写字楼 B 座 201", 120, "物业管理"),
    ("江城优选商贸有限公司", "9142010500000JOB03", "汉阳澍写字楼 A 座 906", 25, "批发和零售业"),
]


def _job(kind: str, publisher: str, title: str, category: str, work: str, salary: tuple, **kw) -> dict:
    lo, hi, unit = salary
    return {
        "publisher_kind": kind,
        "publisher": publisher,
        "title": title,
        "category": category,
        "work_type": work,
        "salary_min": lo,
        "salary_max": hi,
        "salary_unit": unit,
        **kw,
    }


# 社区、周边商户、居民家里的岗位（发布方是社区核实过的），days：几天前发布
LOCAL_JOBS = [
    _job(
        "community",
        "汉阳澍社区居委会",
        "社区网格员",
        "社区服务",
        "full",
        (3800, 4500, "月"),
        place="社区党群服务中心 1 楼",
        distance="小区南门旁",
        schedule="周一到周五 8:30-17:30，轮流周末值班",
        headcount=2,
        education="高中/中专",
        tags=["五险一金", "双休", "离家近"],
        description="负责 3～5 栋的网格：入户走访、登记居民信息、收集大家反映的问题、协助社区活动和政策宣传。",
        requirements="熟悉汉阳澍小区、会用智能手机填表，说话和气有耐心；本社区居民优先，45 岁以下。",
        days=2,
    ),
    _job(
        "community",
        "汉阳澍物业服务中心",
        "小区夜班保安",
        "后勤保洁",
        "full",
        (3500, 4000, "月"),
        place="小区北门岗亭",
        distance="小区里",
        schedule="做二休二，夜班 19:00-次日 7:00",
        headcount=2,
        tags=["包住宿", "夜班补贴", "五险"],
        description="夜间门岗值守、来访登记、每两小时巡逻一圈，遇到漏水、报警及时报给值班员。",
        requirements="身体健康，60 岁以下，能上夜班；有保安证或退伍军人优先。",
        days=5,
    ),
    _job(
        "community",
        "汉阳澍长者食堂",
        "食堂帮厨",
        "餐饮零售",
        "part",
        (25, None, "时"),
        place="2 栋底商 长者食堂",
        distance="小区里",
        schedule="每天 10:00-13:30，可只做工作日",
        headcount=2,
        tags=["包午餐", "离家近", "可做半天"],
        description="洗菜切配、给老人打饭、饭后收拾餐具和桌面。",
        requirements="爱干净、手脚麻利，有健康证（没有的社区带着去办）；退休阿姨叔叔也欢迎。",
        days=1,
    ),
    _job(
        "community",
        "汉阳澍物业服务中心",
        "楼道保洁（半天班）",
        "后勤保洁",
        "part",
        (1600, 1800, "月"),
        place="6～9 栋楼道和电梯",
        distance="小区里",
        schedule="每天 7:00-11:00，月休 4 天",
        headcount=1,
        tags=["半天班", "离家近"],
        description="6～9 栋楼道、电梯厅、扶手的日常清扫和擦拭，每周拖一次楼梯。",
        requirements="身体好、做事细心，65 岁以下；住在 6～9 栋的优先。",
        days=9,
    ),
    _job(
        "community",
        "汉阳澍社区居委会",
        "垃圾分类督导员",
        "社区服务",
        "volunteer",
        (50, None, "次"),
        place="各栋楼下垃圾投放点",
        distance="小区里",
        schedule="早 7:00-8:30 或晚 18:30-20:00，一周排 2～3 次",
        headcount=8,
        tags=["志愿补贴", "时间灵活", "可计志愿时长"],
        description="在投放点提醒大家分好类、帮老人把垃圾分好，记下破袋和混投的情况。",
        requirements="热心、愿意和邻居打交道，年龄不限，身体吃得消就行。",
        days=3,
    ),
    _job(
        "community",
        "汉阳澍社区居委会",
        "周末义诊活动帮工",
        "社区服务",
        "gig",
        (120, None, "天"),
        place="小区中心广场",
        distance="小区里",
        schedule="本周六 7:30-12:30，搭棚、维持排队、撤场",
        headcount=4,
        tags=["日结", "干完就结", "包早餐"],
        description="社区卫生服务中心来小区义诊：早上搭棚摆桌椅、帮老人排队取号，结束后撤场收拾。",
        requirements="能搬桌椅、说话和气，半天能站得住；18～65 岁。",
        days=0,
    ),
    _job(
        "shop",
        "汉阳澍菜鸟驿站",
        "驿站晚班理件员",
        "餐饮零售",
        "part",
        (20, None, "时"),
        place="4 栋底商 菜鸟驿站",
        distance="小区里",
        schedule="每天 18:00-21:00，周末可多排",
        headcount=1,
        tags=["晚班", "离家近", "学生可做"],
        description="快递上架、按货架号整理、帮来取件的居民找件，晚上关门前清点。",
        requirements="识字、会用手机扫码，能搬 20 斤的箱子；大学生、宝妈都可以。",
        days=4,
    ),
    _job(
        "shop",
        "麦香坊面包店（澍里商业街）",
        "面包店店员",
        "餐饮零售",
        "full",
        (3600, 4200, "月"),
        place="澍里商业街 12 号",
        distance="出东门步行 5 分钟",
        schedule="早晚两班轮换，月休 6 天",
        headcount=1,
        tags=["包两餐", "员工折扣", "可学烘焙"],
        description="收银、摆货、给顾客装袋，空闲时跟师傅学做简单的面包。",
        requirements="笑脸迎人、手脚勤快，有健康证或愿意办；做过门店的优先。",
        days=12,
    ),
    _job(
        "shop",
        "邻家优选超市",
        "周末理货零工",
        "餐饮零售",
        "gig",
        (150, None, "天"),
        place="汉阳大道 邻家优选超市（小区西门对面）",
        distance="出西门过马路",
        schedule="本周六、周日 8:00-17:00，做一天也行",
        headcount=3,
        tags=["日结", "包午餐", "干完就结"],
        description="大促前补货上架、整理货架、搬卸小件货物。",
        requirements="18～60 岁，能站一整天，听安排。",
        days=1,
    ),
    _job(
        "family",
        "5 栋 张奶奶家",
        "白天陪护老人",
        "家政护理",
        "part",
        (3000, 3500, "月"),
        place="5 栋",
        distance="小区里",
        schedule="周一到周六 9:00-17:00",
        headcount=1,
        tags=["家门口", "社区上门核实", "不住家"],
        description="陪 82 岁的奶奶说话、散步，做一顿午饭，提醒按时吃药；奶奶能自己走动，不用翻身护理。",
        requirements="性格开朗、有耐心，会做清淡家常菜；照顾过老人的优先，50～62 岁最合适。",
        days=2,
    ),
    _job(
        "family",
        "3 栋 李先生家",
        "小学数学家教",
        "其他",
        "part",
        (80, 100, "时"),
        place="3 栋",
        distance="小区里",
        schedule="每周二、周四 19:00-20:30",
        headcount=1,
        tags=["家门口", "社区上门核实", "按次结"],
        description="给四年级的孩子辅导数学作业、讲错题，每周和家长说一下进度。",
        requirements="大学在读或毕业，数学好、讲得清楚；退休老师更好。",
        days=6,
    ),
    _job(
        "family",
        "8 栋 陈女士家",
        "钟点工（打扫做饭）",
        "家政护理",
        "gig",
        (35, None, "时"),
        place="8 栋",
        distance="小区里",
        schedule="每周一、三、五 15:00-17:00",
        headcount=1,
        tags=["家门口", "社区上门核实", "周结"],
        description="三室两厅的日常打扫、洗晒衣服，做一顿三菜一汤的晚饭（两口人加一个孩子）。",
        requirements="干净利落、守时，会做湖北家常菜；做过家政的优先。",
        days=8,
    ),
]

# 写字楼企业的岗位：(第几家企业, 岗位, 分类, 月薪下限, 上限, 人数, 学历, 经验, 标签, 时间, 做什么, 要什么人, 几天前)
ENTERPRISE_JOBS = [
    (
        0,
        "前台行政",
        "行政文员",
        4000,
        5500,
        1,
        "大专",
        "1 年以上",
        ["双休", "五险一金", "离家近"],
        "周一到周五 9:00-18:00",
        "接待来访客人、收发快递、会议室安排、办公用品采购和登记，协助人事办入离职手续。",
        "形象端正、说话有条理，会用 Word、Excel；有前台或行政经验优先，社区居民优先。",
        4,
    ),
    (
        0,
        "新媒体运营",
        "设计运营",
        5000,
        8000,
        1,
        "大专",
        "不限",
        ["双休", "弹性上班"],
        "周一到周五 9:30-18:30，可弹性",
        "负责公司公众号、视频号日常内容，策划线上活动，统计数据写周报。",
        "文字功底好，会用剪映、稿定设计；做过公众号或短视频账号的优先。",
        11,
    ),
    (
        2,
        "电商客服",
        "销售客服",
        4000,
        6000,
        2,
        "不限",
        "不限",
        ["双休", "提成", "可居家办公"],
        "白班 9:00-18:00 或晚班 14:00-23:00",
        "在淘宝、抖音店铺回复顾客咨询，处理订单和售后。",
        "打字快（每分钟 50 字以上），会用电脑；有电商客服经验优先，宝妈可兼职。",
        10,
    ),
    (
        2,
        "仓库管理员",
        "其他",
        4200,
        5200,
        1,
        "高中/中专",
        "1 年以上",
        ["五险一金", "包午餐"],
        "周一到周六 8:30-17:30",
        "商品入库出库、盘点、整理货架，用系统登记库存。",
        "做事仔细，会用 Excel，能搬 20 斤左右的货。",
        13,
    ),
]

RESUME = """姓名：【姓名】  电话：【电话】
求职意向：行政文员 / 前台
工作经历：
2019-2024 在一家超市做收银和理货，后来当了两年收银组长，管 6 个人排班。
2024 至今 在家带孩子，帮社区做过几次活动的签到登记。
技能：会用电脑打字，会 Excel 做简单表格，普通话标准。
自我评价：做事认真，脾气好，能吃苦。"""

REWRITTEN = """基本信息
【姓名】 | 【电话】 | 武汉市汉阳区

求职意向
行政文员 / 前台接待，可尽快到岗

工作经历
某连锁超市（2019 年 - 2024 年）
· 收银组长（2022 - 2024）：负责 6 名收银员的排班和考勤，处理顾客投诉和退换货，【补充：班组的业绩或获得的表扬】
· 收银员、理货员（2019 - 2022）：收银、对账、商品上架和库存整理，账目准确

社区志愿服务（2024 年至今）
· 协助社区活动的签到登记、物资发放，每次接待居民【补充：大约人数】人

技能
· 熟练使用 Excel 制作和整理表格，会 Word 排版，打字【补充：每分钟字数】
· 普通话标准，接待和电话沟通有经验

自我评价
有 5 年一线服务经验和 2 年小团队管理经验，做事细心、耐心好，能妥善处理顾客的问题。"""

REVIEW = {
    "target": "行政文员",
    "score": 5,
    "summary": "经历是真实的加分项，但写得太简单，看不出你管过人、处理过问题。",
    "suggestions": [
        {"title": "把组长经历写具体", "detail": "写清管几个人、负责排班考勤、处理投诉，这些正是行政岗要的能力。"},
        {"title": "用数字说话", "detail": "比如每天接待多少顾客、账目差错率，有数字更可信。"},
        {"title": "解释空档期", "detail": "在家带孩子这段写上做过的社区志愿服务，显得一直在做事。"},
        {"title": "技能写得更准", "detail": "「会用电脑打字」改成会 Word、Excel 做什么，最好写上打字速度。"},
    ],
    "rewritten": REWRITTEN,
}

INTERVIEW = [
    (
        "先请你做个简单的自我介绍吧。",
        "我叫小王，之前在超市做了五年收银，后来当了组长，最近两年在家带孩子，现在孩子上学了想找份离家近的工作。",
        6,
        "经历讲清楚了，也说明了找工作的原因；但没有突出和前台行政相关的能力。",
        "开头一句话点出优势：有 5 年服务经验、带过 6 个人，再说为什么适合前台。",
    ),
    (
        "前台每天会接待很多访客，遇到情绪激动的客人你会怎么处理？",
        "先请他坐下倒杯水，听他说完，能当场解决的马上解决，解决不了的记下来找负责的人，然后告诉他什么时候给答复。",
        8,
        "思路清楚：先安抚、再倾听、能办就办、办不了转交并给时间，很实在。",
        "可以举一个超市里处理投诉的真实例子，更有说服力。",
    ),
    (
        "你会用 Excel 做哪些事情？",
        "会做表格，会求和，做过排班表。",
        5,
        "回答太简短，听起来只会最基础的操作。",
        "说具体：做过排班表、考勤汇总，用过求和、筛选；如果会数据透视表也说上。",
    ),
    (
        "如果同一时间有快递要签收、电话在响、又来了一位访客，你先做什么？",
        "先跟访客打招呼请他稍等，接起电话问清楚事情，快递让快递员先放一边，然后一件一件处理。",
        7,
        "懂得先打招呼不冷落访客，安排也算合理。",
        "补一句会把电话和快递的事记下来，避免漏掉，体现细心。",
    ),
    (
        "为什么想来我们公司做前台？",
        "离家近，方便接孩子，而且我喜欢和人打交道。",
        6,
        "说了真实原因，但只说离家近容易让人觉得不稳定。",
        "加上会长期做、看好公司发展，或者对行政工作感兴趣、想学更多。",
    ),
]
SUMMARY = {
    "comment": "整体表现踏实，处理访客和多任务的情景题答得不错，看得出有服务经验。不足是回答偏短，经历里的亮点没有主动讲出来。",
    "strengths": ["处理问题有条理，懂得先安抚再解决", "态度真诚，表达清楚"],
    "improve": ["多用具体例子和数字说明能力", "电脑技能讲具体一些", "求职动机多说长期打算"],
}


INTENT = {
    "wish": "离家近的半天班，做饭、保洁、食堂帮忙都行",
    "work_types": ["part", "gig"],
    "times": ["工作日白天"],
    "reach": "步行 15 分钟内",
    "note": "下午 4 点要接孩子放学。",
}


def enterprises(db: Session) -> list[Enterprise]:
    found = db.scalars(
        select(Enterprise).where(Enterprise.id < FIXTURE_FIRST_ID, Enterprise.active).order_by(Enterprise.id).limit(3)
    ).all()
    if found:
        return list(found)
    made = [Enterprise(name=n, credit_code=c, address=a, headcount=h, industry=i) for n, c, a, h, i in ENTERPRISES]
    db.add_all(made)
    db.flush()
    return made


def _verified(now: datetime, days: float) -> dict:
    return {"verified": True, "verifier": VERIFIER, "verified_at": now - timedelta(days=days, hours=2)}


def local_jobs(db: Session, rng: random.Random, now: datetime) -> list[CareerJob]:
    made = []
    for row in LOCAL_JOBS:
        row = dict(row)
        days = row.pop("days")
        at = now - timedelta(days=days, hours=rng.randint(0, 8))
        made.append(CareerJob(**row, **_verified(now, days), created_at=at))
    db.add_all(made)
    return made


def enterprise_jobs(db: Session, rng: random.Random, now: datetime) -> list[CareerJob]:
    ents = enterprises(db)
    made = []
    for e, title, cat, lo, hi, n, edu, exp, tags, when, desc, req, days in ENTERPRISE_JOBS:
        ent = ents[e % len(ents)]
        made.append(
            CareerJob(
                publisher_kind="enterprise",
                publisher=ent.name,
                enterprise_id=ent.id,
                title=title,
                category=cat,
                work_type="full",
                salary_min=lo,
                salary_max=hi,
                salary_unit="月",
                place=ent.address or "汉阳澍写字楼",
                distance="汉阳澍写字楼，步行 8 分钟",
                schedule=when,
                headcount=n,
                education=edu,
                experience=exp,
                tags=tags,
                description=desc,
                requirements=req,
                created_at=now - timedelta(days=days, hours=rng.randint(0, 8)),
                **_verified(now, days),
            )
        )
    db.add_all(made)
    return made


def _steps(now: datetime, *steps: tuple[str, float, str]) -> list[dict]:
    return [{"status": st, "at": iso(now - timedelta(hours=h)), "note": note} for st, h, note in steps]


def demo_resident_data(db: Session, now: datetime, jobs: dict[str, CareerJob]) -> None:
    """演示居民的简历、优化、两条投递、求职意向、一场面试。jobs 按岗位名取。"""
    me = demo_resident(db)
    if me is None:
        return
    db.add(CareerResume(resident_id=me.id, content=RESUME, updated_at=now - timedelta(days=2)))
    db.add(CareerReview(resident_id=me.id, original=RESUME, created_at=now - timedelta(days=2), **REVIEW))
    front, canteen, cook = jobs.get("前台行政"), jobs.get("食堂帮厨"), jobs.get("钟点工（打扫做饭）")
    if front:
        steps = _steps(
            now,
            ("submitted", 30, ""),
            ("forwarded", 20, "简历已经交给云帆科技的人事，一般三个工作日内回复，有消息我第一时间告诉您。"),
        )
        db.add(
            CareerApplication(
                job_id=front.id,
                resident_id=me.id,
                resume=RESUME,
                status="forwarded",
                steps=steps,
                created_at=now - timedelta(hours=30),
                updated_at=now - timedelta(hours=20),
            )
        )
    if canteen:
        steps = _steps(
            now,
            ("submitted", 22, ""),
            ("forwarded", 18, "已经和长者食堂的周师傅说了。"),
            ("invited", 3, "周师傅约您明天上午 10 点到 2 栋底商长者食堂试工半天，记得带上身份证。"),
        )
        db.add(
            CareerApplication(
                job_id=canteen.id,
                resident_id=me.id,
                resume=RESUME,
                note="住 1 栋，工作日白天都有空。",
                status="invited",
                steps=steps,
                created_at=now - timedelta(hours=22),
                updated_at=now - timedelta(hours=3),
            )
        )
    pushed = []
    if cook:
        pushed.append(
            {"job_id": cook.id, "at": iso(now - timedelta(hours=5)), "note": "下午 3 点到 5 点，接孩子前能做完。"}
        )
    db.add(
        CareerIntent(
            resident_id=me.id,
            **INTENT,
            pushed=pushed,
            created_at=now - timedelta(days=3),
            updated_at=now - timedelta(days=3),
        )
    )
    if front:
        turns = [
            {"question": q, "answer": a, "voice": i == 1, "score": s, "comment": c, "better": b}
            for i, (q, a, s, c, b) in enumerate(INTERVIEW)
        ]
        db.add(
            CareerInterview(
                resident_id=me.id,
                job_id=front.id,
                title=front.title,
                turns=turns,
                score=6,
                summary=SUMMARY,
                created_at=now - timedelta(days=1, hours=1),
                finished_at=now - timedelta(days=1),
            )
        )


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    jobs = local_jobs(db, rng, now) + enterprise_jobs(db, rng, now)
    db.flush()
    demo_resident_data(db, now, {j.title: j for j in jobs})


def backfill(db: Session) -> str:
    """已有库补灌：旧的企业岗位补上社区核实、离小区多远、时间；没有社区、商户、居民家里的岗位才补这 12 个，
    演示居民没登记求职意向的补一条（推荐钟点工那个岗位）。可以重复跑。"""
    from ..timeutil import utcnow
    from . import SEED

    now = utcnow()
    rng = random.Random(f"{SEED}:career:backfill")
    old = db.scalars(select(CareerJob).where(CareerJob.publisher_kind == "enterprise")).all()
    when = {t: w for _, t, *_rest, w, _d, _r, _days in ENTERPRISE_JOBS}
    for j in old:
        if not j.verified:
            j.verified, j.verifier, j.verified_at = True, VERIFIER, j.created_at
        if j.distance in ("", "汉阳澍写字楼"):
            j.distance = "汉阳澍写字楼，步行 8 分钟"
        if not j.schedule:
            j.schedule = when.get(j.title, "周一到周五 9:00-18:00")
    done = [f"{len(old)} 个企业岗位补了核实和地点"]
    has_local = db.scalar(select(CareerJob.id).where(CareerJob.publisher_kind != "enterprise").limit(1))
    if has_local:
        done.append("社区岗位已有，没补")
    else:
        made = local_jobs(db, rng, now)
        if not old:
            made += enterprise_jobs(db, rng, now)
        db.flush()
        done.append(f"补了 {len(made)} 个岗位")
        me = demo_resident(db)
        if me and not db.scalar(select(CareerIntent.id).where(CareerIntent.resident_id == me.id)):
            cook = next(j for j in made if j.title == "钟点工（打扫做饭）")
            push = {
                "job_id": cook.id,
                "at": iso(now - timedelta(hours=5)),
                "note": "下午 3 点到 5 点，接孩子前能做完。",
            }
            db.add(
                CareerIntent(
                    resident_id=me.id, **INTENT, pushed=[push], created_at=now - timedelta(days=3), updated_at=now
                )
            )
            done.append("演示居民补了求职意向")
    db.commit()
    return "；".join(done)


def main() -> None:
    from ..db import SessionLocal
    from ..schema import ensure_up_to_date

    ensure_up_to_date()
    with SessionLocal() as db:
        print(backfill(db))


if __name__ == "__main__":
    main()
