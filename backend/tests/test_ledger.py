"""家庭账本（D-131）：记一笔、按户共享与权限、拍小票识别后核对入账、月度分析、节省建议。

看图换成假的 vision.describe，节省建议换成假的模型（routers.ledger._complete），对象存储换成内存里的字典，不连外网。
"""

import json
from datetime import timedelta

import pytest
from points_kit import ConfirmingClient as TestClient

from app import config
from app.ai import vision
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.ledger import LedgerEntry
from app.routers import ledger as router
from app.security import create_resident_token
from app.storage import client as storage
from app.timeutil import cn_today

JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + b"x" * 200
FILES: dict[str, bytes] = {}


@pytest.fixture
def store(monkeypatch):
    FILES.clear()
    monkeypatch.setattr(storage, "presign_upload", lambda b, key, ct, size: {"url": "mem://", "fields": {"key": key}})
    monkeypatch.setattr(
        storage,
        "inspect",
        lambda b, key: storage.Stored(len(FILES[key]), "image/jpeg", FILES[key][:16]) if key in FILES else None,
    )
    monkeypatch.setattr(storage, "delete", lambda b, key: FILES.pop(key, None))
    monkeypatch.setattr(storage, "read", lambda b, key: FILES[key])
    return FILES


@pytest.fixture
def c(store, monkeypatch):
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "test-key")
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    with TestClient(app) as client_:
        yield client_


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    """A 房业主和家属（同户）、A 房租户（另一住户组）、B 房业主。"""
    with TestClient(app), SessionLocal() as db:
        building = Building(name="账本测试楼")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0101"), House(building=building, unit="1", room="0102")
        rows = {
            "owner": Resident(house=a, name="账本业主", phone="1981040001", relation="业主", activated=True),
            "family": Resident(house=a, name="账本家属", phone="1981040002", relation="家属", activated=True),
            "tenant": Resident(house=a, name="账本租户", phone="1981040003", relation="租户", activated=True),
            "other": Resident(house=b, name="别户业主", phone="1981040004", relation="业主", activated=True),
        }
        db.add_all([a, b, *rows.values()])
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def entry(**changes) -> dict:
    return {"kind": "expense", "amount_fen": 2350, "category": "grocery", "spent_on": cn_today().isoformat()} | changes


def test_add_shared_with_household_only(c, people):
    r = c.post("/api/ledger/entries", json=entry(merchant="鲜丰生鲜", note="买菜"), headers=auth(people["owner"]))
    assert r.status_code == 200, r.text
    got = r.json()
    assert got["category_name"] == "买菜" and got["source"] == "manual" and got["by"] == "账本业主"
    # 同户家属看得到、能改；租户（另一住户组）和别户看不到
    mine = c.get("/api/ledger/entries", headers=auth(people["family"])).json()
    assert got["id"] in [e["id"] for e in mine]
    for who in ("tenant", "other"):
        assert got["id"] not in [e["id"] for e in c.get("/api/ledger/entries", headers=auth(people[who])).json()]
        assert c.get(f"/api/ledger/entries/{got['id']}", headers=auth(people[who])).status_code == 404
        assert c.delete(f"/api/ledger/entries/{got['id']}", headers=auth(people[who])).status_code == 404
    r = c.put(f"/api/ledger/entries/{got['id']}", json=entry(amount_fen=3000), headers=auth(people["family"]))
    assert r.status_code == 200 and r.json()["amount_fen"] == 3000
    assert c.delete(f"/api/ledger/entries/{got['id']}", headers=auth(people["family"])).status_code == 204
    assert c.get(f"/api/ledger/entries/{got['id']}", headers=auth(people["owner"])).status_code == 404


def test_entry_checks(c, people):
    h = auth(people["owner"])
    tomorrow = (cn_today() + timedelta(days=1)).isoformat()
    for bad, word in [
        (entry(amount_fen=0), "金额"),
        (entry(amount_fen=10_000_001), "金额"),
        (entry(category="salary"), "分类"),
        (entry(kind="loan"), "支出还是收入"),
        (entry(spent_on=tomorrow), "明天"),
        (entry(spent_on="2020-01-01"), "最早"),
        (entry(spent_on="昨天"), "日期"),
        (entry(merchant="店" * 41), "商家"),
    ]:
        r = c.post("/api/ledger/entries", json=bad, headers=h)
        assert r.status_code == 400 and word in r.json()["message"], (bad, r.text)
    r = c.post("/api/ledger/entries", json=entry(kind="income", category="salary"), headers=h)
    assert r.status_code == 200 and r.json()["category_name"] == "工资"


def upload(c, who: Resident) -> int:
    r = c.post(
        "/api/ledger/uploads",
        json={"filename": "r.jpg", "content_type": "image/jpeg", "size": len(JPEG)},
        headers=auth(who),
    )
    assert r.status_code == 200, r.text
    FILES[r.json()["fields"]["key"]] = JPEG
    return r.json()["id"]


