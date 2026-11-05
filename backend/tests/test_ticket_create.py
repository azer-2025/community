"""居民经智能体报修建单的内部接口（A2-23、A2-24）：只给自己绑定的当前房屋建单，分类、紧急度按规则校验。"""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.tickets import Ticket
from app.rules.tickets import CATEGORIES, URGENCY, URGENCY_LIMIT
from app.seed import seed_if_empty
from app.timeutil import utcnow

SERVICE = {"Authorization": f"Bearer {SERVICE_TOKEN}"}
URL = "/api/internal/tickets"


@pytest.fixture(scope="module")
def client():
    with SessionLocal() as db:
        seed_if_empty(db)
    with TestClient(app) as c:
        yield c


@pytest.fixture
def db():
    with SessionLocal() as session:
        yield session


def resident(db, activated: bool) -> Resident:
    return db.scalars(select(Resident).where(Resident.activated.is_(activated)).order_by(Resident.id)).first()


def body(r: Resident, **changes) -> dict:
    return {
        "resident_id": r.id,
        "house_id": r.house_id,
        "category": "管道漏水",
        "urgency": "urgent",
        "title": "厨房水管漏水",
        "description": "水槽下面的软管一直滴水，下午在家",
        **changes,
    }


def ticket_count(db) -> int:
    db.expire_all()
    return db.scalar(select(func.count()).select_from(Ticket))


def test_creates_ticket_for_bound_resident(client, db):
    r = resident(db, True)
    before = utcnow()
    res = client.post(URL, json=body(r, photos=["https://example.com/a.jpg"]), headers=SERVICE)
    assert res.status_code == 201, res.text
    data = res.json()
    assert set(data) == {"ticket_no", "title", "category", "urgency", "due_at"}
    ticket = db.scalar(select(Ticket).where(Ticket.no == data["ticket_no"]))
    assert (ticket.house_id, ticket.resident_id, ticket.source, ticket.status) == (r.house_id, r.id, "ai", "pending")
    assert ticket.due_at - ticket.created_at == URGENCY_LIMIT["urgent"]
    assert ticket.created_at >= before.replace(microsecond=0)
    event = ticket.events[0]
    assert (event.action, event.actor, event.photos) == ("建单", r.name, ["https://example.com/a.jpg"])
    # 给智能体的时间是北京时间，模型照着念不会差 8 小时
    assert datetime.fromisoformat(data["due_at"]) == ticket.due_at.replace(tzinfo=UTC, microsecond=0)
    assert data["due_at"].endswith("+08:00")


@pytest.mark.parametrize("bound", [False, True])
def test_rejects_unbound_or_other_house(client, db, bound):
    r = resident(db, bound)
    other = db.scalar(select(Resident.house_id).where(Resident.house_id != r.house_id))
    house = r.house_id if not bound else other
    before = ticket_count(db)
    res = client.post(URL, json=body(r, house_id=house), headers=SERVICE)
    assert res.status_code == 403
    assert "绑定" in res.json()["detail"]
    assert ticket_count(db) == before


def test_rejects_missing_resident(client, db):
    r = resident(db, True)
    assert client.post(URL, json=body(r, resident_id=10**8), headers=SERVICE).status_code == 403


@pytest.mark.parametrize(
    ("changes", "words"),
    [
        ({"category": "下水道"}, ["下水道", *CATEGORIES]),
        ({"urgency": "high"}, ["high", *URGENCY]),
        ({"title": " 漏 "}, ["标题"]),
        ({"title": "漏" * 101}, ["标题"]),
        ({"description": "漏" * 2001}, ["描述"]),
        ({"photos": ["p"] * 10}, ["照片"]),
    ],
)
def test_rejects_invalid_arguments(client, db, changes, words):
    before = ticket_count(db)
    res = client.post(URL, json=body(resident(db, True), **changes), headers=SERVICE)
    assert res.status_code == 400
    detail = res.json()["detail"]
    assert all(w in detail for w in words), detail  # 错误说明列出能选的值，模型据此改正
    assert ticket_count(db) == before
