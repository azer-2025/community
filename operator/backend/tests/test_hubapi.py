"""开放接口（D-115）：中台带着居民编号来查服务、下单、操作自己的订单。"""

from datetime import UTC, datetime, timedelta

from app.config import OPEN_TOKEN

HUB = {"Authorization": f"Bearer {OPEN_TOKEN}"}
COMMUNITY = "澍园小区"


def _available(client) -> dict:
    items = client.get("/api/open/catalog", params={"community": COMMUNITY}, headers=HUB).json()["items"]
    return next(i for i in items if i["available"])


APPOINT = (
    (datetime.now(UTC) + timedelta(days=1))
    .replace(hour=2, minute=0, second=0, microsecond=0)
    .strftime("%Y-%m-%dT%H:%M:%S")
)  # 明天北京时间 10:00


def _order(client, resident_id: int, service: str) -> dict:
    at = APPOINT + "Z"
    r = client.post(
        "/api/open/orders",
        headers=HUB,
        json={
            "community": COMMUNITY,
            "service": service,
            "resident_id": resident_id,
            "resident": "曾桂英",
            "address": "1栋1单元0101",
            "appointment_at": at,
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def test_needs_service_token(client, admin):
    assert client.get("/api/open/catalog", params={"community": COMMUNITY}).status_code == 401
    # 运营账号的登录令牌也不行
    assert client.get("/api/open/catalog", params={"community": COMMUNITY}, headers=admin).status_code == 401


def test_catalog_same_rule_as_create_order(client):
    """目录里标「未开通」的服务，下单同样被拦"""
    items = client.get("/api/open/catalog", params={"community": COMMUNITY}, headers=HUB).json()["items"]
    assert any(i["available"] for i in items) and any(not i["available"] for i in items)
    off = next(i for i in items if not i["available"])
    at = (datetime.now(UTC) + timedelta(hours=3)).isoformat()
    body = {"community": COMMUNITY, "service": off["service"], "resident_id": 1, "resident": "x", "appointment_at": at}
    r = client.post("/api/open/orders", headers=HUB, json=body)
    assert r.status_code == 400 and "下不了这个单" in r.json()["detail"]
    assert client.get("/api/open/catalog", params={"community": "没有的小区"}, headers=HUB).status_code == 404


def test_appointment_window(client):
    svc = _available(client)["service"]
    soon = (datetime.now(UTC) + timedelta(minutes=5)).isoformat()
    body = {"community": COMMUNITY, "service": svc, "resident_id": 1, "resident": "x", "appointment_at": soon}
    r = client.post("/api/open/orders", headers=HUB, json=body)
    assert r.status_code == 400 and "30 分钟以后" in r.json()["detail"]


def test_resident_order_flow_shows_in_operator(client, operator):
    """居民端下单 → 运营端派单页能看到 → 运营模拟接单上门完工 → 居民验收、差评 → 运营端出投诉和 App 渠道工单"""
    rid = 90001
    svc = _available(client)
    o = _order(client, rid, svc["service"])
    assert o["amount"] == svc["price"] and o["status"] in ("dispatched", "created")
    # 上门时间按居民选的时间点记，不因为换算丢秒
    assert o["appointment_at"].startswith(APPOINT)
    assert o["actions"] == (["cancel", "urge"] if o["status"] == "dispatched" else ["cancel"])
    assert "grade" not in o and "events" not in o  # 不给居民看运营口径的东西

    # 别的居民看不到、动不了
    assert client.get(f"/api/open/orders/{o['no']}", params={"resident_id": rid + 1}, headers=HUB).status_code == 404
    mine = client.get("/api/open/orders", params={"resident_id": rid}, headers=HUB).json()["items"]
    assert [x["no"] for x in mine] == [o["no"]]

    # 运营端派单页里有这一单，记着是居民端下的
    rows = client.get("/api/service/orders", headers=operator).json()
    row = next(x for x in rows if x["no"] == o["no"])
    detail = client.get(f"/api/service/orders/{row['id']}", headers=operator).json()
    assert any("居民端" in e["actor"] for e in detail["events"])

    oid = row["id"]
    if o["status"] == "created":  # 自动派单没派出去（服务商都满了），运营人工指派
        cand = next(c for c in detail["candidates"] if not c["block"])
        client.post(f"/api/service/orders/{oid}/assign", json={"provider_id": cand["id"]}, headers=operator)
    for act in ("accept", "arrive", "finish"):
        assert client.post(f"/api/service/orders/{oid}/{act}", json={}, headers=operator).status_code == 200

    base = f"/api/open/orders/{o['no']}"
    o = client.get(base, params={"resident_id": rid}, headers=HUB).json()
    assert o["status"] == "finished" and set(o["actions"]) == {"check", "complain"}
    assert all(s["at"] for s in o["steps"][:5]) and o["steps"][5]["at"] is None

    o = client.post(f"{base}/check", json={"resident_id": rid, "passed": True}, headers=HUB).json()
    o = client.post(f"{base}/rate", json={"resident_id": rid, "stars": 1, "reason": "没擦干净"}, headers=HUB).json()
    assert o["status"] == "closed" and o["complaint"]["status"] == "open"
    assert "complain" not in o["actions"]  # 已有未结案的投诉

    rows = client.get("/api/care/tickets", headers=operator).json()["rows"]
    ticket = next(t for t in rows if t["order_no"] == o["no"])
    assert ticket["channel"] == "auto"  # 差评自动转


def test_resident_complaint_is_app_channel(client, operator):
    rid = 90002
    o = _order(client, rid, _available(client)["service"])
    base = f"/api/open/orders/{o['no']}"
    r = client.post(f"{base}/complain", json={"resident_id": rid, "reason": "还没来"}, headers=HUB)
    assert r.status_code == 400  # 没上门不能投诉，只能催单 / 取消
    row = next(x for x in client.get("/api/service/orders", headers=operator).json() if x["no"] == o["no"])
    if row["status"] == "created":
        detail = client.get(f"/api/service/orders/{row['id']}", headers=operator).json()
        cand = next(c for c in detail["candidates"] if not c["block"])
        client.post(f"/api/service/orders/{row['id']}/assign", json={"provider_id": cand["id"]}, headers=operator)
    for act in ("accept", "arrive"):
        assert client.post(f"/api/service/orders/{row['id']}/{act}", json={}, headers=operator).status_code == 200
    r = client.post(f"{base}/complain", json={"resident_id": rid, "reason": "师傅态度差"}, headers=HUB)
    assert r.json()["complaint"]["status"] == "open"
    rows = client.get("/api/care/tickets", headers=operator).json()["rows"]
    assert next(t for t in rows if t["order_no"] == o["no"])["channel"] == "app"


def test_resident_cancel(client):
    rid = 90003
    o = _order(client, rid, _available(client)["service"])
    r = client.post(f"/api/open/orders/{o['no']}/cancel", json={"resident_id": rid, "reason": "临时有事"}, headers=HUB)
    assert r.json()["status"] == "cancelled" and r.json()["actions"] == []
