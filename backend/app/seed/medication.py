"""用药提醒演示数据（A，D-108、D-121）：演示登录的居民自己在吃降压药；建了档案的老人在吃两三样药，近 7 天的服药记录
（大多按时吃了，有电话按 1 的、家人帮着记的，也有没吃的），今天到点的提醒、打过的电话；第一位老人最近连着 2 次没吃，
家属收到了提醒；有一样药快吃完了。

演示时用 /api/dev/demo-login 登录的居民（1 栋第一位绑定的居民）也登记成第一位老人的家属联系人，这样「家属看老人用药、看到漏吃提示」
能直接演示（只在演示数据里，老人档案归 B，这里只加一条联系人）。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.elders import Elder, FamilyContact
from ..models.houses import Building, House, Resident
from ..models.medication import (
    MISSED,
    PENDING,
    TAKEN,
    Medication,
    MedicationCall,
    MedicationConsent,
    MedicationDose,
    MedicationPlan,
    MedicationProfile,
)
from ..rules import medication as rules
from ..services import notify
from ..services.medication import SlotItem, call_name, due_at, message_text, voice_script
from ..timeutil import cn_date

REQUIRES = ("houses", "elders")
DEMO_BUILDING = "1栋"  # 和 routers/dev_demo.py 的演示楼一致
FEMALE = "兰芳珍梅霞英娟丽"  # 演示数据按名字最后一个字定性别（只用于演示，真用户在页面里选）

# (药名, 规格, 每次多少, 单位, 什么时候吃, 提醒时间, 开始了几天)
DEMO_MEDS = [
    ("苯磺酸氨氯地平片", "5mg×28片", 1, "片", "", ("08:00",), 12),
    ("阿托伐他汀钙片", "20mg×7片", 1, "片", "bedtime", ("21:00",), 3),
]
ELDER_MEDS = [
    [
        ("盐酸二甲双胍片", "0.25g×48片", 1, "片", "with_meal", ("07:30", "12:00", "18:00"), 13),
        ("阿司匹林肠溶片", "100mg×30片", 1, "片", "after_meal", ("08:00",), 20),
    ],
    [
        ("缬沙坦胶囊", "80mg×14粒", 1, "粒", "", ("08:00",), 9),
        ("甲钴胺片", "0.5mg×20片", 1, "片", "after_meal", ("08:00", "20:00"), 6),
    ],
    [("硝苯地平控释片", "30mg×7片", 1, "片", "", ("08:00",), 4)],
    [
        ("单硝酸异山梨酯缓释片", "40mg×24片", 1, "片", "", ("08:00",), 15),
        ("氯吡格雷片", "75mg×7片", 1, "片", "after_meal", ("08:00",), 2),
    ],
]


def add_meds(db: Session, patient: Resident, rows, now: datetime, by: Resident | None = None) -> list:
    today = cn_date(now)
    out = []
    for name, spec, dose, unit, timing, times, days in rows:
        med = Medication(
            resident_id=patient.id,
            name=name,
            spec=spec,
            route="口服",
            dose=dose,
            dose_unit=unit,
            times_per_day=len(times),
            timing=timing,
            created_by=(by or patient).id,
            confirmed_at=now - timedelta(days=days),
            start_date=today - timedelta(days=days),
        )
        db.add(med)
        db.flush()
        plans = [
            MedicationPlan(medication_id=med.id, at=t, dose=dose, created_at=now - timedelta(days=days)) for t in times
        ]
        db.add_all(plans)
        db.flush()
        out.append((med, plans))
    return out


def history(db: Session, rng: random.Random, patient: Resident, meds: list, now: datetime, miss_last: bool) -> None:
    """近 7 天到今天已到点的服药记录；miss_last 的最近两个时间记没吃（连着 2 次）。"""
    today = cn_date(now)
    slots = sorted(
        {
            (due_at(today - timedelta(days=back), p.at), p.at)
            for back in range(7)
            for med, plans in meds
            for p in plans
            if today - timedelta(days=back) >= med.start_date
        }
    )
    slots = [s for s in slots if s[0] <= now]
    missed = set(slots[-2:]) if miss_last else set()
    for due, at in slots:
        recent = now - due < timedelta(minutes=rules.MISSED_AFTER_MINUTES)
        if (due, at) in missed:
            status = MISSED
        elif recent:
            status = PENDING
        else:
            status = TAKEN if rng.random() < 0.9 else MISSED
        method = rng.choice(["button", "button", "phone", "family"]) if status == TAKEN else ""
        group = [(m, p) for m, plans in meds for p in plans if p.at == at and m.start_date <= cn_date(due)]
        for med, plan in group:
            db.add(
                MedicationDose(
                    plan_id=plan.id,
                    medication_id=med.id,
                    resident_id=patient.id,
                    due_at=due,
                    status=status,
                    method=method,
                    recorded_at=due + timedelta(minutes=rng.randint(5, 50)) if status == TAKEN else None,
                    recorded_by=patient.id if status == TAKEN else None,
                    reminded_at=due,
                )
            )
        if status == MISSED or method == "phone" or (recent and now - due >= timedelta(minutes=30)):
            items = [SlotItem(m.name, p.dose, m.dose_unit, m.timing) for m, p in group]
            n = rules.CALL_MAX if status == MISSED else 1
            for i in range(n):
                key = "1" if method == "phone" else ("none" if status == MISSED else "")
                called = due + timedelta(minutes=rules.CALL_AFTER_MINUTES + i * rules.CALL_RETRY_MINUTES)
                db.add(
                    MedicationCall(
                        resident_id=patient.id,
                        due_at=due,
                        phone=patient.phone,
                        script=voice_script(call_name(patient.name, "", None), at, items),
                        speech_rate=rules.VOICE_SPEECH_RATE,
                        called_at=called,
                        key=key,
                        answered_at=called + timedelta(seconds=40) if key else None,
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
    elders = db.scalars(select(Elder).where(Elder.resident_id.is_not(None)).order_by(Elder.id)).all()
    if demo is None or not elders:
        return
    db.add(MedicationConsent(resident_id=demo.id, version=rules.CONSENT_VERSION))
    demo_meds = add_meds(db, demo, DEMO_MEDS, now)
    history(db, rng, demo, demo_meds, now, miss_last=False)

    for i, (elder, rows) in enumerate(zip(elders, ELDER_MEDS, strict=False)):
        patient = elder.resident
        if patient.id == demo.id:
            continue
        db.add(MedicationConsent(resident_id=patient.id, version=rules.CONSENT_VERSION))
        female = patient.name[-1] in FEMALE
        db.add(MedicationProfile(resident_id=patient.id, gender="female" if female else ("male" if i % 2 else "")))
        meds = add_meds(db, patient, rows, now)
        history(db, rng, patient, meds, now, miss_last=i == 0)
        if i == 0:
            # 演示登录的居民是第一位老人的家属联系人（老人签了授权书），能看老人的用药，也收到了漏吃提醒
            elder.consent_at = elder.consent_at or now - timedelta(days=5)
            if demo.phone not in {c.phone for c in elder.contacts}:
                elder.contacts.append(FamilyContact(name=demo.name, phone=demo.phone, relation="子女", priority=3))
            title = f"{patient.name}连着 {rules.MISSED_STREAK} 次没吃药"
            body = f"{patient.name}最近连着 {rules.MISSED_STREAK} 次到点提醒吃药，都没记吃了。方便的话打个电话问问，也可能是吃了忘了记。"
            notify.send(
                db,
                biz="medication",
                title=title,
                body=body,
                link=f"/s/medication?p={patient.id}",
                channels=rules.FAMILY_CHANNELS,
                resident=demo,
            )
    med, plans = demo_meds[0]
    notify.send(
        db,
        biz="medication",
        title="该吃药了",
        body=message_text(
            call_name(demo.name, "", None), plans[0].at, [SlotItem(med.name, med.dose, med.dose_unit, med.timing)]
        ),
        link="/s/medication",
        channels=rules.REMIND_CHANNELS,
        resident=demo,
    )
    db.flush()
