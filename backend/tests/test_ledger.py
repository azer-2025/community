"""家庭账本（D-131）：记一笔、按户共享与权限、拍小票识别后核对入账、导入微信 / 支付宝 CSV、月度分析、节省建议。

看图换成假的 vision.describe，节省建议换成假的模型（routers.ledger._complete），对象存储换成内存里的字典，不连外网。
"""

import json
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from app import config
from app.ai import vision
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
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
            "owner": Resident(house=a, name="账本业主", phone="19944440001", relation="业主", activated=True),
            "family": Resident(house=a, name="账本家属", phone="19944440002", relation="家属", activated=True),
            "tenant": Resident(house=a, name="账本租户", phone="19944440003", relation="租户", activated=True),
            "other": Resident(house=b, name="别户业主", phone="19944440004", relation="业主", activated=True),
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


def day(n: int) -> str:
    return (cn_today() - timedelta(days=n)).strftime("%Y-%m-%d %H:%M:%S")


def wechat_csv() -> bytes:
    lines = [
        "微信支付账单明细,,,,,,,,,,",
        "微信昵称：[某某],,,,,,,,,,",
        "----------------------微信支付账单明细列表--------------------,,,,,,,,,,",
        "交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注",
        f"{day(0)},商户消费,美团外卖,午饭,支出,¥32.50,零钱,支付成功,4200001\t,1,/",
        f"{day(0)},商户消费,国家电网,电费,支出,¥188.00,零钱,支付成功,4200002\t,2,/",
        f"{day(0)},转账,张三,/,收入,¥100.00,/,已存入零钱,4200003\t,3,/",
        f"{day(0)},商户消费,某商家,退货,支出,¥20.00,零钱,已全额退款,4200004\t,4,/",
        f"{day(0)},零钱提现,招商银行,/,/,¥50.00,/,提现已到账,4200005\t,5,/",
        f"{day(0)},商户消费,某商家,东西,支出,很多钱,零钱,支付成功,4200006\t,6,/",
    ]
    return ("\n".join(lines) + "\n").encode("utf-8")


def alipay_csv() -> bytes:
    lines = [
        "------------------------------------------------------------------------------------",
        "导出信息：支付宝交易明细",
        "交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,",
        f"{day(1)},餐饮美食,老汉口热干面,***,热干面,支出,8.00,花呗,交易成功,2026A1,,,",
        f"{day(1)},交通出行,滴滴出行,***,快车,支出,23.40,余额宝,交易成功,2026A2,,,",
        f"{day(1)},投资理财,余额宝,***,收益,不计收支,0.35,余额宝,交易成功,2026A3,,,",
    ]
    return ("\n".join(lines) + "\n").encode("gb18030")


def test_import_wechat_and_alipay(c, people):
    h = auth(people["family"])
    r = c.post("/api/ledger/import", files={"file": ("wx.csv", wechat_csv(), "text/csv")}, headers=h)
    assert r.status_code == 200, r.text
    got = r.json()
    assert (got["source"], got["total"], got["added"], got["skipped"], got["failed"]) == ("wechat", 6, 3, 2, 1)
    rows = {e["merchant"]: e for e in c.get("/api/ledger/entries", headers=h).json() if e["source"] == "import"}
    assert rows["美团外卖"]["category"] == "food" and rows["美团外卖"]["amount_fen"] == 3250
    assert rows["国家电网"]["category"] == "utility"
    assert rows["张三"]["kind"] == "income" and rows["张三"]["category"] == "other_income"
    # 同一个文件再导一次不记重
    again = c.post("/api/ledger/import", files={"file": ("wx.csv", wechat_csv(), "text/csv")}, headers=h).json()
    assert again["added"] == 0 and again["skipped"] == 5
    # 支付宝 GBK，交易分类直接对上，不计收支跳过
    got = c.post("/api/ledger/import", files={"file": ("ali.csv", alipay_csv(), "text/csv")}, headers=h).json()
    assert (got["source"], got["added"], got["skipped"]) == ("alipay", 2, 1)
    rows = {e["merchant"]: e for e in c.get("/api/ledger/entries", headers=h).json()}
    if cn_today().day > 1:  # 昨天和今天同一个月才在本月流水里
        assert rows["老汉口热干面"]["category"] == "food" and rows["滴滴出行"]["category"] == "transport"
    # 认不出表头的文件
    r = c.post("/api/ledger/import", files={"file": ("x.csv", b"a,b,c\n1,2,3\n", "text/csv")}, headers=h)
    assert r.status_code == 400 and "交易时间" in r.json()["message"]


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
