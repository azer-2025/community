"""一句话草稿（D-259）：只填表不写库；没模型时规则也能用。"""

from uuid import uuid4

import pytest
from points_kit import ConfirmingClient as TestClient
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.community import CommunityItem
from app.models.houses import Building, House, Resident
from app.security import create_resident_token
from app.services import community_draft

c = TestClient(app)


def _family(db) -> Resident:
    building = db.scalar(select(Building).where(Building.name == "草稿测试楼"))
    if building is None:
        building = Building(name="草稿测试楼")
        db.add(building)
        db.flush()
    suffix = uuid4().hex[:6]
    house = House(building_id=building.id, unit=1, room=f"草稿-{suffix}", area=80)
    db.add(house)
    db.flush()
    r = Resident(name="草稿居民", phone=f"199{suffix}3", house_id=house.id, relation="业主", activated=True)
    db.add(r)
    db.flush()
    return r


@pytest.fixture
def me():
    with SessionLocal() as db:
        r = _family(db)
        db.commit()
        db.refresh(r)
        return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def test_rule_item_parsing():
    fields = community_draft.rule_item("我家有个电钻，八成新，50 块卖了，3 号楼")
    assert fields["price_fen"] == 5000
    assert fields["category"] == "tool"
    assert "电钻" in fields["title"]


def test_free_item_is_zero():
    assert community_draft.rule_item("婴儿推车免费送")["price_fen"] == 0


def test_rule_activity_parsing():
    fields = community_draft.rule_activity("周六下午3点在活动室办亲子手工，30 个名额")
    assert fields["capacity"] == 30
    assert fields["place"] == "活动室"
    assert "T15:00" in fields["start"]


def test_draft_does_not_write(me):
    with SessionLocal() as db:
        before = db.scalar(select(func.count()).select_from(CommunityItem))
    r = c.post("/api/community/draft", headers=auth(me), json={"kind": "item", "text": "旧风扇，20 块"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["fields"]["price_fen"] == 2000
    assert body["source"] in ("ai", "rule")
    with SessionLocal() as db:
        after = db.scalar(select(func.count()).select_from(CommunityItem))
    assert after == before


def test_draft_blocks_banned_words(me):
    r = c.post("/api/community/draft", headers=auth(me), json={"kind": "item", "text": "加微信便宜卖"})
    assert r.status_code == 400
