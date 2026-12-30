"""教育服务（作业批改、错题回顾、学习规划、口语练习）按登录居民幂等补齐演示数据。"""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.learning_plan import LearningPlan
from ..models.speaking import SpeakingPractice, SpeakingScene, SpeakingTurn
from ..models.study import (
    ChildGuardian,
    ChildProfile,
    StudyExplain,
    StudyQuestion,
    StudyReport,
    StudyTurn,
    StudyUsage,
)
from ..seed.speaking import seed_scenes
from ..services import speaking as speaking_svc
from ..services.study import week_summary
from ..timeutil import cn_date, utcnow

_DEMO_QUESTIONS: list[dict] = [
    {
        "subject": "数学",
        "knowledge": "两位数乘两位数",
        "source": "photo",
        "solved": False,
        "days_ago": 0,
        "question": "学校礼堂每排有 28 个座位，一共有 16 排。450 名同学同时去礼堂开会，座位够吗？",
        "hint": "先算总座位数 28×16（可拆成 28×10 + 28×6），再和 450 比较大小。",
        "answer": ["不够", "448"],
        "turns": [
            ("buddy", "这道题要比较总座位数和 450 谁大。你先试试把 28×16 拆成 28×10 和 28×6 来算，两部分分别是多少？"),
            ("child", "28×10 是 280，28×6 我算成 148 了。"),
            ("buddy", "28×10=280 很准！再仔细算一下 28×6：20×6 是 120，8×6 是 48，合起来是多少呢？"),
        ],
    },
    {
        "subject": "数学",
        "knowledge": "长方形周长与面积",
        "source": "photo",
        "solved": True,
        "days_ago": 1,
        "question": "一个长方形菜园长 18 米，宽比长短 6 米。如果在菜园四周围一圈篱笆，至少需要多少米篱笆？菜园面积是多少平方米？",
        "hint": "先求宽 = 18 - 6 = 12 米，再分别套用周长 (长+宽)×2 和面积 长×宽。",
        "answer": ["60", "216"],
        "turns": [
            ("buddy", "第一步先找菜园的宽，比 18 米短 6 米是多少米？"),
            ("child", "宽是 12 米！周长是 (18+12)×2 = 60 米，面积是 18×12 = 216 平方米。"),
            ("buddy", "完全正确！把「比长短 6 米」先转化成具体数字，后面两问一次就做对了。"),
        ],
    },
    {
        "subject": "数学",
        "knowledge": "应用题倍比关系",
        "source": "text",
        "solved": False,
        "days_ago": 2,
        "question": "图书角有故事书 48 本，科技书比故事书的 2 倍少 9 本。图书角一共有故事书和科技书多少本？",
        "hint": "画线段图先算科技书 48×2 - 9，注意最后问的是「两种书一共有多少本」，别漏加故事书。",
        "answer": ["135"],
        "turns": [
            ("buddy", "先算出科技书有多少本：48 的 2 倍再减 9，等于多少？"),
            ("child", "48×2=96，96-9=87 本，所以答案是 87 本。"),
            ("buddy", "87 本是科技书的数量，很棒！再回头读一下最后一句：题目问的是科技书，还是「一共有多少本」呀？"),
        ],
    },
    {
        "subject": "数学",
        "knowledge": "两位数乘两位数",
        "source": "similar",
        "solved": True,
        "days_ago": 3,
        "question": "社区爱心义卖准备了 24 箱橙子，每箱有 15 个。已经卖出 210 个，还剩多少个橙子？",
        "hint": "先用 24×15 算出总数，再减去卖出的 210 个。",
        "answer": ["150"],
        "turns": [
            ("buddy", "24×15 可以把 24 拆成 6×4，凑 4×15=60 来口算，试试看！"),
            ("child", "6×60=360 个，360 减 210 还剩 150 个！"),
            ("buddy", "太快了，凑整口算非常稳！"),
        ],
    },
    {
        "subject": "语文",
        "knowledge": "修改病句与搭配",
        "source": "photo",
        "solved": False,
        "days_ago": 4,
        "question": "修改病句：「通过这次社区植树活动，使我明白了保护环境的重要性。」",
        "hint": "「通过……」和「使……」连用导致句子缺少主语，删掉其中一个即可。",
        "answer": ["删去通过或使"],
        "turns": [
            ("buddy", "把这句话大声读一遍，看看「谁」明白了保护环境的重要性？主语是不是被两个词藏起来了？"),
            ("child", "把「使」去掉，变成「通过这次社区植树活动，我明白了保护环境的重要性」！"),
        ],
    },
    {
        "subject": "英语",
        "knowledge": "一般现在时三单变化",
        "source": "text",
        "solved": True,
        "days_ago": 5,
        "question": "用所给词的适当形式填空：My sister often ____ (read) English stories before bedtime.",
        "hint": "主语 My sister 是第三人称单数，且有频率副词 often，动词需加 s。",
        "answer": ["reads"],
        "turns": [
            ("buddy", "先看主语 My sister 是第几人称、单数还是复数？"),
            ("child", "第三人称单数，所以 read 要变成 reads！"),
            ("buddy", "答对了！遇到 often / usually 搭配三单主语，别忘了给动词加上 -s。"),
        ],
    },
]

