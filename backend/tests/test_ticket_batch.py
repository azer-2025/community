"""工单看板批量关闭、批量改派（B1-17），处理记录的照片与改派原因（B1-18）。"""

import pytest
from fastapi.testclient import TestClient

from app.main import app

PASSWORD = "Hys@2026"


def login(c: TestClient, username: str) -> dict[str, str]:
    token = c.post("/api/auth/login", json={"username": username, "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        client.headers.update(login(client, "zhuguan"))
        yield client


def new_tickets(c: TestClient, n: int) -> list[dict]:
    house = c.get("/api/houses/options").json()[0]
    return [
        c.post(
            "/api/tickets",
            json={"house_id": house["id"], "category": "水电", "urgency": "normal", "title": f"批量测试 {i}"},
        ).json()
        for i in range(n)
    ]


def workers(c: TestClient) -> list[dict]:
    return c.get("/api/workers").json()


def detail(c: TestClient, ticket_id: int) -> dict:
    return c.get(f"/api/tickets/{ticket_id}").json()


def test_batch_close(c):
    a, b = new_tickets(c, 2)
    r = c.post("/api/tickets/batch/close", json={"ids": [a["id"], b["id"]], "note": "重复报修"})
    assert r.status_code == 200
    assert [t["status"] for t in r.json()] == ["closed", "closed"]
    last = detail(c, a["id"])["events"][-1]
    assert (last["action"], last["note"], last["actor"]) == ("已关闭", "重复报修", "陈主管")


def test_batch_close_needs_reason(c):
    (a,) = new_tickets(c, 1)
    r = c.post("/api/tickets/batch/close", json={"ids": [a["id"]], "note": " "})
    assert r.status_code == 400 and "原因" in r.json()["detail"]
    assert detail(c, a["id"])["status"] == "pending"


def test_batch_is_all_or_nothing(c):
    a, b = new_tickets(c, 2)
    c.post("/api/tickets/batch/close", json={"ids": [b["id"]], "note": "居民自行解决"})
    r = c.post("/api/tickets/batch/close", json={"ids": [a["id"], b["id"]], "note": "重复报修"})
    assert r.status_code == 400 and b["no"] in r.json()["detail"]
    assert detail(c, a["id"])["status"] == "pending"  # 同批里能关的那张也没关
    assert c.post("/api/tickets/batch/close", json={"ids": [], "note": "x"}).status_code == 422
    assert c.post("/api/tickets/batch/close", json={"ids": [a["id"], 999999], "note": "x"}).status_code == 404


def test_batch_assign_and_reassign_reason(c):
    a, b = new_tickets(c, 2)
    first, second = workers(c)[:2]
    r = c.post("/api/tickets/batch/assign", json={"ids": [a["id"], b["id"]], "worker_id": first["id"]})
    assert r.status_code == 200
    assert {(t["status"], t["worker"]) for t in r.json()} == {("assigned", first["name"])}

    # 已派过的单改派必须写原因，整批不做
    r = c.post("/api/tickets/batch/assign", json={"ids": [a["id"], b["id"]], "worker_id": second["id"]})
    assert r.status_code == 400 and "改派需要填写原因" in r.json()["detail"]
    assert detail(c, a["id"])["worker"] == first["name"]

    body = {"ids": [a["id"], b["id"]], "worker_id": second["id"], "note": "原师傅请假"}
    r = c.post("/api/tickets/batch/assign", json=body)
    assert r.status_code == 200 and {t["worker"] for t in r.json()} == {second["name"]}
    last = detail(c, b["id"])["events"][-1]
    assert last["action"] == "改派" and "原师傅请假" in last["note"] and second["name"] in last["note"]


def test_single_reassign_needs_reason(c):
    (a,) = new_tickets(c, 1)
    first, second = workers(c)[:2]
    assert c.post(f"/api/tickets/{a['id']}/assign", json={"worker_id": first["id"]}).status_code == 200
    r = c.post(f"/api/tickets/{a['id']}/assign", json={"worker_id": second["id"]})
    assert r.status_code == 400 and "原因" in r.json()["detail"]
    r = c.post(f"/api/tickets/{a['id']}/assign", json={"worker_id": first["id"], "note": "再派一次"})
    assert r.status_code == 400  # 改派给同一位师傅没有意义


def test_batch_needs_editor_role(c):
    (a,) = new_tickets(c, 1)
    duty = login(c, "zhiban")
    r = c.post("/api/tickets/batch/close", json={"ids": [a["id"]], "note": "x"}, headers=duty)
    assert r.status_code == 403


def test_events_carry_photos_and_reason(c):
    done = c.get("/api/tickets?status=done").json()
    events = [e for t in done[:10] for e in detail(c, t["id"])["events"]]
    assert all(isinstance(e["photos"], list) for e in events)
    assert any(e["action"] == "待验收" and e["photos"] for e in events)  # 演示数据里完工带照片
    reassigned = [e for t in c.get("/api/tickets?status=open").json() for e in detail(c, t["id"])["events"]]
    assert any(
        e["action"] == "改派" and e["note"].endswith("；居民要求换师傅") for e in reassigned
    )  # 演示数据的改派原因
