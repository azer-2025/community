"""惠民政策（B，D-217）：首批政策（docs/policy-data/policies-wave1.xlsx，居民 44 条、企业 22 条）和演示居民的画像、申请。

- 政策照 Excel 原样导入（和后台「导入 Excel」同一套校验）。居民政策里有办理渠道、没过失效日期的改成「上架」，核对一栏写明
  「〔演示〕」：这些是真实政策，但还没经街道核对（B2-68），只在测试服务器上演示用；企业政策保持「待核对」。
- 演示登录的那位居民（1栋第一位已绑定的）和另外 11 位已绑定居民授权了不同的画像：老人、低保、残疾、新手爸妈、租房上班族……
  「为我推荐」三组都有内容。演示居民记了 3 条申请（一条明天提醒），两条政策做过上架推送，消息里能看到。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import REPO_DIR
from ..models.elders import Elder
from ..models.houses import Building, House, Resident
from ..models.policy import Policy, PolicyApplication
from ..rules.policy import PUBLISHED
from ..services.policy import PolicyImport, grant, publish_problems, push_policy, read_workbook
from ..timeutil import cn_today

REQUIRES = ("houses", "elders")
WAVE1 = REPO_DIR / "docs" / "policy-data" / "policies-wave1.xlsx"
DEMO_REVIEW = "〔演示〕测试服务器演示用，真实政策，尚未经街道核对"

# 演示画像：字段 → 值。「老人」那几位用老人档案里的年龄算出生年月。
PROFILES = [
    # 0 演示居民：47 岁上班族，家里有 80 多岁的老人，有房、交公积金
    {
        "年龄": "1979-06",
        "户籍": "汉阳区",
        "家里有老人": "82",
        "家里有孩子": "无",
        "医保": "职工医保",
        "养老保险": "职工养老",
        "身份": "独生子女父母",
        "住房": "自有住房",
        "公积金": "在缴",
        "姓名": "",
        "联系电话": "",
        "住址": "",
    },
    {"年龄": "elder", "户籍": "汉阳区", "医保": "居民医保", "养老保险": "已退休领取", "身份": "无", "住房": "自有住房"},
    {"年龄": "elder", "户籍": "武汉市其他区", "身份": "低保", "家庭人均月收入": "低于低保标准", "医保": "居民医保"},
    {"年龄": "elder", "户籍": "汉阳区", "身份": "残疾", "残疾等级": "二级", "姓名": "", "住址": ""},
    # 新手爸妈：孩子 1 岁，租房
    {
        "年龄": "1994-09",
        "户籍": "汉阳区",
        "家里有孩子": "1",
        "医保": "职工医保",
        "住房": "租房",
        "公积金": "在缴",
        "姓名": "",
        "联系电话": "",
        "住址": "",
    },
    # 灵活就业、租房
    {"年龄": "1990-02", "户籍": "湖北省其他市", "身份": "灵活就业", "养老保险": "居民养老", "住房": "租房"},
    # 失业登记
    {"年龄": "1985-12", "户籍": "汉阳区", "身份": "失业登记", "医保": "不清楚"},
    # 低保边缘家庭，孩子上小学
    {"年龄": "1983-04", "户籍": "汉阳区", "家庭人均月收入": "低保标准～2 倍", "家里有孩子": "9", "身份": "低收入"},
    # 退役军人，有房
    {"年龄": "1975-08", "户籍": "汉阳区", "身份": "退役军人", "住房": "自有住房", "公积金": "没缴"},
    # 只授权了年龄和户籍
    {"年龄": "1958-03", "户籍": "汉阳区"},
    # 省外来汉，租房
    {"年龄": "1999-07", "户籍": "省外", "住房": "无房", "公积金": "在缴", "医保": "职工医保"},
    # 残疾儿童家庭
    {"年龄": "1988-11", "户籍": "武汉市其他区", "家里有孩子": "5", "身份": "无"},
]


def _birth(age: int) -> str:
    today = cn_today()
    return f"{today.year - age}-{1 if today.month == 12 else today.month + 1:02d}"  # 下个月过生日：今年还是 age 岁


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    if not WAVE1.is_file():
        raise RuntimeError(f"演示数据要用首批政策 {WAVE1}，镜像里要带上 docs/policy-data/（Dockerfile）")
    plan = PolicyImport(db, read_workbook(WAVE1.name, WAVE1.read_bytes()))
    bad = [item.code for item in plan.items.values() if item.action == "error"]
    if bad:
        raise RuntimeError(f"首批政策有错，导入不了：{'、'.join(bad)}")
    plan.write(db)
    db.flush()
    policies = {p.code: p for p in db.scalars(select(Policy))}
    for p in policies.values():
        if p.audience == "居民" and not publish_problems(DEMO_REVIEW, len(p.channels), p.effective_to):
            p.status, p.review = PUBLISHED, DEMO_REVIEW
    db.flush()

    residents = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Resident.activated, Building.name == "1栋")
        .order_by(Resident.id)
    ).all()
    elders = {
        e.resident_id: e for e in db.scalars(select(Elder).where(Elder.resident_id.is_not(None)).order_by(Elder.id))
    }
    elder_residents = [db.get(Resident, rid) for rid in elders]
    others = [r for r in residents[1:] if r.id not in elders]
    demo = residents[0]
    people = [demo, *elder_residents[:3], *others[: len(PROFILES) - 4]]
    for person, profile in zip(people, PROFILES, strict=False):
        for name, value in sorted(profile.items(), key=lambda kv: kv[0] == "残疾等级"):
            if value == "elder":
                value = _birth(elders[person.id].age) if person.id in elders else "1945-05"
            grant(db, person, name, value)

    today = cn_today()
    for code, status, note, remind in (
        ("R0044", "已提交", "在个税 App 里填了专项附加扣除", None),
        ("R0037", "准备材料", "等电梯加装的发票", today + timedelta(days=1)),
        ("R0038", "审核中", "11 月初交到公积金中心", today + timedelta(days=12)),
    ):
        p = policies[code]
        names = [m.name for m in p.materials]
        db.add(
            PolicyApplication(
                resident_id=demo.id,
                policy_id=p.id,
                status=status,
                note=note,
                ready=names[:1] if status == "准备材料" else names,  # 准备材料的只备好了第一项
                remind_on=remind,
                created_at=now - timedelta(days=rng.randint(3, 9)),
            )
        )
    for code in ("R0044", "R0041"):  # 演示「新政策上架推送」：这两条按授权的信息推给匹配的居民
        push_policy(db, policies[code])