_DEMO_EXPLAINS: list[tuple[str, str]] = [
    ("两位数乘两位数巧算", "可以把其中一个数拆成整十数和个位数分别相乘再相加，例如 28×16 = 28×10 + 28×6 = 280 + 168 = 448。"),
    ("长方形周长与面积区别", "周长是四条边一圈的长度，单位是米/厘米；面积是里面平面的大小，单位是平方米/平方厘米。"),
    ("一般现在时三单口诀", "主语是 he / she / it 或单个人名时，谓语动词末尾一般加 -s；以 s/x/ch/sh/o 结尾加 -es。"),
]


def _seed_child_study(db: Session, child: ChildProfile, now) -> None:
    today = cn_date(now)
    has_q = db.scalar(select(func.count(StudyQuestion.id)).where(StudyQuestion.child_id == child.id)) or 0
    if has_q == 0:
        for item in _DEMO_QUESTIONS:
            created = now - timedelta(days=item["days_ago"], hours=2)
            q = StudyQuestion(
                child_id=child.id,
                question=item["question"],
                source=item["source"],
                subject=item["subject"],
                knowledge=item["knowledge"],
                answer=item["answer"],
                hint=item["hint"],
                solved=item["solved"],
                created_at=created,
                updated_at=created + timedelta(minutes=8),
            )
            db.add(q)
            db.flush()
            for idx, (role, content) in enumerate(item["turns"]):
                db.add(
                    StudyTurn(
                        question_id=q.id,
                        role=role,
                        content=content,
                        created_at=created + timedelta(minutes=idx + 1),
                    )
                )

    has_usage = db.scalar(select(func.count(StudyUsage.id)).where(StudyUsage.child_id == child.id)) or 0
    if has_usage == 0:
        minutes_series = [28, 35, 22, 40, 32, 45, 26]
        for offset, mins in enumerate(minutes_series):
            db.add(
                StudyUsage(
                    child_id=child.id,
                    day=today - timedelta(days=offset),
                    seconds=mins * 60,
                    last_beat_at=now - timedelta(days=offset),
                )
            )

    has_explain = db.scalar(select(func.count(StudyExplain.id)).where(StudyExplain.child_id == child.id)) or 0
    if has_explain == 0:
        for idx, (topic, content) in enumerate(_DEMO_EXPLAINS):
            db.add(
                StudyExplain(
                    child_id=child.id,
                    topic=topic,
                    content=content,
                    created_at=now - timedelta(days=idx + 1),
                )
            )

    has_report = db.scalar(select(func.count(StudyReport.id)).where(StudyReport.child_id == child.id)) or 0
    if has_report == 0:
        db.flush()
        last_sunday = today - timedelta(days=today.weekday() + 1)
        week_start = last_sunday - timedelta(days=6)
        data = week_summary(db, child, week_start)
        db.add(
            StudyReport(
                child_id=child.id,
                week_start=week_start,
                data=data,
                created_at=now - timedelta(days=2),
            )
        )


