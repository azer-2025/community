"""慢病管理演示数据（A，D-133）：演示登录的居民最近 30 天早晚量血压（偶尔偏高）、隔几天测空腹血糖、每周称体重，绑了一台血压计；
第一位建了档案的老人（演示居民是他的授权家属，见 seed/medication.py）血压控制得不好，前天有一次高血压 3 级，家属收到了提醒；
两人都有家庭医生的随访记录。分级按 rules 现算，和居民自己记的一样。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.chronic import ChronicDevice, ChronicFollowup, ChronicReading
from ..models.elders import Elder
from ..models.houses import Building, House, Resident
from ..rules import chronic as rules
from ..services import notify
from ..services.chronic import Reading, classify, value_text
from ..timeutil import cn_date, cn_day_start

REQUIRES = ("houses", "elders", "medication")
DEMO_BUILDING = "1栋"

FOLLOWUPS = [
    # (几天前, 医生, 方式, 情况, 嘱咐, 几天后下次)
    (
        62,
        "陈晓燕",
        "clinic",
        "血压 146/92 mmHg，近一个月自测多在 135～150 / 85～95；没有头晕胸闷。空腹血糖 6.3。",
        "氨氯地平继续每天早上 1 片；少吃咸菜腌肉，每天盐不超过 5 克；每天快走 30 分钟。",
        30,
    ),
    (
        32,
        "陈晓燕",
        "phone",
        "电话问了这个月自测情况：早上血压 130～142 / 82～90，比上次好一些；按时吃药，没有不舒服。",
        "继续按时吃药、早晚各量一次血压记下来；下次来门诊抽血查血脂和肝功能。",
        28,
    ),
    (
        4,
        "陈晓燕",
        "visit",
        "上门测血压 138/86 mmHg，心率 72 次/分；看了手机上的记录，晨起偶有偏高。血脂复查低密度脂蛋白 3.6，偏高。",
        "加了阿托伐他汀睡前 1 片；早上起床先坐一会儿再量；体重再减 2～3 公斤更好。",
        26,
    ),
]
ELDER_FOLLOWUPS = [
    (
        40,
        "刘建平",
        "visit",
        "上门随访：血压 158/96 mmHg，偶尔头晕；空腹血糖 7.4，二甲双胍在吃。独居，子女每周来一次。",
        "缬沙坦加到每天 1 粒照常吃；头晕时先坐下别起猛；每天早晚量血压，家里装了血压计。",
        30,
    ),
    (
        9,
        "刘建平",
        "phone",
        "电话随访：这周自测血压多在 150～165 / 90～100，比上次高；说最近睡得不好。",
        "这两周血压一直偏高要来门诊调药，已约下周二上午；有胸闷、剧烈头痛立刻打 120。",
        5,
    ),
]


def _add(db: Session, patient: Resident, kind: str, when: datetime, r: Reading, source: str, by: Resident | None):
    level, name = classify(r)
    row = ChronicReading(
        resident_id=patient.id,
        kind=kind,
        value=r.value,
        value2=r.value2,
        pulse=r.pulse,
        context=r.context,
        measured_at=when,
        source=source,
        level=level,
        level_name=name,
        recorded_by=by.id if by else None,
    )
    db.add(row)
    if kind == "bp" and r.pulse is not None:
        hr_level, hr_name = classify(Reading("hr", r.pulse))
        db.add(
            ChronicReading(
                resident_id=patient.id,
                kind="hr",
                value=r.pulse,
                measured_at=when,
                source=source,
                level=hr_level,
                level_name=hr_name,
                recorded_by=row.recorded_by,
            )
        )
    return row


def history(db: Session, rng: random.Random, patient: Resident, now: datetime, base: tuple[int, int], weight: float):
    """最近 30 天：早上 7 点多、晚上 8 点多量血压（北京时间），每 3 天测一次空腹血糖，每周称一次体重。"""
    today = cn_date(now)
    sbp, dbp = base
    for back in range(29, -1, -1):
        day = today - timedelta(days=back)
        start = cn_day_start(day)
        for hour, extra in ((7, 6), (20, 0)):
            when = start + timedelta(hours=hour, minutes=rng.randint(0, 40))
            if when > now or rng.random() < 0.12:
                continue
            s = sbp + extra + rng.randint(-8, 10)
            d = dbp + extra // 2 + rng.randint(-5, 6)
            source = "device" if hour == 7 and back % 2 == 0 else "manual"
            _add(
                db,
                patient,
                "bp",
                when,
                Reading("bp", s, d, rng.randint(62, 86)),
                source,
                None if source == "device" else patient,
            )
        if back % 3 == 0:
            when = start + timedelta(hours=6, minutes=50)
            if when <= now:
                g = round(rng.uniform(5.4, 7.3), 1)
                _add(db, patient, "glucose", when, Reading("glucose", g, context="fasting"), "manual", patient)
        if back % 3 == 1:
            when = start + timedelta(hours=14)
            if when <= now:
                g = round(rng.uniform(7.0, 10.2), 1)
                _add(db, patient, "glucose", when, Reading("glucose", g, context="after_meal"), "manual", patient)
        if back % 7 == 0:
            when = start + timedelta(hours=7, minutes=10)
            if when <= now:
                w = round(weight + back * 0.05 + rng.uniform(-0.3, 0.3), 1)
                _add(db, patient, "weight", when, Reading("weight", w), "manual", patient)


def followups(db: Session, patient: Resident, rows, now: datetime) -> None:
    today = cn_date(now)
    for back, doctor, way, findings, advice, nxt in rows:
        visited = today - timedelta(days=back)
        db.add(
            ChronicFollowup(
                resident_id=patient.id,
                doctor=doctor,
                team="汉阳澍社区卫生服务中心 家庭医生团队",
                way=way,
                visited_on=visited,
                findings=findings,
                advice=advice,
                next_on=visited + timedelta(days=nxt),
            )
        )


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    demo = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()
    if demo is None:
        return
    history(db, rng, demo, now, (126, 79), 71.5)
    followups(db, demo, FOLLOWUPS, now)
    db.add(ChronicDevice(resident_id=demo.id, kind="bp", sn="YX-BP-20261001", name="家里的血压计", bound_by=demo.id))

    elder = db.scalars(select(Elder).where(Elder.resident_id.is_not(None)).order_by(Elder.id)).first()
    if elder is None or elder.resident_id == demo.id:
        return
    patient = elder.resident
    history(db, rng, patient, now, (152, 92), 63.0)
    followups(db, patient, ELDER_FOLLOWUPS, now)
    # 前天早上一次高血压 3 级：本人和授权家属（演示居民）都收到了提醒
    when = cn_day_start(cn_date(now) - timedelta(days=2)) + timedelta(hours=7, minutes=25)
    row = _add(db, patient, "bp", when, Reading("bp", 186, 108, 88), "manual", patient)
    row.notified, row.family_told = 2, True
    db.flush()
    advice = rules.LEVEL_ADVICE[row.level]
    notify.send(
        db,
        biz="chronic",
        title=f"{patient.name}的血压{rules.LEVELS[row.level]}",
        body=f"{patient.name}刚测的血压 {value_text(row)}，{row.level_name}。{advice}。方便的话打个电话问问。",
        link=f"/s/chronic/?p={patient.id}",
        channels=rules.FAMILY_CHANNELS,
        resident=demo,
    )
    db.flush()
