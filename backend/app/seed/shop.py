"""演示商品（AI 店长，B）：已通过的 3 家商户的商品和价格，营销文案（B2-58）按它写。都是演示数据。"""

import random
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.merchant import MerchantStore
from ..models.shop import ShopProduct

REQUIRES = ("merchant",)

# 门店名 → [(商品, 分类, 单价·分)]
PRODUCTS = {
    "老街坊早餐铺": [("热干面", "面食", 700), ("豆皮", "小吃", 800), ("蛋酒", "饮品", 500), ("面窝", "小吃", 150)],
    "鲜多多生鲜（东门店）": [("洪湖莲藕", "蔬菜", 990), ("青菜", "蔬菜", 200), ("土鸡蛋（10 个）", "蛋类", 1500)],
    "鲜多多生鲜（南门店）": [("洪湖莲藕", "蔬菜", 990), ("砂糖橘", "水果", 500)],
    "小林理发": [("男士剪发", "剪发", 2500), ("学生剪发", "剪发", 1500), ("洗剪吹", "剪发", 3800)],
}


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    stores = {s.name: s for s in db.scalars(select(MerchantStore))}
    for store_name, items in PRODUCTS.items():
        db.add_all(ShopProduct(store_id=stores[store_name].id, name=n, category=c, price_fen=p) for n, c, p in items)