def _seed_learning_plans(db: Session, me: Resident, children: list[ChildProfile], now) -> None:
    child_ids = [c.id for c in children]
    if not child_ids:
        return
    has_plans = (
        db.scalar(select(func.count(LearningPlan.id)).where(LearningPlan.child_id.in_(child_ids))) or 0
    )
    if has_plans > 0:
        return
    today = cn_date(now)
    first = children[0]
    second = children[1] if len(children) > 1 else children[0]
    plans = [
        LearningPlan(
            child_id=first.id,
            created_by=me.id,
            title=f"{first.nickname} · 期末数学计算与几何 21 天提分计划",
            goal="把两位数乘两位数、长方形周长与面积、倍比应用题正确率稳定到 95% 以上",
            deadline=today + timedelta(days=21),
            daily_minutes=30,
            content=(
                "### 阶段一（第 1–7 天）：计算提速\n"
                "- 每天 10 分钟口算与竖式混合练习（两位数乘两位数、除数是一位数的除法）\n"
                "- 错题当天拍照入错题本，次日再做 1 道举一反三同类题\n\n"
                "### 阶段二（第 8–14 天）：周长面积与应用题\n"
                "- 每天精做 3 道生活场景应用题，坚持先画线段图再列式\n"
                "- 区分「周长单位」与「面积单位」，做完必须写答语\n\n"
                "### 阶段三（第 15–21 天）：错题清零与模拟\n"
                "- 周末完成 1 套 40 分钟限时小测，复盘薄弱知识点"
            ),
            created_at=now - timedelta(days=3),
            updated_at=now - timedelta(days=1),
        ),
        LearningPlan(
            child_id=first.id,
            created_by=me.id,
            title=f"{first.nickname} · 英语自然拼读与口语日常打卡",
            goal="掌握 120 个核心高频词，能在问路、点餐、自我介绍场景流畅对话",
            deadline=today + timedelta(days=30),
            daily_minutes=20,
            content=(
                "### 每日安排（20 分钟）\n"
                "- 0–8 分钟：听读 8 个核心词与例句，大声跟读 3 遍\n"
                "- 8–15 分钟：打开「口语练习」完成 1 轮情景对话\n"
                "- 15–20 分钟：回顾发音标红词并再说一遍"
            ),
            created_at=now - timedelta(days=2),
            updated_at=now - timedelta(hours=6),
        ),
        LearningPlan(
            child_id=second.id,
            created_by=me.id,
            title=f"{second.nickname} · 语文阅读理解与作文结构训练",
            goal="掌握概括段意、修辞赏析答题模板，每周完成 1 篇 450 字记叙文",
            deadline=today + timedelta(days=35),
            daily_minutes=25,
            content=(
                "### 周一至周五\n"
                "- 精读 1 篇课外短文，标出中心句并口头复述主要内容\n"
                "- 摘抄 2 个好词好句到积累本\n\n"
                "### 周六至周日\n"
                "- 列提纲写 1 篇生活观察作文，完成后朗读修改病句"
            ),
            created_at=now - timedelta(days=1),
            updated_at=now - timedelta(hours=3),
        ),
    ]
    db.add_all(plans)


