"""成长伙伴演示数据（B，D-218）：演示居民（1 栋第一位已绑定的居民）给孩子「小雨」（三年级）建了档案，
近两周每天用了二三十分钟，问过 10 道题（有讲会了的、还没讲完的、举一反三出的），2 次知识点讲解，
内容安全拦过 1 次，上一周的学习周报已经推送过。没有题目照片（照片 7 天就删，演示用不上）。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Building, House, Resident
from ..models.study import (
    ChildGuardian,
    ChildProfile,
    StudyBlock,
    StudyExplain,
    StudyQuestion,
    StudyReport,
    StudyTurn,
    StudyUsage,
)
from ..services import notify
from ..services.study import report_body, week_summary
from ..timeutil import cn_date, cn_day_start

REQUIRES = ("houses",)

# 几天前、几点（北京时间）、来源、科目、知识点、题目、图形、最终结果、讲解要点、讲会了没、对话（孩子、成长伙伴交替）
QUESTIONS = [
    (
        9,
        "19:10",
        "photo",
        "数学",
        "表内除法",
        "小明有24颗糖，平均分给6个小朋友，每人分几颗？",
        "",
        ["4颗"],
        "平均分用除法：总数 ÷ 份数",
        True,
        [
            "这道题我不会",
            "没关系，我们一起看～题目里一共有多少颗糖？要分给几个小朋友呢？",
            "24颗，6个小朋友",
            "对！「平均分」就是每人分得一样多。你想想，把 24 平均分成 6 份，用什么方法算呀？",
            "除法？24÷6",
            "想到用除法，这一步很关键 👍 那你算算 24÷6 等于多少？可以想想乘法口诀「几六二十四」。",
            "四六二十四，所以是4颗",
            "完全正确，是你自己算出来的！你能用乘法验一验吗：每人 4 颗，6 个人一共多少颗？",
        ],
    ),
    (
        8,
        "19:40",
        "photo",
        "数学",
        "长方形周长",
        "一个长方形长8厘米，宽5厘米，周长是多少？",
        "长方形，长标着 8cm，宽标着 5cm",
        ["26厘米"],
        "周长是四条边的总长，长方形有两条长、两条宽",
        True,
        [
            "周长是不是8加5",
            "你先想想：周长指的是哪几条边加起来？长方形一共有几条边呢？",
            "4条边",
            "对，4 条边。这 4 条边里，有几条是 8 厘米、几条是 5 厘米？",
            "两条8，两条5，那就是8+8+5+5=26厘米",
            "你把四条边都加上了，算得很仔细！还可以想想有没有更快的算法，比如先算一条长加一条宽？",
        ],
    ),
    (
        6,
        "18:55",
        "photo",
        "数学",
        "两位数乘一位数",
        "学校买了7箱粉笔，每箱48盒，一共多少盒？",
        "",
        ["336盒"],
        "求几个几是多少用乘法，可以先算 40×7 再算 8×7",
        False,
        [
            "要用乘法吗",
            "对，7 箱、每箱一样多，就是求「7 个 48 是多少」。48×7 你会怎么算？可以把 48 拆一拆。",
            "拆成40和8？",
            "拆得好！那 40×7 等于多少？8×7 呢？",
        ],
    ),
    (
        5,
        "20:05",
        "text",
        "语文",
        "古诗赏析",
        "“春风又绿江南岸”的“绿”字用得好在哪里？",
        "",
        ["形容词用作动词"],
        "想想“绿”平时是什么词，在诗里表示什么动作和画面",
        False,
        [
            "老师让我们写赏析，你帮我写一下",
            "赏析要用你自己的话写才好～我们先想：平时“绿”是用来形容颜色的，在这句诗里，春风对江南岸做了什么？",
            "春风把江南岸变绿了",
            "说得真好！你读出了“变绿”这个变化。闭上眼想想，江南岸从什么样子变成了绿色，你看到了什么画面？",
        ],
    ),
    (
        4,
        "19:20",
        "photo",
        "数学",
        "分数的初步认识",
        "把一块蛋糕平均切成8块，小红吃了3块，她吃了这块蛋糕的几分之几？",
        "圆形蛋糕，平均分成 8 块，涂色 3 块",
        ["3/8"],
        "平均分成几份，分母就是几；取了几份，分子就是几",
        True,
        [
            "我不知道分子分母哪个是哪个",
            "很多同学都会弄混～分母是「一共平均分成了几份」，分子是「取了其中几份」。这块蛋糕一共平均分成了几份？",
            "8份，吃了3份",
            "对！那分母应该写几，分子写几呢？",
            "八分之三",
            "完全正确，是你自己想出来的 🎉 你能说说为什么不是三分之八吗？",
        ],
    ),
    (
        3,
        "19:00",
        "photo",
        "数学",
        "两位数乘一位数",
        "一本故事书有56页，小明每天看8页，看7天能看完吗？",
        "",
        ["能看完"],
        "先算 7 天一共看多少页，再和总页数比",
        False,
        [
            "这题好长",
            "我们拆开看。小明每天看几页？看了几天？你能先算出 7 天一共看了多少页吗？",
        ],
    ),
    (
        2,
        "19:30",
        "similar",
        "数学",
        "表内除法",
        "妈妈买了30个苹果，平均放进5个盘子里，每个盘子放几个？",
        "",
        ["6个"],
        "平均分用除法",
        True,
        [
            "30÷5=6个",
            "你一下就想到用除法，还写对了单位，真棒！你能用乘法验一验 6 个 × 5 个盘子是不是 30 吗？",
        ],
    ),
    (
        1,
        "19:15",
        "photo",
        "数学",
        "时分秒",
        "电影从下午2:30开始，放了1小时40分，几点结束？",
        "",
        ["4:10"],
        "先加整时，再加分钟，满 60 分进 1 时",
        False,
        [
            "2点30加1小时40分",
            "思路对了！我们先加整的：2:30 过 1 小时是几点？",
            "3点30",
            "对！再过 40 分钟呢？想一想，3:30 再过 30 分钟就到几点了？",
        ],
    ),
    (
        0,
        "18:40",
        "text",
        "英语",
        "一般现在时",
        "用所给词的正确形式填空：He ______ (go) to school by bike every day.",
        "",
        ["goes"],
        "主语是第三人称单数时，一般现在时的动词要变形",
        False,
        [],
    ),
]
EXPLAINS = [
    (
        5,
        "分数的初步认识",
        "分数就是把一个东西平均分成几份，表示其中的几份 🍰 比如把一张饼平均分成 4 份，拿走 1 份，就是四分之一。"
        "要记住「平均分」，分得不一样大就不能用分数说。你能用分数说说，一盒 6 个鸡蛋拿出 1 个是多少吗？",
    ),
    (
        1,
        "时分秒",
        "1 小时有 60 分钟，1 分钟有 60 秒。算几点结束时，先加整小时，再加分钟，分钟满 60 就进 1 小时。"
        "比如 8:50 再过 20 分钟，50 加 20 是 70 分，满 60 进 1，就到了 9:10。你能自己编一个这样的例子吗？",
    ),
]
# 近 14 天每天用了几分钟（今天在最后）
MINUTES = [25, 32, 0, 28, 41, 22, 35, 30, 0, 26, 38, 45, 29, 18]


def _at(now: datetime, days_ago: int, hm: str) -> datetime:
    day = cn_date(now) - timedelta(days=days_ago)
    hh, mm = (int(x) for x in hm.split(":"))
    return min(cn_day_start(day) + timedelta(hours=hh, minutes=mm), now - timedelta(minutes=5))


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    parent = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == "1栋", Resident.activated)
        .order_by(Resident.id)
    ).first()
    if parent is not None:
        seed_child(db, rng, now, parent)


def seed_child(db: Session, rng: random.Random, now: datetime, parent: Resident) -> ChildProfile:
    """给这位家长建一个演示孩子和他近两周的学习记录（测试也用它）。"""
    child = ChildProfile(
        house_id=parent.house_id,
        nickname="小雨",
        grade="三年级",
        daily_minutes=60,
        window_start="06:00",
        window_end="21:30",
        consent_at=now - timedelta(days=15),
        created_at=now - timedelta(days=15),
        guardians=[ChildGuardian(resident_id=parent.id)],
    )
    db.add(child)
    db.flush()
    today = cn_date(now)
    for i, minutes in enumerate(MINUTES):
        day = today - timedelta(days=len(MINUTES) - 1 - i)
        if minutes:
            db.add(StudyUsage(child_id=child.id, day=day, seconds=minutes * 60 + rng.randint(0, 59)))
    by_text: dict[str, StudyQuestion] = {}
    for days_ago, hm, source, subject, knowledge, text, figure, answer, hint, solved, talk in QUESTIONS:
        at = _at(now, days_ago, hm)
        q = StudyQuestion(
            child_id=child.id,
            question=text,
            figure=figure,
            source=source,
            subject=subject,
            knowledge=knowledge,
            answer=answer,
            hint=hint,
            solved=solved,
            created_at=at,
            updated_at=at + timedelta(minutes=2 * len(talk)),
        )
        if source == "similar":
            q.from_id = by_text["小明有24颗糖，平均分给6个小朋友，每人分几颗？"].id
        for n, content in enumerate(talk):
            q.turns.append(
                StudyTurn(
                    role="child" if n % 2 == 0 else "buddy", content=content, created_at=at + timedelta(minutes=n)
                )
            )
        db.add(q)
        db.flush()
        by_text[text] = q
    for days_ago, topic, content in EXPLAINS:
        db.add(StudyExplain(child_id=child.id, topic=topic, content=content, created_at=_at(now, days_ago, "20:10")))
    db.add(StudyBlock(child_id=child.id, direction="in", category="充值与交易", at=_at(now, 6, "19:05")))
    db.flush()
    db.refresh(child)
    # 上一周（周一到周日）的周报已经推过
    last_sunday = today - timedelta(days=today.weekday() + 1)
    week_start = last_sunday - timedelta(days=6)
    data = week_summary(db, child, week_start)
    report = StudyReport(
        child_id=child.id,
        week_start=week_start,
        data=data,
        created_at=cn_day_start(last_sunday) + timedelta(hours=19, minutes=30),
    )
    db.add(report)
    db.flush()
    notify.send(
        db,
        biz="study",
        title=f"{child.nickname}的学习周报（{week_start:%m-%d}～{last_sunday:%m-%d}）",
        body=report_body(child, data),
        link=f"/s/study/child/{child.id}/report/{report.id}",
        resident=parent,
    )
    return child
