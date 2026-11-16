"""宠物管家演示数据（D-131）：演示登录的居民这一户养了一只猫、一只狗，有疫苗驱虫记录：
狗的体外驱虫过几天就到期、猫的体内驱虫已经过了，打开宠物管家首页就能看到提醒。

附近商圈（D-118）的演示店里「宠物」分类只有宠物美容和宠物用品店，没有宠物医院；这里补两家宠物医院（nearby_shop，
category=pet），宠物管家「附近」和健康问答里提示就医时用。真上线时由物业或商户在附近商圈里登记。

宠物照片用 DEMO_PHOTOS_DIR 里的橘猫、柯基（和邻里社区共用，不进仓库，见 docs/deploy.md），只在测试服务器带图。
"""

import random
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DEMO_PHOTOS_DIR, has_demo_photos
from ..models.houses import Building, House, Resident
from ..models.nearby import NearbyShop
from ..models.pets import Pet, PetCare
from ..rules import pets as rules
from ..services import household, photos
from ..services.pets import SERVICE
from ..timeutil import cn_date

REQUIRES = ("houses", "nearby")
DEMO_BUILDING = "1栋"

HOSPITALS = [
    (
        "爱宠动物医院",
        "宠物医院",
        "龟山北路 58 号",
        "南门往东 260 米",
        460,
        ["执业兽医在店", "可打疫苗"],
        "08:30–21:00",
        "疫苗、驱虫、绝育、内外科，猫狗常见病都看。",
    ),
    (
        "汉阳宠物急诊中心",
        "宠物医院",
        "汉阳大道 330 号",
        "东门打车 5 分钟",
        1600,
        ["24 小时急诊", "可拍片化验"],
        "全天 24 小时",
        "夜里急诊、拍片、化验、住院。",
    ),
]

# (名字, 种类, 品种, 性别, 生日, 体重, 照片, [(项目, 名称, 几天前做的)])
PETS = [
    (
        "橘子",
        "cat",
        "中华田园猫",
        "male",
        date(2023, 5, 1),
        5.2,
        "pet-orange-cat-0",
        [("vaccine", "猫三联", 200), ("deworm_in", "拜宠清", 95), ("deworm_out", "大宠爱", 12)],
    ),
    (
        "豆豆",
        "dog",
        "柯基",
        "female",
        date(2024, 9, 15),
        11.5,
        "pet-corgi-0",
        [("vaccine", "狂犬疫苗", 120), ("deworm_in", "拜宠清", 40), ("deworm_out", "福来恩", 26)],
    ),
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    for name, sub, addr, landmark, dist, tags, hours, intro in HOSPITALS:
        db.add(
            NearbyShop(
                name=name,
                category=rules.NEARBY_CATEGORY,
                sub=sub,
                address=addr,
                landmark=landmark,
                distance_m=dist,
                phone=f"027-8{rng.randint(1000000, 9999999)}",
                hours=hours,
                avg_fen=0,
                tags=tags,
                intro=intro,
                created_at=now - timedelta(days=60),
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
    today = cn_date(now)
    for name, species, breed, gender, birthday, weight, photo, cares in PETS:
        pet = Pet(
            house_id=demo.house_id,
            house_group=household.group_of(demo),
            name=name,
            species=species,
            breed=breed,
            gender=gender,
            birthday=birthday,
            weight_kg=weight,
            created_by=demo.id,
        )
        if has_demo_photos(DEMO_PHOTOS_DIR):
            path = DEMO_PHOTOS_DIR / f"{photo}.jpg"
            p = photos.from_bytes(db, SERVICE, path.read_bytes(), path.name, "system:seed")
            pet.photo_id, pet.thumb_id = p.large.id, p.thumb.id
        db.add(pet)
        db.flush()
        for kind, care_name, ago in cares:
            done = today - timedelta(days=ago)
            db.add(
                PetCare(
                    pet_id=pet.id,
                    kind=kind,
                    name=care_name,
                    done_on=done,
                    next_on=done + timedelta(days=rules.CARE_INTERVAL_DAYS[kind]),
                    created_by=demo.id,
                )
            )
