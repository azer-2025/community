"""邻里闲置（D-132）：拍照识图估价 → 发布 → 我想要 → 卖家选人 → 标记已出；违禁拦截、只看得到本人能看的、字段校验。
识图模型换成假的，对象存储换成字典，不连外网。"""

import json

import pytest
from community_fixtures import fake_storage
from fastapi.testclient import TestClient
from g2_kit import auth, new_house, upload
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.notify import NotifyMessage
from app.rules import swap as rules
from app.services import swap as svc

ANSWER = {
    "name": "儿童自行车",
    "category": "sports",
    "condition": "good",
    "price": 120,
    "title": "16寸儿童自行车",
    "description": "带辅助轮，适合4到7岁",
    "banned": "",
}


@pytest.fixture(autouse=True)
def storage(monkeypatch):
    return fake_storage(monkeypatch)


@pytest.fixture
def model(monkeypatch):
    seen = {"answer": json.dumps(ANSWER, ensure_ascii=False), "calls": 0}

    def fake(http, db, images, prompt):
        seen["calls"] += 1
        seen["images"] = len(images)
        if isinstance(seen["answer"], Exception):
            raise seen["answer"]
        return seen["answer"]

    monkeypatch.setattr(svc, "ask_vision", fake)
    monkeypatch.setattr(svc, "DASHSCOPE_API_KEY", "test-key")
    return seen


@pytest.fixture
def c():
    with TestClient(app) as client:
        yield client


def recognize(c, who, n=2):
    ids = [upload(c, who) for _ in range(n)]
    r = c.post("/api/swap/recognize", json={"file_ids": ids}, headers=auth(who))
    assert r.status_code == 200, r.text
    return r.json()


def publish(c, who, data, **change):
    body = {
        "photo_ids": [p["id"] for p in data["photos"]],
        "title": "16寸儿童自行车",
        "description": "带辅助轮",
        "category": "sports",
        "condition": "good",
        "price": 120,
        "pickup": "3栋楼下",
        "ai": data["draft"],
        **change,
    }
    return c.post("/api/swap/items", json=body, headers=auth(who))


def test_publish_want_choose_sold(c, model):
    (seller,) = new_house("闲置甲")
    (buyer,) = new_house("闲置乙")
    (late,) = new_house("闲置丙")

    data = recognize(c, seller)
    assert model["images"] == 2
    assert data["draft"]["name"] == "儿童自行车" and data["draft"]["price"] == 120
    assert data["label"] == "AI 识别" and len(data["photos"]) == 2

    r = publish(c, seller, data)
    assert r.status_code == 200, r.text
    item = r.json()
    assert item["mine"] and item["ai_assisted"] and item["status"] == "on" and item["building"] == "闲置甲楼"
    assert item["seller"] == "闲邻居"  # 只露姓
    listed = c.get("/api/swap/items", headers=auth(buyer)).json()["items"]
    assert item["id"] in [i["id"] for i in listed]

    # 买家点我想要：卖家收到站内信，卖家看得到留言但还看不到手机号
    r = c.post(f"/api/swap/items/{item['id']}/wants", json={"note": "今晚七点方便吗"}, headers=auth(buyer))
    assert r.status_code == 200, r.text
    assert r.json()["my_want"]["status"] == "waiting" and r.json()["seller_phone"] is None and r.json()["wants"] is None
    with SessionLocal() as db:
        msg = db.scalars(
            select(NotifyMessage).where(NotifyMessage.biz == "swap", NotifyMessage.target_id == seller.id)
        ).all()
        assert msg and "想要" in msg[-1].title
    detail = c.get(f"/api/swap/items/{item['id']}", headers=auth(seller)).json()
    (want,) = detail["wants"]
    assert want["note"] == "今晚七点方便吗" and want["phone"] is None

    c.post(f"/api/swap/items/{item['id']}/wants", json={"note": "我也要"}, headers=auth(late))

    # 卖家选买家：已约好；买家看得到卖家电话，卖家看得到买家电话；再有人想要被拒
    r = c.post(f"/api/swap/items/{item['id']}/choose", json={"want_id": want["id"]}, headers=auth(seller))
    assert r.status_code == 200 and r.json()["status"] == "reserved"
    assert next(w for w in r.json()["wants"] if w["id"] == want["id"])["phone"] == buyer.phone
    mine = c.get(f"/api/swap/items/{item['id']}", headers=auth(buyer)).json()
    assert mine["seller_phone"] == seller.phone and mine["my_want"]["status"] == "chosen"
    assert c.get(f"/api/swap/items/{item['id']}", headers=auth(late)).json()["seller_phone"] is None
    (other,) = new_house("闲置丁")
    r = c.post(f"/api/swap/items/{item['id']}/wants", json={"note": ""}, headers=auth(other))
    assert r.status_code == 400

    # 标记已出：没选上的记「卖家选了别人」，列表里没有了
    r = c.post(f"/api/swap/items/{item['id']}/sold", headers=auth(seller))
    assert r.status_code == 200 and r.json()["status"] == "sold"
    late_wants = c.get("/api/swap/wants", headers=auth(late)).json()["items"]
    assert late_wants[0]["status"] == "passed"
    assert item["id"] not in [i["id"] for i in c.get("/api/swap/items", headers=auth(buyer)).json()["items"]]
    assert c.get("/api/swap/mine", headers=auth(seller)).json()["items"][0]["status"] == "sold"


