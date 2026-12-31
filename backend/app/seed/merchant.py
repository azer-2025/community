"""演示商户（商户端账号，B，docs/merchant.md 第 3 节）：6 家已通过（鲜多多两家门店），各一名店长和店员；
另有 2 家待审核、1 家已驳回，给后台「商户审核」演示。店名、地址都是演示数据，不是真实商户。
后加的三家（好邻居便利店、周记卤味、鲜果时光水果店）排在最后，前面几家的手机号和随机数不变。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.merchant import Merchant, MerchantStore, MerchantUser
from ..models.staff import Staff
from ..rules.merchant import CREDIT_CODE_CHARS, credit_check_char
from ._common import person_name

REQUIRES = ("staff",)

# 名称, 类别, 状态, 驳回原因, 几天前提交, 门店 [(门店名, 地址, 营业时间)]
MERCHANTS = [
    ("老街坊早餐铺", "餐饮", "approved", "", 20, [("老街坊早餐铺", "汉阳澍社区东门对面", "06:00–13:00")]),
    (
        "鲜多多生鲜",
        "生鲜",
        "approved",
        "",
        18,
        [
            ("鲜多多生鲜（东门店）", "汉阳澍社区东门 3 号商铺", "07:00–21:00"),
            ("鲜多多生鲜（南门店）", "汉阳澍社区南门 1 号商铺", "07:00–21:00"),
        ],
    ),
    ("小林理发", "理发美容", "approved", "", 15, [("小林理发", "汉阳澍社区北门 8 号商铺", "09:00–21:00")]),
    ("甜心烘焙", "烘焙", "pending", "", 1, [("甜心烘焙", "汉阳澍社区南门 5 号商铺", "08:00–20:00")]),
    ("净衣坊洗衣", "洗衣", "pending", "", 0, [("净衣坊洗衣", "汉阳澍社区南门 2 号商铺", "08:30–20:30")]),
    (
        "阿芳水果",
        "生鲜",
        "rejected",
        "营业执照照片太模糊，看不清信用代码和经营者姓名，请重新拍一张清楚的",
        3,
        [("阿芳水果", "汉阳澍社区西门 6 号商铺", "08:00–22:00")],
    ),
    ("好邻居便利店", "便利店", "approved", "", 25, [("好邻居便利店", "汉阳澍社区 2 栋底商", "07:00–23:00")]),
    ("周记卤味", "餐饮", "approved", "", 12, [("周记卤味", "汉阳澍社区西门 3 号商铺", "10:00–20:30")]),
    (
        "鲜果时光水果店",
        "生鲜",
        "approved",
        "",
        8,
        [("鲜果时光水果店", "汉阳澍社区东门 5 号商铺", "08:00–22:00")],
    ),
]
# 新加的水果店默认线上付；老演示门店显式保留线下付，升级不改变已有门店的收银方式。
ONLINE_STORES = {"鲜果时光水果店"}


def credit_code(rng: random.Random) -> str:
    """个体工商户（92）、武汉市汉阳区（420105）开头的统一社会信用代码，校验码按 GB 32100-2015 算。"""
    body = "92420105MA4" + "".join(rng.choice(CREDIT_CODE_CHARS) for _ in range(6))
    return body + credit_check_char(body)


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    add(db, rng, now)


def add(db: Session, rng: random.Random, now: datetime, only: set[str] | None = None) -> None:
    """灌 MERCHANTS 里的商户；only 给了就只灌这几家（已有库补灌后加的商户，手机号按在表里的序号，和新库一致）。"""
    reviewer = db.scalar(select(Staff).where(Staff.username == "guanjia"))
    for i, (name, category, status, reason, days, stores) in enumerate(MERCHANTS, 1):
        if only is not None and name not in only:
            continue
        owner = person_name(rng)
        submitted = now - timedelta(days=days, hours=rng.randint(1, 8))
        m = Merchant(
            name=name,
            credit_code=credit_code(rng),
            contact_name=owner,
            contact_phone=f"1390000{i:02d}01",
            category=category,
            status=status,
            reject_reason=reason,
            created_at=submitted,
        )
        if status != "pending":
            m.reviewed_by, m.reviewed_at = reviewer.id, submitted + timedelta(hours=5)
        m.stores = [
            MerchantStore(
                name=s,
                address=a,
                phone=f"1390000{i:02d}01",
                hours=h,
                pay_mode="online" if s in ONLINE_STORES else "offline",
            )
            for s, a, h in stores
        ]
        db.add(m)
        db.flush()
        users = [MerchantUser(merchant_id=m.id, phone=m.contact_phone, name=owner, role="owner", created_at=submitted)]
        if status == "approved":
            users.append(
                MerchantUser(
                    merchant_id=m.id,
                    phone=f"1390000{i:02d}02",
                    name=person_name(rng),
                    role="clerk",
                    store_id=m.stores[0].id,
                    created_at=submitted + timedelta(days=1),
                )
            )
        db.add_all(users)
