from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from g6_kit import auth, new_resident

from app.db import SessionLocal
from app.main import app
from app.routers import ai_conversation, community_draft
from app.services import resident_points as svc

BASE = "/api/resident/points"


@pytest.fixture
def person():
    with TestClient(app) as c:
        yield c, new_resident("点")


def test_quote_deduction_replay_and_privacy(person, monkeypatch):
    c, r = person
    h = auth(r)
    path = "/api/ai/conversations"
    cid = c.post(path, headers=h, json={}).json()["id"]
    url = f"{path}/{cid}/messages"
    calls = []

    async def fake(messages):
        calls.append(1)
        return {"content": "回答", "usage": {"input_tokens": 1000, "output_tokens": 500}}

    monkeypatch.setattr(ai_conversation, "_complete", fake)
    body = {"text": "独立隐私文本"}
    quote = c.post(url, headers=h, json=body)
    assert quote.status_code == 428 and not calls
    confirm = {**h, "X-Points-Quote": quote.json()["detail"]["quote"], "X-Points-Key": uuid4().hex}
    res = c.post(url, headers=confirm, json=body)
    assert res.status_code == 200 and float(res.headers["X-Points-Spent"]) == 3
    assert c.post(url, headers=confirm, json=body).status_code == 409 and len(calls) == 1
    a = c.get(BASE, headers=h).json()
    assert a["balance"] == 97 and a["entries"][0]["tokens"] == [1000, 500]
    assert body["text"] not in str(a)
    assert c.get(BASE, headers=auth(new_resident("他"))).json()["balance"] == 100
    assert c.get(BASE).status_code == 401


def test_failure_release_and_insufficient(person, monkeypatch):
    c, r = person
    h = auth(r)
    path = "/api/community/draft/polish"
    monkeypatch.setattr(community_draft.svc, "DEEPSEEK_API_KEY", "test")

    async def fake(*args):
        return {"source": "rule"}

    monkeypatch.setattr(community_draft.svc, "polish", fake)

    def send():
        return c.post(
            path, headers={**h, "X-Points-Quote": "item_polish:3", "X-Points-Key": uuid4().hex}, json={"title": "测试"}
        )

    assert send().status_code == 200
    a = c.get(BASE, headers=h).json()
    assert a["balance"] == 100 and a["entries"][0]["kind"] == "released"
    with SessionLocal.begin() as db:
        svc.lots(db, r.id)[0].remaining = 2000
    assert send().status_code == 402


def test_payment_and_membership(person):
    c, r = person
    h = auth(r)

    def buy(sku):
        payload = {"sku": sku, "key": uuid4().hex, "fen": 1}
        order = c.post(BASE + "/orders", headers=h, json=payload).json()
        assert c.post(BASE + "/orders", headers=h, json=payload).json()["no"] == order["no"]
        url = order["prepay"]["mock_pay"]
        assert c.post(url, headers=h).json()["status"] == "paid"
        c.post(url, headers=h)
        return order

    assert buy("top-1200")["amount_fen"] == 1200
    assert c.get(BASE, headers=h).json()["balance"] == 1360
    assert buy("family-12")["amount_fen"] == 19900
    data = c.get(BASE, headers=h).json()
    assert len({b["expires"] for b in data["batches"] if b["kind"] in {"free", "member"}}) == 1
    assert data["balance"] == 4260 and data["plan"]["seats"] == 4
    assert (
        c.post(
            BASE + "/share", headers=h, json={"member": new_resident("外").id, "key": uuid4().hex, "points": 5}
        ).status_code
        == 403
    )


def test_family_split_is_scoped_and_idempotent(person):
    from g2_kit import new_house

    c, _ = person
    r, family, tenant = new_house("额度家庭", "业主", "家属", "租户")
    h = auth(r)
    result = c.post(BASE + "/orders", headers=h, json={"sku": "family-1", "key": uuid4().hex}).json()
    c.post(result["prepay"]["mock_pay"], headers=h)
    share = {"key": uuid4().hex, "points": 700, "member": family.id}
    assert c.post(BASE + "/share", headers=h, json=share).status_code == 200
    assert c.post(BASE + "/share", headers=h, json=share).status_code == 409
    assert c.post(BASE + "/share", headers=h, json={**share, "member": tenant.id}).status_code == 403
    assert c.get(BASE, headers=h).json()["balance"] == 2300
    assert c.get(BASE, headers=auth(family)).json()["balance"] == 800


def test_concurrent_last_balance_and_stale_release(person):
    from concurrent.futures import ThreadPoolExecutor
    from datetime import timedelta
    from types import SimpleNamespace

    from fastapi import HTTPException

    from app.timeutil import utcnow

    c, r = person

    def reserve():
        req = SimpleNamespace(headers={"X-Points-Key": uuid4().hex, "X-Points-Quote": "restore:100"})
        try:
            return svc.reserve(req, r.id, "restore")
        except HTTPException as e:
            assert e.status_code == 402
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        ids = list(pool.map(lambda _: reserve(), range(2)))
    assert ids.count(None) == 1
    with SessionLocal.begin() as db:
        row = db.get(svc.Entry, next(x for x in ids if x))
        row.created = utcnow() - timedelta(minutes=11)
    data = c.get(BASE, headers=auth(r)).json()
    assert data["balance"] == 100 and data["entries"][0]["kind"] == "released"


def test_real_payment_disabled(person, monkeypatch):
    from app import config

    c, r = person
    monkeypatch.setattr(config, "DEV_MODE", False)
    result = c.post(BASE + "/orders", headers=auth(r), json={"sku": "top-1200", "key": uuid4().hex})
    assert result.status_code == 503


def test_wallet_exposes_real_wechat_payment(person, monkeypatch):
    from app import config

    c, r = person
    monkeypatch.setattr(config, "PAYMENT_CHANNEL", "wechat")
    data = c.get(BASE, headers=auth(r)).json()
    assert data["payable"] is True
    assert data["mock"] is False
