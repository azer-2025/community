"""报告解读演示数据（A，D-133）：演示登录的居民有一份血脂肝功能、一份血常规的解读；第一位建了档案的老人（演示居民是授权家属）
有一份糖化血红蛋白和肾功能的化验单解读。内容照真模型解读的格式写好（演示环境不一定配了模型密钥），偏高偏低按参考范围现算。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.elders import Elder
from ..models.houses import Building, House, Resident
from ..models.report import Report
from ..services.report import normalize
from ..timeutil import cn_date

REQUIRES = ("houses", "elders", "medication")
DEMO_BUILDING = "1栋"


def item(name: str, value: str, unit: str, ref: str, plain: str, recheck: bool = False) -> dict:
    return {
        "name": name,
        "value": value,
        "unit": unit,
        "range": ref,
        "flag": "normal",
        "plain": plain,
        "recheck": recheck,
    }


LIPIDS = {
    "kind": "lab",
    "title": "血脂、肝功能",
    "hospital": "汉阳澍社区卫生服务中心",
    "items": [
        item(
            "总胆固醇", "6.12", "mmol/L", "0-5.2", "血里胆固醇的总量，偏高时血管容易长斑块，和吃得油、活动少有关", True
        ),
        item("甘油三酯", "1.86", "mmol/L", "0-1.7", "血里的「油」，刚吃过油腻的或喝酒会偏高，偏高一点先管住嘴", True),
        item(
            "低密度脂蛋白胆固醇",
            "3.62",
            "mmol/L",
            "0-3.4",
            "俗称「坏胆固醇」，是堵血管的主要原因，有高血压的人要控制得更低",
            True,
        ),
        item("高密度脂蛋白胆固醇", "1.12", "mmol/L", "1.04-1.55", "俗称「好胆固醇」，能把血管里多余的胆固醇带走，正常"),
        item("谷丙转氨酶", "28", "U/L", "9-50", "看肝细胞有没有受损，正常说明肝脏没有明显炎症"),
        item("谷草转氨酶", "24", "U/L", "15-40", "也是看肝脏和心肌有没有受损的，正常"),
    ],
    "rechecks": [
        {
            "item": "低密度脂蛋白胆固醇",
            "why": "比正常高，又有高血压，建议找医生看要不要吃降脂药，3 个月后复查",
            "department": "心血管内科",
        },
        {"item": "甘油三酯", "why": "略高，少吃油炸和甜食、少喝酒，3 个月后空腹复查", "department": "全科"},
    ],
    "summary": "肝功能正常；血脂有三项偏高，主要是「坏胆固醇」高。您有高血压，血脂要控制得更严，建议带着这份报告找家庭医生或心血管内科，看要不要用药，3 个月后复查。",
    "urgent": False,
}
BLOOD = {
    "kind": "lab",
    "title": "血常规",
    "hospital": "汉阳澍社区卫生服务中心",
    "items": [
        item(
            "白细胞计数",
            "10.8",
            "10^9/L",
            "3.5-9.5",
            "白细胞是身体里抵抗细菌的「兵」，偏高常见于最近有炎症或感冒",
            True,
        ),
        item("中性粒细胞百分比", "78.2", "%", "40-75", "白细胞里打细菌的主力，偏高多半是有细菌感染", True),
        item("红细胞计数", "4.62", "10^12/L", "4.3-5.8", "负责运氧气的细胞，数量正常"),
        item("血红蛋白", "142", "g/L", "130-175", "看有没有贫血的主要指标，正常"),
        item("血小板计数", "236", "10^9/L", "125-350", "管止血的，正常"),
    ],
    "rechecks": [
        {
            "item": "白细胞计数",
            "why": "比正常高一点，如果最近感冒发烧可能和这个有关，好了以后 1～2 周复查",
            "department": "全科",
        },
    ],
    "summary": "没有贫血，血小板正常；白细胞和中性粒细胞略高，常见于最近有感冒、嗓子发炎等感染。没有发烧不舒服的话 1～2 周后复查一次；发烧不退请去看医生。",
    "urgent": False,
}
ELDER_LAB = {
    "kind": "lab",
    "title": "糖化血红蛋白、肾功能",
    "hospital": "武汉市汉阳区人民医院",
    "items": [
        item("糖化血红蛋白", "7.9", "%", "4-6", "反映最近 2～3 个月的平均血糖，糖尿病的人一般要控制在 7 以下", True),
        item("空腹血糖", "8.2", "mmol/L", "3.9-6.1", "早上没吃东西时的血糖，偏高说明血糖控制得不够好", True),
        item("肌酐", "96", "μmol/L", "57-111", "看肾脏排毒功能的，正常"),
        item("尿素", "6.8", "mmol/L", "3.1-8.0", "也是看肾功能的，正常"),
        item("尿酸", "452", "μmol/L", "208-428", "尿酸高了容易痛风、伤肾，少吃海鲜、动物内脏，少喝啤酒", True),
    ],
    "rechecks": [
        {"item": "糖化血红蛋白", "why": "高于 7，说明这几个月血糖偏高，要找医生调整降糖药", "department": "内分泌科"},
        {"item": "尿酸", "why": "略高，注意饮食，3 个月后复查", "department": "全科"},
    ],
    "summary": "肾功能正常；这几个月血糖控制得不够好（糖化血红蛋白 7.9），尿酸也略高。建议近期带着报告去内分泌科调整用药，平时少吃主食和甜食，饭后走一走。",
    "urgent": False,
}


def add(db: Session, patient: Resident, by: Resident, data: dict, now: datetime, days_ago: int) -> None:
    out = normalize(data)
    out.pop("readable")
    out["report_date"] = cn_date(now) - timedelta(days=days_ago + 1)
    db.add(
        Report(
            resident_id=patient.id,
            uploaded_by=by.id,
            pages=1,
            created_at=now - timedelta(days=days_ago),
            **out,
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
    add(db, demo, demo, BLOOD, now, 20)
    add(db, demo, demo, LIPIDS, now, 5)
    elder = db.scalars(select(Elder).where(Elder.resident_id.is_not(None)).order_by(Elder.id)).first()
    if elder is not None and elder.resident_id != demo.id:
        add(db, elder.resident, demo, ELDER_LAB, now, 3)
    db.flush()
