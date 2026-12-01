"""周边好店「浏览」接口的容错（ui-check 反复红的那一页）。

`POST /api/resident/shops/posts/seen` 在页面加载时对露出的内容逐条记浏览。
演示数据重建后，老内容可能指向已经不存在的商户，`visible()` 以前直接取 `.status`，抛 AttributeError → 500。
"""

from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.models.merchant import Merchant
from app.services import marketing


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Merchant.__table__.create(engine)
    with Session(engine) as s:
        yield s


def test_content_of_missing_merchant_is_not_visible(db):
    """商户行没了（演示数据重建过）：按看不到处理，不抛异常。"""
    content = SimpleNamespace(status=marketing.SHOW_FROM[0], merchant_id=999)
    assert marketing.visible(db, content) is False


def test_none_content_is_not_visible(db):
    assert marketing.visible(db, None) is False


def test_unpublished_content_is_not_visible(db):
    content = SimpleNamespace(status="draft", merchant_id=999)
    assert marketing.visible(db, content) is False