def test_receipt_scan_then_confirm(c, people, monkeypatch):
    seen = []

    def fake_describe(http, db, image, prompt, *, caller):
        seen.append((image.read_bytes(), caller))
        reply = {
            "readable": True,
            "merchant": "惠民超市",
            "amount": 56.8,
            "date": cn_today().isoformat(),
            "category": "日用",
            "items": ["洗衣液", "纸巾"],
        }
        return vision.VisionResult(f"```json\n{json.dumps(reply, ensure_ascii=False)}\n```", 900, 60, 0.002)

    monkeypatch.setattr(vision, "describe", fake_describe)
    owner = people["owner"]
    file_id = upload(c, owner)
    r = c.post("/api/ledger/receipts", json={"file_id": file_id}, headers=auth(owner))
    assert r.status_code == 200, r.text
    got = r.json()
    assert got["label"] == "AI 识别" and got["entry_id"] is None
    assert got["result"] | {} == {
        "readable": True,
        "merchant": "惠民超市",
        "amount_fen": 5680,
        "spent_on": cn_today().isoformat(),
        "category": "daily",
        "items": ["洗衣液", "纸巾"],
    }
    assert seen == [(JPEG, "ledger-receipt")]
    assert FILES == {}  # 照片认完就删
    # 别户看不到这张小票，也不能拿它记账
    assert c.get(f"/api/ledger/receipts/{got['id']}", headers=auth(people["other"])).status_code == 404
    r = c.post("/api/ledger/entries", json=entry(receipt_id=got["id"]), headers=auth(people["other"]))
    assert r.status_code == 404
    # 居民核对后记一笔（改了金额）；同一张不能记两次
    body = entry(amount_fen=5600, category="daily", merchant="惠民超市", receipt_id=got["id"])
    r = c.post("/api/ledger/entries", json=body, headers=auth(people["family"]))
    assert r.status_code == 200 and r.json()["source"] == "receipt" and r.json()["amount_fen"] == 5600
    assert c.post("/api/ledger/entries", json=body, headers=auth(owner)).status_code == 400


def test_receipt_unreadable_amount(c, people, monkeypatch):
    def fake_describe(http, db, image, prompt, *, caller):
        return vision.VisionResult(
            '{"readable": true, "merchant": "小卖部", "amount": null, "date": "看不清"}', 1, 1, 0
        )

    monkeypatch.setattr(vision, "describe", fake_describe)
    file_id = upload(c, people["owner"])
    got = c.post("/api/ledger/receipts", json={"file_id": file_id}, headers=auth(people["owner"])).json()
    assert got["result"]["amount_fen"] is None and got["result"]["spent_on"] is None
    assert got["result"]["category"] == "other"
    # 不是 JSON 的回复：502，照片照样删
    monkeypatch.setattr(vision, "describe", lambda *a, **k: vision.VisionResult("这是一张小票", 1, 1, 0))
    file_id = upload(c, people["owner"])
    r = c.post("/api/ledger/receipts", json={"file_id": file_id}, headers=auth(people["owner"]))
    assert r.status_code == 502 and FILES == {}
    # 别人传的照片拿不来识别
    file_id = upload(c, people["owner"])
    assert c.post("/api/ledger/receipts", json={"file_id": file_id}, headers=auth(people["other"])).status_code == 404


def test_free_text_and_historical_import(c, people):
    owner = people["owner"]
    h = auth(owner)
    data = entry(merchant="  周末买水果  ", note="招待朋友")
    del data["category"]
    response = c.post("/api/ledger/entries", json=data, headers=h)
    assert response.status_code == 200, response.text
    new = response.json()
    assert new["merchant"] == "周末买水果" and new["amount_fen"] == 2350
    assert c.post("/api/ledger/entries", json=data | {"merchant": " "}, headers=h).status_code == 400
    with SessionLocal() as db:
        old = LedgerEntry(
            house_id=owner.house_id,
            house_group="owner",
            kind="expense",
            amount_fen=3250,
            category="food",
            merchant="美团外卖",
            note="午饭",
            spent_on=cn_today() - timedelta(days=390),
            source="import",
            trade_no="test-historical-001",
            created_by=owner.id,
        )
        db.add(old)
        db.commit()
        old_id, day = old.id, old.spent_on
    old_url = f"/api/ledger/entries/{old_id}"
    historical_month = c.get("/api/ledger/month", params={"month": day.strftime("%Y-%m")}, headers=h)
    assert historical_month.json()["expense_fen"] == 3250
    denied = c.post("/api/ledger/import", files={"file": ("wx.csv", b"test", "text/csv")}, headers=h)
    assert denied.status_code == 410 and "导入已下线" in denied.json()["message"]
    before = c.get(old_url, headers=h).json()
    response = c.put(old_url, json=data | {"merchant": "同事聚餐", "spent_on": before["spent_on"]}, headers=h)
    assert response.status_code == 200, response.text
    after = response.json()
    assert (after["merchant"], after["category"], after["source"]) == ("同事聚餐", "food", "import")
    assert c.get(old_url, headers=auth(people["tenant"])).status_code == 404


