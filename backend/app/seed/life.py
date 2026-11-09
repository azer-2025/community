"""演示服务商（生活助手，B，docs/life.md）：4 家覆盖保洁、家电维修、搬家、洗衣 4 个大类，3 家合作中、1 家待审核。
名称、价格都是演示数据，不是真实服务商的报价（真实价目在服务商招募 B1-56 后由服务商录入）。"""

import random
from datetime import date, datetime

from sqlalchemy.orm import Session

from ..models.life import LifePrice, LifeProvider, LifeWorker
from ..rules.life import ITEMS
from ..rules.merchant import CREDIT_CODE_CHARS, credit_check_char
from ._common import person_name

REQUIRES: tuple[str, ...] = ()

# 编号, 名称, 简称, 大类, 状态, 证书, [(项目, 单价·元, 档位, 起步, 包含, 时长·分钟)]
PROVIDERS = [
    (
        "P001",
        "武汉洁家家政服务有限公司",
        "洁家家政",
        ["保洁"],
        "合作中",
        "健康证",
        [
            ("日常保洁", 45, "", "2 小时起", "清洁工具和清洁剂", 120),
            ("深度保洁", 8, "", "起步价 300 元", "厨房、卫生间重点清洁", 300),
            ("油烟机清洗", 150, "", "", "拆洗油网、风轮", 90),
            ("空调清洗", 80, "", "", "挂机，含滤网和蒸发器", 60),
        ],
    ),
    (
        "P002",
        "汉阳区安达家电维修部",
        "安达家电",
        ["家电维修", "保洁"],
        "合作中",
        "特种作业操作证（制冷与空调作业）",
        [
            ("家电维修上门检测", 50, "", "", "上门检测，维修价现场另报", 60),
            ("空调清洗", 70, "", "", "挂机，含滤网和蒸发器", 60),
            ("冰箱、洗衣机清洗", 90, "", "", "", 60),
        ],
    ),
    (
        "P003",
        "武汉快运搬家有限公司",
        "快运搬家",
        ["搬家"],
        "合作中",
        "",
        [
            ("小型搬家", 300, "小型面包车", "含 2 名搬运工、2 小时", "", 120),
            ("小型搬家", 450, "中型面包车", "含 2 名搬运工、2 小时", "", 120),
            ("小型搬家", 650, "厢式货车", "含 2 名搬运工、2 小时", "", 180),
            ("单件搬运", 80, "", "", "一楼或有电梯", 60),
        ],
    ),
    (
        "P004",
        "汉阳区净衣坊洗衣店",
        "净衣坊",
        ["洗衣"],
        "待审核",
        "健康证",
        [
            ("衣物干洗、水洗", 25, "", "", "上门取送", 30),
            ("鞋类清洗", 30, "", "", "上门取送", 30),
            ("窗帘、地毯清洗", 12, "", "起步价 100 元", "", 60),
        ],
    ),
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    for i, (code, name, short, categories, status, cert, prices) in enumerate(PROVIDERS, 1):
        body = "91420105MA4L" + "".join(rng.choice(CREDIT_CODE_CHARS) for _ in range(5))
        db.add(
            LifeProvider(
                code=code,
                name=name,
                short_name=short,
                credit_code=body + credit_check_char(body),
                owner_name=person_name(rng),
                owner_phone=f"1386000{i:02d}01",
                service_phone=f"027-8400{i:04d}",
                categories=categories,
                contract_from=date(2026, 11, 1),
                contract_to=date(2027, 10, 31),
                settle_permille=100,
                status=status,
                created_at=now,
                workers=[
                    LifeWorker(
                        name=person_name(rng),
                        phone=f"1386000{i:02d}{n:02d}",
                        certs=[{"name": cert, "expires": "2027-12-31"}] if cert else [],
                    )
                    for n in range(2, 4)
                ],
                prices=[
                    LifePrice(
                        category=ITEMS[item][0],
                        item=item,
                        pricing=ITEMS[item][1],
                        price_fen=yuan * 100,
                        tier=tier,
                        minimum=minimum,
                        includes=includes,
                        duration_minutes=minutes,
                    )
                    for item, yuan, tier, minimum, includes, minutes in prices
                ],
            )
        )