def _seed_speaking_practices(db: Session, child: ChildProfile, now) -> None:
    if (db.scalar(select(func.count(SpeakingScene.id))) or 0) == 0:
        seed_scenes(db)
    has_p = db.scalar(select(func.count(SpeakingPractice.id)).where(SpeakingPractice.child_id == child.id)) or 0
    if has_p > 0:
        return
    level = speaking_svc.level_of(child.grade)
    scenes = list(
        db.scalars(
            select(SpeakingScene).where(SpeakingScene.level == level).order_by(SpeakingScene.order, SpeakingScene.id)
        )
    )
    if not scenes:
        scenes = list(db.scalars(select(SpeakingScene).order_by(SpeakingScene.order, SpeakingScene.id).limit(3)))
    if not scenes:
        return

    samples = [
        (1, 92, "优秀", "I would like a glass of milk and two eggs, please.", "I would like a glass of milk and two eggs, please."),
        (2, 86, "良好", "Excuse me, how can I get to the community library?", "Excuse me, how can I get to the library?"),
        (4, 94, "优秀", "Hello! My name is Xiaoyu and I like drawing very much.", "Hello! My name is Xiaoyu and I like drawing very much."),
    ]
    for idx, (days_ago, score, band, expected, said) in enumerate(samples):
        scene = scenes[idx % len(scenes)]
        at = now - timedelta(days=days_ago, hours=3)
        p = SpeakingPractice(
            child_id=child.id,
            scene_id=scene.id,
            level=scene.level,
            status="done",
            score=score,
            band=band,
            created_at=at,
            finished_at=at + timedelta(minutes=6),
        )
        db.add(p)
        db.flush()
        words = [{"w": w.strip(".,!?"), "ok": True} for w in expected.split() if w.strip(".,!?")]
        db.add_all(
            [
                SpeakingTurn(
                    practice_id=p.id,
                    role="ai",
                    text=scene.opener,
                    text_zh=scene.opener_zh,
                    sample=scene.sample or expected,
                    created_at=at,
                ),
                SpeakingTurn(
                    practice_id=p.id,
                    role="child",
                    text=said,
                    expected=scene.sample or expected,
                    via="voice",
                    words=words,
                    errors=[],
                    better=expected,
                    score=score,
                    created_at=at + timedelta(minutes=2),
                ),
                SpeakingTurn(
                    practice_id=p.id,
                    role="ai",
                    text="Great job! Your pronunciation is very clear and natural.",
                    text_zh="说得非常棒！发音清晰又自然。",
                    sample="Thank you very much!",
                    created_at=at + timedelta(minutes=3),
                ),
            ]
        )


def ensure_education_demo(db: Session, me: Resident) -> list[ChildProfile]:
    """幂等确保当前登录居民在教育服务 4 大板块下有完整可浏览的演示数据。"""
    now = utcnow()
    children = list(
        db.scalars(
            select(ChildProfile)
            .join(ChildGuardian)
            .where(ChildGuardian.resident_id == me.id, ChildProfile.house_id == me.house_id)
            .order_by(ChildProfile.id)
        ).all()
    )
    changed = False
    if not children:
        specs = [
            ("小雨", "三年级", 60),
            ("小阳", "五年级", 75),
        ]
        for nick, grade, mins in specs:
            c = ChildProfile(
                house_id=me.house_id,
                nickname=nick,
                grade=grade,
                daily_minutes=mins,
                window_start="07:00",
                window_end="21:30",
                consent_at=now - timedelta(days=14),
                created_at=now - timedelta(days=14),
            )
            db.add(c)
            db.flush()
            db.add(ChildGuardian(child_id=c.id, resident_id=me.id))
            children.append(c)
        changed = True

    for child in children:
        before_q = db.scalar(select(func.count(StudyQuestion.id)).where(StudyQuestion.child_id == child.id)) or 0
        before_p = db.scalar(select(func.count(SpeakingPractice.id)).where(SpeakingPractice.child_id == child.id)) or 0
        _seed_child_study(db, child, now)
        _seed_speaking_practices(db, child, now)
        if before_q == 0 or before_p == 0:
            changed = True

    before_lp = (
        db.scalar(select(func.count(LearningPlan.id)).where(LearningPlan.child_id.in_([c.id for c in children]))) or 0
    )
    _seed_learning_plans(db, me, children, now)
    if before_lp == 0:
        changed = True

    if changed:
        db.commit()
    return children