def test_withdraw_and_release(c, model):
    (seller,) = new_house("撤回甲")
    (buyer,) = new_house("撤回乙")
    item = publish(c, seller, recognize(c, seller, 1)).json()
    want = c.post(f"/api/swap/items/{item['id']}/wants", json={"note": ""}, headers=auth(buyer)).json()["my_want"]
    c.post(f"/api/swap/items/{item['id']}/choose", json={"want_id": want["id"]}, headers=auth(seller))
    r = c.post(f"/api/swap/items/{item['id']}/release", headers=auth(seller))
    assert r.json()["status"] == "on" and r.json()["wants"][0]["status"] == "waiting"
    c.post(f"/api/swap/items/{item['id']}/choose", json={"want_id": want["id"]}, headers=auth(seller))
    # 被选上的人撤回：回到在售
    assert c.delete(f"/api/swap/wants/{want['id']}", headers=auth(buyer)).json()["status"] == "withdrawn"
    after = c.get(f"/api/swap/items/{item['id']}", headers=auth(seller)).json()
    assert after["status"] == "on" and after["wants"] == [] and after["want_count"] == 0


def test_banned_items_blocked(c, model):
    (seller,) = new_house("违禁")
    data = recognize(c, seller, 1)
    r = publish(c, seller, data, title="家里多的匕首", ai=None)
    assert r.status_code == 400 and "管制刀具" in r.json()["message"]
    r = publish(c, seller, data, title="闲置", description="还剩半盒降压药片")
    assert r.status_code == 400 and "药品" in r.json()["message"]
    r = publish(c, seller, data, title="一箱东西", ai={**data["draft"], "banned": "烟花爆竹"})
    assert r.status_code == 400 and "烟花爆竹" in r.json()["message"]
    assert svc.banned_in("全新电子烟") == ["烟草"]


def test_checks(c, model):
    (seller,) = new_house("校验")
    data = recognize(c, seller, 1)
    r = publish(c, seller, data, price=rules.PRICE_MAX_YUAN + 1)
    assert r.status_code == 400
    assert publish(c, seller, data, category="car").status_code == 400
    assert publish(c, seller, data, title=" ").status_code == 400
    assert publish(c, seller, data, photo_ids=[]).status_code == 400
    r = c.post("/api/swap/recognize", json={"file_ids": []}, headers=auth(seller))
    assert r.status_code == 400
    # 免费送
    item = publish(c, seller, data, price=0).json()
    assert item["free"] and item["price"] == 0
    free = c.get("/api/swap/items?free=true", headers=auth(seller)).json()["items"]
    assert free and all(i["free"] for i in free)
    # 照片用过一次就不能再用
    assert publish(c, seller, data).status_code == 404


def test_only_own_data(c, model):
    (seller,) = new_house("权限甲")
    (stranger,) = new_house("权限乙")
    data = recognize(c, seller, 1)
    # 别人的照片拿不来发
    assert publish(c, stranger, data).status_code == 404
    # 别人的上传拿不来识别
    fid = upload(c, seller)
    assert c.post("/api/swap/recognize", json={"file_ids": [fid]}, headers=auth(stranger)).status_code == 404
    item = publish(c, seller, data).json()
    # 不能选人、改、下架别人的；不能想要自己的
    want = c.post(f"/api/swap/items/{item['id']}/wants", json={"note": ""}, headers=auth(stranger)).json()["my_want"]
    assert (
        c.post(f"/api/swap/items/{item['id']}/choose", json={"want_id": want["id"]}, headers=auth(stranger)).status_code
        == 404
    )
    assert c.patch(f"/api/swap/items/{item['id']}", json={"title": "改"}, headers=auth(stranger)).status_code == 404
    assert c.post(f"/api/swap/items/{item['id']}/off", headers=auth(stranger)).status_code == 404
    assert c.post(f"/api/swap/items/{item['id']}/wants", json={"note": ""}, headers=auth(seller)).status_code == 400
    assert c.delete(f"/api/swap/wants/{want['id']}", headers=auth(seller)).status_code == 404
    # 下架后别人看不到，卖家自己看得到
    assert c.post(f"/api/swap/items/{item['id']}/off", headers=auth(seller)).json()["status"] == "off"
    assert c.get(f"/api/swap/items/{item['id']}", headers=auth(stranger)).status_code == 404
    assert c.get(f"/api/swap/items/{item['id']}", headers=auth(seller)).status_code == 200
    # 没登录不行
    assert c.get("/api/swap/items").status_code == 401


def test_recognize_failures(c, model):
    (seller,) = new_house("识图")
    model["answer"] = "这个看不清"
    data = recognize(c, seller, 1)
    assert data["draft"]["category"] == "other" and data["draft"]["price"] == 0
    model["answer"] = json.dumps({**ANSWER, "category": "car", "condition": "破", "price": 99999})
    d = recognize(c, seller, 1)["draft"]
    assert d["category"] == "other" and d["condition"] == "good" and d["price"] == rules.PRICE_MAX_YUAN
    from app.ai.client import AiError

    model["answer"] = AiError("boom")
    data = recognize(c, seller, 1)
    assert data["draft"] is None and "手动填写" in data["error"] and len(data["photos"]) == 1
