"""门店检索回归（2026-12-03 召回评测暴露的三条漏召）。

纯服务层，不经过 HTTP：造 4 家店，验地标、空白、负例三类。
"""

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.models.nearby import NearbyShop
from app.services import nearby

SHOPS = [
    (1, "老张牛肉面", "food", "面馆", "汉阳大道 88 号", "小区东门对面", 120),
    (2, "康宁药房", "pharmacy", "药店", "龙阳大道 18 号", "小区东门往北", 150),
    (3, "张记卤味", "food", "熟食", "汉阳大道 96 号", "菜市场入口", 300),
    (4, "惠民便利店", "market", "便利店", "龙阳大道 5 号", "小区西门", 60),
]


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    NearbyShop.__table__.create(engine)
    with Session(engine) as s:
        for i, name, cat, sub, addr, landmark, dist in SHOPS:
            s.add(
                NearbyShop(
                    id=i,
                    name=name,
                    category=cat,
                    sub=sub,
                    address=addr,
                    landmark=landmark,
                    distance_m=dist,
                    avg_fen=2000,
                    review_count=0,
                    rating_sum=0,
                )
            )
        s.commit()
        yield s


def names(rows):
    return [s.name for s in rows]


def test_landmark_is_searchable(db):
    """居民常说「东门」「菜市场」，地标也要能搜（2026-12-03 前搜不到）"""
    assert names(nearby.shops(db, q="东门")) == ["老张牛肉面", "康宁药房"]
    assert names(nearby.shops(db, q="菜市场")) == ["张记卤味"]


def test_query_spaces_are_ignored(db):
    """「老张 牛肉面」这种带空格的自然写法要能命中"""
    assert names(nearby.shops(db, q="老张 牛肉面")) == ["老张牛肉面"]


def test_address_spaces_are_ignored(db):
    """地址里本来就有空格，查询去掉空格后仍要匹配"""
    assert names(nearby.shops(db, q="汉阳大道88号")) == ["老张牛肉面"]


def test_unknown_keyword_returns_nothing(db):
    """不存在的品类不能乱召回（误召回曾为 0，别为了提升召回把它弄脏）"""
    assert nearby.shops(db, q="螺蛳粉") == []
    assert nearby.shops(db, q="汉口江汉路") == []


def test_category_filter_still_works(db):
    """:param category: 分类过滤不受检索改动影响"""
    assert names(nearby.shops(db, q="东门", category="pharmacy")) == ["康宁药房"]
