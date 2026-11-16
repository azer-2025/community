"""求职演示数据（A，D-136）：写字楼里 3 家演示企业发的 9 个岗位；演示登录的居民有一份简历、一次简历优化、
投过一个岗位、做过一场模拟面试。企业名、岗位、薪资都是演示数据，不是真实招聘。

库里已有写字楼企业（编号小于联调数据的 900001）就把岗位挂到它们上面，没有就建 3 家演示企业。
已有库（测试服务器）补灌：`python -m app.seed.career`，还没有岗位时才灌。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.career import CareerApplication, CareerInterview, CareerJob, CareerResume, CareerReview
from ..models.enterprise import Enterprise
from .assistant import demo_resident

REQUIRES = ("houses",)
FIXTURE_FIRST_ID = 900001  # app/fixtures 的联调企业从这个编号起，不挂演示岗位

ENTERPRISES = [
    ("武汉云帆数字科技有限公司", "9142010500000JOB01", "汉阳澍写字楼 A 座 1505", 60, "软件和信息技术服务业"),
    ("汉阳澍物业服务有限公司", "9142010500000JOB02", "汉阳澍写字楼 B 座 201", 120, "物业管理"),
    ("江城优选商贸有限公司", "9142010500000JOB03", "汉阳澍写字楼 A 座 906", 25, "批发和零售业"),
]

# (第几家企业, 岗位, 分类, 月薪下限, 上限, 人数, 学历, 经验, 标签, 做什么, 要什么人)
JOBS = [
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
        "接待来访客人、收发快递、会议室安排、办公用品采购和登记，协助人事办入离职手续。",
        "形象端正、说话有条理，会用 Word、Excel；有前台或行政经验优先，社区居民优先。",
    ),
    (
        0,
        "Java 开发工程师",
        "技术开发",
        12000,
        18000,
        2,
        "本科",
        "3 年以上",
        ["双休", "五险一金", "年终奖"],
        "参与社区数字化平台后端开发，负责接口设计、数据库设计和性能优化。",
        "熟悉 Java、Spring Boot、MySQL，有微服务项目经验；能看懂英文文档。",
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
        "负责公司公众号、视频号日常内容，策划线上活动，统计数据写周报。",
        "文字功底好，会用剪映、稿定设计；做过公众号或短视频账号的优先。",
    ),
    (
        1,
        "客服专员",
        "销售客服",
        3800,
        4800,
        3,
        "高中/中专",
        "不限",
        ["五险一金", "包午餐", "可做四休三"],
        "接听业主来电和线上咨询，登记报修、跟进进度、回访满意度。",
        "普通话标准、有耐心，会基本的电脑操作；有客服经验优先，可接受轮班。",
    ),
    (
        1,
        "保洁员",
        "后勤保洁",
        2800,
        3300,
        4,
        "不限",
        "不限",
        ["包午餐", "离家近", "可兼职"],
        "负责写字楼公共区域、电梯厅、卫生间的日常清洁。",
        "身体健康、做事细心，60 岁以下；社区居民优先，可做半天班。",
    ),
    (
        1,
        "物业会计",
        "财务会计",
        5500,
        7000,
        1,
        "大专",
        "2 年以上",
        ["双休", "五险一金"],
        "物业费收缴对账、开票、费用报销审核、月度报表。",
        "会计相关专业，有初级会计证，熟练使用用友或金蝶。",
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
        "在淘宝、抖音店铺回复顾客咨询，处理订单和售后。",
        "打字快（每分钟 50 字以上），会用电脑；有电商客服经验优先，宝妈可兼职。",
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
        "商品入库出库、盘点、整理货架，用系统登记库存。",
        "做事仔细，会用 Excel，能搬 20 斤左右的货。",
    ),
    (
        2,
        "出纳",
        "财务会计",
        None,
        None,
        1,
        "大专",
        "1 年以上",
        ["双休"],
        "现金和银行收付、日记账、发票整理，配合会计做账。",
        "财会相关专业，细心、守规矩。",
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


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    ents = enterprises(db)
    jobs = []
    for k, (e, title, cat, lo, hi, n, edu, exp, tags, desc, req) in enumerate(JOBS):
        job = CareerJob(
            enterprise_id=ents[e % len(ents)].id,
            title=title,
            category=cat,
            salary_min=lo,
            salary_max=hi,
            headcount=n,
            education=edu,
            experience=exp,
            tags=tags,
            description=desc,
            requirements=req,
            created_at=now - timedelta(days=len(JOBS) - k, hours=rng.randint(0, 8)),
        )
        db.add(job)
        jobs.append(job)
    db.flush()
    me = demo_resident(db)
    if me is None:
        return
    db.add(CareerResume(resident_id=me.id, content=RESUME, updated_at=now - timedelta(days=2)))
    db.add(CareerReview(resident_id=me.id, original=RESUME, created_at=now - timedelta(days=2), **REVIEW))
    front = jobs[0]
    db.add(CareerApplication(job_id=front.id, resident_id=me.id, resume=RESUME, created_at=now - timedelta(days=1)))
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


def main() -> None:
    from ..db import SessionLocal
    from ..schema import ensure_up_to_date
    from ..timeutil import utcnow
    from . import SEED

    ensure_up_to_date()
    with SessionLocal() as db:
        if db.scalar(select(func.count()).select_from(CareerJob)):
            print("已有岗位数据，不重复灌")
            return
        seed(db, random.Random(f"{SEED}:career"), utcnow())
        db.commit()
        print(f"灌好了：{len(JOBS)} 个岗位，演示居民的简历、优化、投递和一场面试")


if __name__ == "__main__":
    main()
