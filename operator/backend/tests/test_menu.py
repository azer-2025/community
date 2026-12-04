"""服务分发：按端 + 小区开关服务，家庭类不能下发到商户端，改动记审计，中台从 /api/open/menu 取。"""

from sqlalchemy import select

from app import rules
from app.config import OPEN_TOKEN
from app.db import SessionLocal
from app.models import AuditLog, Community, MenuSwitch

HUB = {"Authorization": f"Bearer {OPEN_TOKEN}"}
COMMUNITY = "澍园小区"
RESIDENT_KEYS = [
    "family-plan", "repair", "bills", "parcels", "security", "life", "shops", "ledger", "recipes", "pets",
    "swap", "policy", "legal", "elder", "health", "medication", "chronic", "report", "companion", "rehab",
    "mind", "fitness", "study", "speaking", "essay", "picturebook", "weekly", "assistant", "jobs", "writing",
    "album", "ai-conversation", "drawing", "memoir", "idphoto", "complaints", "health-records",
    "learning-plan",
]  # fmt: skip


def _cid(name: str) -> int:
    with SessionLocal() as db:
        return db.scalar(select(Community.id).where(Community.name == name))


def _open(client, app: str, community: str = COMMUNITY):
    return client.get("/api/open/menu", params={"app": app, "community": community}, headers=HUB)


def test_catalog_rules():
    """居民端的 key 与居民端统一；家庭类服务只能下发到居民端"""
    assert [k for k, (_, _, apps) in rules.MENU_SERVICES.items() if "resident" in apps] == RESIDENT_KEYS
    for key, (_, cat, apps) in rules.MENU_SERVICES.items():
        assert cat in rules.MENU_CATEGORIES, key
        assert set(apps) <= set(rules.MENU_APPS) and apps, key
        if rules.MENU_CATEGORIES[cat]:
            assert apps == ("resident",), f"{key} 是家庭类，只能下发居民端"


def test_seed_and_default_on(client):
    with SessionLocal() as db:
        n = db.scalar(select(Community.id).where(Community.name == COMMUNITY))
        rows = db.scalars(select(MenuSwitch).where(MenuSwitch.community_id == n)).all()
    assert len(rows) == len(rules.MENU_SERVICES) and all(r.on for r in rows)  # 演示数据：澍园两个端全开
    r = _open(client, "resident")
    assert r.status_code == 200
    body = r.json()
    assert body["app"] == "resident" and body["community"] == COMMUNITY
    assert [i["key"] for i in body["items"]] == RESIDENT_KEYS and all(i["on"] for i in body["items"])
    m = _open(client, "merchant").json()["items"]
    assert {i["key"] for i in m} == {k for k, v in rules.MENU_SERVICES.items() if "merchant" in v[2]}
    assert not {i["key"] for i in m} & set(RESIDENT_KEYS)
    # 没配置过的小区同样全开
    assert all(i["on"] for i in _open(client, "resident", "江景苑").json()["items"])


def test_open_needs_token_and_valid_args(client, admin):
    assert client.get("/api/open/menu", params={"app": "resident", "community": COMMUNITY}).status_code == 401
    assert (
        client.get("/api/open/menu", params={"app": "resident", "community": COMMUNITY}, headers=admin).status_code
        == 401
    )
    assert _open(client, "enterprise").status_code == 400
    assert _open(client, "resident", "没有的小区").status_code == 404


def test_switch_off_and_on_with_audit(client, operator):
    cid = _cid(COMMUNITY)
    r = client.put(f"/api/menu/{cid}", headers=operator, json={"app": "resident", "keys": ["ledger"], "on": False})
    assert r.status_code == 200 and r.json()["changed"] == ["ledger"]
    items = {i["key"]: i["on"] for i in _open(client, "resident").json()["items"]}
    assert items["ledger"] is False and items["recipes"] is True
    # 运营页面上看得到谁改的
    page = client.get(f"/api/menu/{cid}", params={"app": "resident"}, headers=operator).json()["items"]
    ledger = next(i for i in page if i["key"] == "ledger")
    assert ledger["on"] is False and ledger["updated_by"] and ledger["updated_at"]
    # 只影响这个端、这个小区
    assert all(i["on"] for i in _open(client, "merchant").json()["items"])
    # 再关一次没有变化，不重复记审计
    again = client.put(f"/api/menu/{cid}", headers=operator, json={"app": "resident", "keys": ["ledger"], "on": False})
    assert again.json()["changed"] == []
    r = client.put(f"/api/menu/{cid}", headers=operator, json={"app": "resident", "keys": ["ledger"], "on": True})
    assert r.json()["changed"] == ["ledger"]
    assert all(i["on"] for i in _open(client, "resident").json()["items"])
    with SessionLocal() as db:
        logs = db.scalars(
            select(AuditLog).where(AuditLog.module == "products", AuditLog.target.like("%家庭账本"))
        ).all()
    assert [a.action for a in logs][-2:] == ["停发服务", "下发服务"]
    assert logs[-1].target == f"{COMMUNITY} · 居民端 · 家庭账本"


def test_batch_and_new_community(client, operator, admin):
    """整类开关一次传多个；没配置过的小区关一项就只多一行"""
    other = client.post("/api/tenants/communities", headers=admin, json={"name": "测试分发小区"}).json()["id"]
    keys = ["orders", "reviews", "booking"]
    r = client.put(f"/api/menu/{other}", headers=operator, json={"app": "merchant", "keys": keys, "on": False})
    assert r.json()["changed"] == keys
    items = {i["key"]: i["on"] for i in _open(client, "merchant", "测试分发小区").json()["items"]}
    assert [k for k, on in items.items() if not on] == keys
    ov = client.get("/api/menu", headers=operator).json()
    mine = next(c for c in ov["communities"] if c["id"] == other)
    assert mine["off"] == {"resident": 0, "merchant": 3}


def test_family_service_not_to_merchant(client, operator):
    cid = _cid(COMMUNITY)
    r = client.put(f"/api/menu/{cid}", headers=operator, json={"app": "merchant", "keys": ["ledger"], "on": True})
    assert r.status_code == 400 and "家庭类服务，只能下发到居民端" in r.json()["detail"]
    # 一批里有一项不行，整批不改
    r = client.put(
        f"/api/menu/{cid}", headers=operator, json={"app": "merchant", "keys": ["coupons", "health"], "on": False}
    )
    assert r.status_code == 400
    assert all(i["on"] for i in _open(client, "merchant").json()["items"])
    # 商户端服务也不能勾到居民端；不认识的服务、端都拦
    assert (
        client.put(f"/api/menu/{cid}", headers=operator, json={"app": "resident", "keys": ["coupons"], "on": False})
    ).status_code == 400
    assert (
        client.put(f"/api/menu/{cid}", headers=operator, json={"app": "resident", "keys": ["nope"], "on": False})
    ).status_code == 400


def test_permissions(client, tester):
    cid = _cid(COMMUNITY)
    # 测试账号没有产品运营模块
    assert client.get("/api/menu", headers=tester).status_code == 403
    r = client.put(f"/api/menu/{cid}", headers=tester, json={"app": "resident", "keys": ["ledger"], "on": False})
    assert r.status_code == 403
