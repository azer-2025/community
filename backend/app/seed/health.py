"""AI 问诊演示数据（A，D-102、D-122）：卫生服务中心 5 位医生和每周排班、中心账号（前台 + 两位家庭医生，角色 clinic）、
家庭医生签约、近两周的预约（各种状态都有），演示居民的两次问诊记录（同意过保存、其中一次授权给家庭医生）和一条转家庭医生。
医生、排班、预约都是编的，照原型 docs/prototype/services/index.html 的 AI 问诊。密码都是 _common.DEMO_PASSWORD。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.health import (
    HealthAppointment,
    HealthChat,
    HealthConsent,
    HealthDoctor,
    HealthReferral,
    HealthShift,
    HealthSigning,
)
from ..models.houses import Building, House, Resident
from ..models.staff import Staff
from ..rules import health as rules
from ..security import hash_password
from ..timeutil import cn_date, cn_day_start, iso
from ._common import DEMO_PASSWORD

REQUIRES = ("houses", "staff", "elders")

# 中心账号：用户名、姓名；医生账号关联下面的医生
DESK = ("qiantai", "张护士")
# 姓名、科室、职称、擅长、家庭医生、账号、出诊（星期几 0=周一 → 上午 / 下午）
DOCTORS = [
    (
        "刘敏",
        "全科",
        "主治医师",
        "高血压、糖尿病随访，老年常见病",
        True,
        "liumin",
        {0: "ap", 1: "a", 2: "ap", 3: "a", 4: "a"},
    ),
    (
        "王建华",
        "全科",
        "副主任医师",
        "头晕头痛、呼吸道感染、慢病调药",
        True,
        "wangjh",
        {0: "ap", 2: "ap", 4: "ap", 5: "a"},
    ),
    ("陈静", "中医科", "主治医师", "失眠、颈肩腰腿痛、脾胃调理", False, "", {0: "p", 1: "a", 3: "a", 5: "a"}),
    ("周涛", "康复科", "康复治疗师", "腰腿痛、术后与中风后康复训练", False, "", dict.fromkeys(range(5), "p")),
    ("赵磊", "口腔科", "主治医师", "补牙、拔牙、假牙", False, "", dict.fromkeys(range(5), "a")),
]
NOTES = ["", "", "想顺便量个血压", "上次的药快吃完了", "腿脚不方便，可能晚到几分钟", "要开个检查单"]
MOVE_REASONS = ["医生那天上午外出会诊", "设备检修，改到下午", "医生临时请假"]

DEMO_CHATS = [
    {
        "title": "这两天老是头晕，早上起来更明显",
        "days_ago": 3,
        "shared": True,
        "talk": [
            ("user", "这两天老是头晕，早上起来更明显"),
            ("ai", "头晕确实难受。想问问您：头晕有几天了？有没有一边手脚没力气、说话不清？"),
            ("user", "两三天了，手脚都有劲，说话也清楚"),
            ("ai", "那就好。这两天量过血压吗？平时有没有高血压，在吃什么药？"),
            ("user", "量了，高压150多，有高血压，吃苯磺酸氨氯地平"),
        ],
        "triage": {
            "level": "clinic",
            "dept": "全科",
            "reason": "头晕又有血压偏高，可能和血压控制不好有关，要医生当面看看",
            "tips": [
                "每天早晚各量一次血压，记下来给医生看",
                "起床、蹲下后站起来动作慢一点",
                "常吃的降压药不要自己加量或停掉",
            ],
        },
        "reply": "头晕又有血压偏高，建议这两天到社区卫生服务中心全科看看。",
        "summary": {
            "chief": "头晕 2～3 天，晨起明显",
            "duration": "2～3 天",
            "accompany": "无一侧肢体无力，无言语不清",
            "history": "高血压",
            "medication": "苯磺酸氨氯地平",
            "advice": "去社区卫生服务中心 · 全科；自测血压 150+ mmHg",
        },
    },
    {
        "title": "最近睡不好，半夜老醒",
        "days_ago": 12,
        "shared": False,
        "talk": [
            ("user", "最近睡不好，半夜老醒"),
            ("ai", "睡不好挺熬人的。有多久了？白天精神怎么样？"),
            ("user", "半个多月了，白天有点没精神"),
        ],
        "triage": {
            "level": "home",
            "dept": "中医科",
            "reason": "没有危险信号，可以先调整作息看看",
            "tips": ["每天固定时间起床，午睡别超过半小时", "下午以后别喝浓茶、咖啡", "两周还不见好，约中医科看看"],
        },
        "reply": "可以先在家调整作息，两周还不见好再约中医科看看。",
        "summary": None,
    },
]


def _msg(role: str, text: str, at: datetime, triage: dict | None = None) -> dict:
    if role == "user":
        return {"role": "user", "text": text, "at": iso(at)}
    return {"role": "ai", "text": text, "at": iso(at), "triage": triage, "emergency": None, "unsure": False}


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    hashed = hash_password(DEMO_PASSWORD)
    desk = Staff(username=DESK[0], name=DESK[1], role="clinic", password_hash=hashed)
    db.add(desk)
    doctors = []
    for name, dept, title, good, family, username, week in DOCTORS:
        staff = None
        if username:
            staff = Staff(username=username, name=f"{name}医生", role="clinic", password_hash=hashed)
            db.add(staff)
            db.flush()
        d = HealthDoctor(name=name, dept=dept, title=title, good_at=good, family=family, staff_id=staff and staff.id)
        db.add(d)
        db.flush()
        for weekday, halves in week.items():
            for h in halves:
                db.add(HealthShift(doctor_id=d.id, weekday=weekday, half="am" if h == "a" else "pm"))
        doctors.append(d)
    db.flush()

    residents = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()
    demo = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == "1栋", Resident.activated)
        .order_by(Resident.id)
    ).first()
    family_doctors = [d for d in doctors if d.family]
    today = cn_date(now)
    # 签约：演示居民和同户成员签刘敏，另外 30 位随机分给两位家庭医生
    signed = {}
    if demo is not None:
        for r in residents:
            if r.house_id == demo.house_id:
                signed[r.id] = family_doctors[0]
    for r in rng.sample(list(residents), min(30, len(residents))):
        signed.setdefault(r.id, rng.choice(family_doctors))
    for rid, d in signed.items():
        db.add(HealthSigning(doctor_id=d.id, resident_id=rid, signed_on=today - timedelta(days=rng.randint(30, 400))))

    # 预约：过去 7 天到未来 6 天，每天十来个
    weeks = {d.id: week for d, (*_, week) in zip(doctors, DOCTORS, strict=True)}

    def slot_time(doctor: HealthDoctor, day) -> datetime | None:
        halves = weeks[doctor.id].get(day.weekday(), "")
        if not halves:
            return None
        start, end = rules.HALF_DAYS["am" if rng.choice(halves) == "a" else "pm"]
        sh, sm = (int(x) for x in start.split(":"))
        eh, em = (int(x) for x in end.split(":"))
        n = (eh * 60 + em - sh * 60 - sm) // rules.SLOT_MINUTES
        return cn_day_start(day) + timedelta(minutes=sh * 60 + sm + rules.SLOT_MINUTES * rng.randrange(n))

    used: dict[tuple[int, datetime], int] = {}
    for offset in range(-7, 7):
        day = today + timedelta(days=offset)
        for _ in range(rng.randint(6, 12)):
            doctor = rng.choice(doctors)
            at = slot_time(doctor, day)
            if at is None or used.get((doctor.id, at), 0) >= rules.SLOT_CAPACITY:
                continue
            used[(doctor.id, at)] = used.get((doctor.id, at), 0) + 1
            patient = rng.choice(residents)
            created = min(at - timedelta(hours=rng.randint(3, 72)), now - timedelta(minutes=rng.randint(5, 200)))
            if at < now:
                status = rng.choices(["done", "cancelled"], [9, 1])[0]
            else:
                status = rng.choices(["pending", "confirmed", "moved", "cancelled"], [4, 6, 1, 1])[0]
            a = HealthAppointment(
                resident_id=patient.id,
                booked_by=patient.id,
                doctor_id=doctor.id,
                starts_at=at,
                status=status,
                note=rng.choice(NOTES),
                created_at=created,
                confirmed_at=created + timedelta(minutes=40) if status in ("confirmed", "done") else None,
                handled_by=desk.id if status != "pending" else None,
            )
            if status == "moved":
                a.moved_from, a.move_reason = at - timedelta(hours=2), rng.choice(MOVE_REASONS)
            if status == "cancelled":
                a.cancelled_by, a.cancel_reason = "resident", "临时有事"
            db.add(a)

    if demo is None:
        return
    # 演示居民：同意过保存，两次问诊，一次授权给家庭医生；随问诊约了一个号；一条已回复的转家庭医生
    db.add(HealthConsent(resident_id=demo.id, version=rules.CONSENT_VERSION, agreed_at=now - timedelta(days=20)))
    for c in DEMO_CHATS:
        start = now - timedelta(days=c["days_ago"])
        msgs = [_msg(role, text, start + timedelta(minutes=i)) for i, (role, text) in enumerate(c["talk"])]
        msgs.append(_msg("ai", c["reply"], start + timedelta(minutes=len(msgs)), c["triage"]))
        triage = {**c["triage"], "level_name": rules.LEVELS[c["triage"]["level"]]}
        msgs[-1]["triage"] = triage
        db.add(
            HealthChat(
                resident_id=demo.id,
                title=c["title"][:20],
                messages=msgs,
                triage=triage,
                summary=c["summary"],
                summary_at=start + timedelta(minutes=10) if c["summary"] else None,
                shared=c["shared"],
                created_at=start,
                updated_at=start + timedelta(minutes=len(msgs)),
            )
        )
    tomorrow = today + timedelta(days=1)
    gp = family_doctors[0]
    db.add(
        HealthAppointment(
            resident_id=demo.id,
            booked_by=demo.id,
            doctor_id=gp.id,
            starts_at=cn_day_start(tomorrow) + timedelta(hours=9),
            status="confirmed",
            note="",
            summary=DEMO_CHATS[0]["summary"],
            created_at=now - timedelta(days=3),
            confirmed_at=now - timedelta(days=3) + timedelta(minutes=35),
            handled_by=desk.id,
        )
    )
    db.add(
        HealthReferral(
            resident_id=demo.id,
            doctor_id=gp.id,
            question="血压药是饭前吃还是饭后吃好？AI 说拿不准",
            summary=None,
            status="replied",
            reply="氨氯地平饭前饭后都可以，每天固定一个时间吃就行。下次来量血压时带上您的血压记录。",
            created_at=now - timedelta(days=5),
            replied_at=now - timedelta(days=5) + timedelta(hours=3),
        )
    )