def test_month_summary_and_advice(c, people, monkeypatch):
    other = people["other"]
    h = auth(other)
    month = cn_today().strftime("%Y-%m")
    first = cn_today().replace(day=1)
    last_month_day = (first - timedelta(days=1)).isoformat()
    for cat, fen in [("food", 10000), ("food", 5000), ("grocery", 5000)]:
        c.post("/api/ledger/entries", json=entry(category=cat, amount_fen=fen, merchant="店"), headers=h)
    c.post("/api/ledger/entries", json=entry(kind="income", category="salary", amount_fen=800000), headers=h)
    c.post("/api/ledger/entries", json=entry(category="food", amount_fen=10000, spent_on=last_month_day), headers=h)
    got = c.get(f"/api/ledger/month?month={month}", headers=h).json()
    assert (got["income_fen"], got["expense_fen"], got["balance_fen"]) == (800000, 20000, 780000)
    assert got["last_expense_fen"] == 10000 and got["change_percent"] == 100.0
    assert [(x["name"], x["fen"], x["percent"], x["last_fen"]) for x in got["categories"]] == [
        ("餐饮", 15000, 75.0, 10000),
        ("买菜", 5000, 25.0, 0),
    ]
    assert c.get("/api/ledger/month?month=2026-13", headers=h).status_code == 400

    asked = []

    async def fake(messages, tools):
        asked.append(messages[-1]["content"])
        tips = [{"title": f"建议{i}", "detail": "外卖改成自己做"} for i in range(4)]
        return {"content": json.dumps({"tips": tips}, ensure_ascii=False)}

    monkeypatch.setattr(router, "_complete", fake)
    assert c.get(f"/api/ledger/advice?month={month}", headers=h).json() == {"advice": None}
    r = c.post(f"/api/ledger/advice?month={month}", headers=h)
    assert r.status_code == 200, r.text
    advice = r.json()["advice"]
    assert len(advice["tips"]) == 3 and advice["label"] == "AI 生成" and advice["entries"] == 3
    assert "餐饮：150 元（占 75.0%，上月 100 元）" in asked[0]
    assert c.get(f"/api/ledger/advice?month={month}", headers=h).json()["advice"]["tips"] == advice["tips"]
    # 别的户看不到这条建议；记账太少不给建议
    assert c.get(f"/api/ledger/advice?month={month}", headers=auth(people["tenant"])).json() == {"advice": None}
    r = c.post(f"/api/ledger/advice?month={month}", headers=auth(people["tenant"]))
    assert r.status_code == 400 and "至少" in r.json()["message"]
    # 模型条数不够：重试一次还不够就 502
    monkeypatch.setattr(router, "_complete", lambda m, t: _async({"content": '{"tips": []}'}))
    assert c.post(f"/api/ledger/advice?month={month}", headers=h).status_code == 502


async def _async(value):
    return value


def test_receipt_vision_gate_does_not_issue_upload_or_disable_manual(c, people, monkeypatch):
    owner = people["owner"]
    monkeypatch.setattr(vision, "available", lambda: False)
    monkeypatch.setattr(router, "start_upload", lambda *a, **kw: pytest.fail("签发了不可识别小票的上传表单"))
    denied = c.post(
        "/api/ledger/uploads",
        json={"filename": "r.jpg", "content_type": "image/jpeg", "size": len(JPEG)},
        headers=auth(owner),
    )
    assert denied.status_code == 503 and "手动记" in denied.text
    assert c.post("/api/ledger/receipts", json={"file_id": 1}, headers=auth(owner)).status_code == 503
    assert not FILES
    manual = c.post("/api/ledger/entries", json=entry(merchant="合成记录"), headers=auth(owner))
    assert manual.status_code == 200 and manual.json()["source"] == "manual"
    assert c.delete(f"/api/ledger/entries/{manual.json()['id']}", headers=auth(owner)).status_code == 204


def test_confirm_aborts_when_existing_receipt_is_already_claimed(c, people, monkeypatch):
    from types import SimpleNamespace

    from app.models.ledger import LedgerReceipt
    from app.services import ledger as svc

    owner = people["owner"]
    house, group = svc.home_of(owner)
    with SessionLocal() as db:
        row = LedgerReceipt(house_id=house, house_group=group, scanned_by=owner.id, result={}, cost_yuan=0)
        db.add(row)
        db.commit()
        rid = row.id
    body = entry(receipt_id=rid, merchant="竞态合成小票")
    confirmed = c.post("/api/ledger/entries", json=body, headers=auth(owner))
    assert confirmed.status_code == 200, confirmed.text
    original_id = confirmed.json()["id"]
    # Simulate the second authorized caller having seen an earlier unclaimed snapshot.
    monkeypatch.setattr(svc, "receipt_of", lambda *_: SimpleNamespace(id=rid, entry_id=None))
    duplicate = c.post("/api/ledger/entries", json=body, headers=auth(people["family"]))
    assert duplicate.status_code == 400 and "已经记过" in duplicate.text
    items = c.get("/api/ledger/entries", headers=auth(owner)).json()
    assert [one["id"] for one in items if one["merchant"] == "竞态合成小票"] == [original_id]
    with SessionLocal() as db:
        assert db.get(LedgerReceipt, rid).entry_id == original_id
    assert c.delete(f"/api/ledger/entries/{original_id}", headers=auth(owner)).status_code == 204
