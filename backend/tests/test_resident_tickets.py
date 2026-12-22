from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from kids_kit import auth, c, make_people  # noqa: F401
from sqlalchemy import select

from app.db import SessionLocal
from app.models.houses import Resident
from app.models.tickets import Ticket
from app.models.workers import Worker

URL = "/api/resident/tickets"


@pytest.fixture
def people():
    rows = make_people("居民报修")
    with SessionLocal() as db:
        tenant = Resident(
            house_id=rows["parent"].house_id, name="租户", phone="19099999999", relation="租户", activated=True
        )
        db.add(tenant)
        db.commit()
        db.refresh(tenant)
        db.expunge(tenant)
    return {**rows, "tenant": tenant}


def form(**changes):
    return {
        "title": "水槽漏水",
        "description": "厨房水槽下方软管漏水",
        "urgency": "urgent",
        "category": "管道漏水",
        "idempotency_key": uuid4().hex,
        **changes,
    }


def test_submit_and_follow_repair_as_current_household(c, people):  # noqa: F811
    owner = auth(people["parent"])
    assert c.get(URL).status_code == 401
    assert "管道漏水" in c.get(f"{URL}/meta", headers=owner).json()["categories"]
    request = form()
    missing_photo = c.post(URL, headers=owner, json={**request, "photo_ids": [10**9]})
    assert missing_photo.status_code == 400
    response = c.post(URL, headers=owner, json=request)
    assert response.status_code == 201
    record = response.json()
    no = record["no"]
    assert record["created_at"] and record["status"] == "pending"
    assert record["description"] == request["description"] and "resident_phone" not in record
    assert c.post(URL, headers=owner, json=request).json()["no"] == no
    assert c.get(f"{URL}/{no}", headers=auth(people["family"])).status_code == 200
    for role in ("tenant", "other"):
        assert c.get(URL, headers=auth(people[role])).json()["total"] == 0
        assert c.get(f"{URL}/{no}", headers=auth(people[role])).status_code == 404

    login = c.post("/api/auth/login", json={"username": "zhuguan", "password": "Hys@2026"})
    assert login.status_code == 200
    staff = {"Authorization": "Bearer " + login.json()["token"]}
    manager = c.post("/api/auth/login", json={"username": "guanjia", "password": "Hys@2026"}).json()
    board = c.get(
        "/api/tickets", params={"status": "open", "q": no}, headers={"Authorization": "Bearer " + manager["token"]}
    )
    assert board.json()[0]["no"] == no and board.json()[0]["title"] == request["title"]
    with SessionLocal() as db:
        ticket = db.scalar(select(Ticket).where(Ticket.no == no))
        assert ticket.source == "manual"
        ticket_id = ticket.id
        worker_id = db.scalar(select(Worker.id).limit(1))
    assert c.post(f"/api/tickets/{ticket_id}/assign", headers=staff, json={"worker_id": worker_id}).status_code == 200
    stages = (("processing", "上门检查"), ("accepting", "更换软管，试水无渗漏"), ("done", "已验收"))
    for status, note in stages:
        updated = c.post(f"/api/tickets/{ticket_id}/status", headers=staff, json={"status": status, "note": note})
        assert updated.status_code == 200
    result = c.get(f"{URL}/{no}", headers=owner).json()
    assert result["status"] == "done"
    assert result["events"][-2]["note"] == stages[-2][1]
    assert c.get(URL, headers=owner).json()["total"] == 0
    done = c.get(f"{URL}?group=done&size=1", headers=owner).json()
    assert done["total"] == 1 and done["items"][0]["no"] == no and "events" not in done["items"][0]


def test_concurrent_retries_create_one_repair(c, people):  # noqa: F811
    headers = auth(people["parent"])
    data = form()
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: c.post(URL, headers=headers, json=data), range(2)))
    assert [res.status_code for res in responses] == [201, 201]
    assert responses[0].json()["no"] == responses[1].json()["no"]
    assert c.get(URL, headers=headers).json()["total"] == 1
