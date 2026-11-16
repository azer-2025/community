"""健身教练演示数据（A，D-133）：社区健身房、球馆 7 处（一期演示数据，正式的要和街道、物业核实）；
演示登录的居民填了问卷、9 天前排了 4 周计划（照真模型排的格式写好，演示环境不一定配了模型密钥），打卡了 4 次，拍过一次深蹲纠正动作。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.fitness import FitnessCheckin, FitnessForm, FitnessPlan, FitnessProfile, FitnessVenue
from ..models.houses import Building, House, Resident
from ..timeutil import cn_date

REQUIRES = ("houses",)
DEMO_BUILDING = "1栋"

VENUES = [
    # (名称, 种类, 地址, 开放时间, 价格, 电话, 距离米, 标签, 介绍)
    (
        "汉阳澍社区健身房",
        "gym",
        "社区服务中心 2 楼",
        "06:30-21:30",
        "居民免费（刷门禁）",
        "027-84560101",
        180,
        ["跑步机", "力量器械", "有教练值班"],
        "跑步机 6 台、综合力量器械一套、哑铃区；每周二、四晚上有社区教练值班，可以请他看动作。",
    ),
    (
        "中心花园健身路径",
        "fitness_path",
        "小区中心花园东侧",
        "全天",
        "免费",
        "",
        120,
        ["适合老人", "户外"],
        "太空漫步机、扭腰器、拉伸架等 12 件器材，早上有老人一起练太极。",
    ),
    (
        "汉阳澍篮球场",
        "basketball",
        "小区北门内",
        "06:00-22:00",
        "免费",
        "",
        260,
        ["灯光球场", "全场"],
        "标准全场一块，晚上有灯；周末上午常有业主约球，物业前台可以登记包场。",
    ),
    (
        "社区乒乓球室",
        "table_tennis",
        "社区服务中心 1 楼",
        "08:00-21:00",
        "免费",
        "027-84560102",
        190,
        ["4 张球台", "可借拍"],
        "4 张球台，前台可以免费借球拍；每周六下午有社区乒乓球兴趣小组。",
    ),
    (
        "龙阳羽毛球馆",
        "badminton",
        "龙阳大道 88 号",
        "09:00-22:00",
        "40 元 / 小时（每片场）",
        "027-84771234",
        950,
        ["8 片场地", "可预约"],
        "木地板 8 片场地，工作日白天半价；电话或到店预约。",
    ),
    (
        "全民健身中心游泳馆",
        "swim",
        "汉阳区全民健身中心",
        "10:00-21:00",
        "30 元 / 次，次卡更便宜",
        "027-84889900",
        2300,
        ["恒温", "有救生员"],
        "25 米恒温池，老人凭证件优惠；下水前要体检并办健康卡。",
    ),
    (
        "悦动 24 小时健身",
        "gym",
        "四新北路 12 号 2 楼",
        "24 小时",
        "月卡 199 元",
        "027-84669988",
        1200,
        ["24 小时", "私教", "团课"],
        "器械齐全，有团课和私教；出示社区居民码首月八折。",
    ),
]


def day(title: str, minutes: int, items: list[tuple[str, str, str]]) -> dict:
    return {"title": title, "minutes": minutes, "items": [{"name": n, "amount": a, "tip": t} for n, a, t in items]}


WARM = ("原地踏步 + 摆臂", "3 分钟", "把身体活动开，呼吸放匀")
STRETCH = ("大腿前后拉伸", "每边 30 秒", "拉到有点紧就停，不要弹振")


def plan_weeks() -> list[dict]:
    weeks = []
    for w in range(1, 5):
        sets = 2 if w == 1 else 3
        reps = 10 + (w - 1) * 2
        weeks.append(
            {
                "week": w,
                "focus": ["熟悉动作", "加一组", "加次数", "巩固提升"][w - 1],
                "days": [
                    {
                        "day": 1,
                        **day(
                            "下肢和核心",
                            30,
                            [
                                WARM,
                                ("徒手深蹲", f"{sets}组×{reps}次", "膝盖对着脚尖，蹲到大腿和地面平行就起"),
                                ("臀桥", f"{sets}组×{reps}次", "屁股夹紧往上抬，腰不要拱"),
                                ("平板支撑", f"{sets}组×{20 + w * 5}秒", "身体成一条直线，屁股不要翘"),
                                STRETCH,
                            ],
                        ),
                    },
                    {
                        "day": 2,
                        **day(
                            "有氧和上肢",
                            30,
                            [
                                WARM,
                                ("快走或慢跑", f"{12 + w * 2} 分钟", "能说话但唱不了歌的速度刚好"),
                                ("跪姿俯卧撑", f"{sets}组×{reps - 2}次", "手比肩稍宽，胸口往下贴近地面"),
                                ("哑铃划船", f"{sets}组×{reps}次", "背挺直，手肘往后拉贴着身体"),
                                ("胸前和肩部拉伸", "每边 30 秒", "慢慢拉开，不要憋气"),
                            ],
                        ),
                    },
                    {
                        "day": 3,
                        **day(
                            "全身循环",
                            30,
                            [
                                WARM,
                                ("弓步蹲", f"{sets}组×每边{reps - 2}次", "前膝不超过脚尖太多，后膝往下沉"),
                                ("开合跳", f"{sets}组×30秒", "膝盖不舒服就改成踏步开合"),
                                ("哑铃推举", f"{sets}组×{reps}次", "核心收紧，不要往后仰"),
                                ("死虫子", f"{sets}组×每边8次", "腰贴地，对侧手脚慢慢伸"),
                                STRETCH,
                            ],
                        ),
                    },
                ],
            }
        )
    return weeks


FORM_ADVICE = {
    "visible": True,
    "exercise": "深蹲",
    "good": ["脚跟一直踩在地上，重心比较稳", "背部基本挺直，没有明显弯腰"],
    "fixes": [
        {"problem": "蹲下时两个膝盖往里扣", "how": "膝盖始终对着第二个脚趾的方向，可以想象用膝盖把地面往外撑"},
        {"problem": "蹲得比较浅，大腿离水平还差一截", "how": "屁股往后坐，像要坐到身后的椅子上，再往下蹲一点"},
    ],
    "safety": "膝盖疼就先减小下蹲深度，练完做做大腿拉伸",
}


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    for name, kind, address, hours, price, phone, dist, tags, intro in VENUES:
        db.add(
            FitnessVenue(
                name=name,
                kind=kind,
                address=address,
                hours=hours,
                price=price,
                phone=phone,
                distance_m=dist,
                tags=tags,
                intro=intro,
            )
        )
    demo = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()
    if demo is None:
        return
    profile = {
        "goal": "fat_loss",
        "level": "some",
        "minutes": 30,
        "days_per_week": 3,
        "equipment": ["mat", "dumbbell"],
        "limits": "左膝以前扭伤过，跳太多会疼",
    }
    db.add(
        FitnessProfile(
            resident_id=demo.id, days_per_week=3, **{k: v for k, v in profile.items() if k != "days_per_week"}
        )
    )
    today = cn_date(now)
    plan = FitnessPlan(
        resident_id=demo.id,
        summary="每周练 3 天，一天下肢核心、一天有氧上肢、一天全身循环，中间隔一天休息。第 1 周动作少、组数少，先把动作做标准，"
        "后面每周加一点量。左膝扭伤过，跳的动作都可以换成踏步。",
        weeks=plan_weeks(),
        profile=profile,
        start_date=today - timedelta(days=9),
        created_at=now - timedelta(days=9),
    )
    db.add(plan)
    db.flush()
    for w, d, back, feel in ((1, 1, 9, "ok"), (1, 2, 7, "easy"), (1, 3, 5, "ok"), (2, 1, 2, "hard")):
        db.add(
            FitnessCheckin(
                plan_id=plan.id,
                resident_id=demo.id,
                week=w,
                day=d,
                on_date=today - timedelta(days=back),
                feel=feel,
                minutes=rng.randint(26, 36),
                created_at=now - timedelta(days=back),
            )
        )
    db.add(
        FitnessForm(
            resident_id=demo.id, exercise="深蹲", photos=2, advice=FORM_ADVICE, created_at=now - timedelta(days=6)
        )
    )
    db.flush()
