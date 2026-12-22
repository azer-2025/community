"""营养菜谱（D-131）：家人饮食情况、冰箱（手动和拍照识别）、排一周菜谱与过敏校验、单道菜做法、按户共享与权限。

看图换成假的 vision.describe，排菜谱、写做法换成假的模型（routers.recipes._complete），对象存储换成内存里的字典。
"""

import json

import pytest
from points_kit import ConfirmingClient as TestClient

from app import config
from app.ai import vision
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.routers import recipes as router
from app.rules import recipes as rules
from app.security import create_resident_token
from app.storage import client as storage
from app.timeutil import cn_today

JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + b"x" * 200
FILES: dict[str, bytes] = {}


@pytest.fixture
def c(monkeypatch):
    FILES.clear()
    monkeypatch.setattr(
        storage,
        "presign_upload",
        lambda b, key, ct, size: {"url": "mem://", "fields": {"key": key}},
    )
    monkeypatch.setattr(
        storage,
        "inspect",
        lambda b, key: storage.Stored(len(FILES[key]), "image/jpeg", FILES[key][:16]) if key in FILES else None,
    )
    monkeypatch.setattr(storage, "delete", lambda b, key: FILES.pop(key, None))
    monkeypatch.setattr(storage, "read", lambda b, key: FILES[key])
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "test-key")
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    with TestClient(app) as client_:
        yield client_


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="菜谱测试楼")
        db.add(building)
        db.flush()
        a, b = (
            House(building=building, unit="1", room="0101"),
            House(building=building, unit="1", room="0102"),
        )
        rows = {
            "owner": Resident(
                house=a,
                name="菜谱业主",
                phone="1981030001",
                relation="业主",
                activated=True,
            ),
            "family": Resident(
                house=a,
                name="菜谱家属",
                phone="1981030002",
                relation="家属",
                activated=True,
            ),
            "tenant": Resident(
                house=a,
                name="菜谱租户",
                phone="1981030004",
                relation="租户",
                activated=True,
            ),
            "other": Resident(
                house=b,
                name="别户业主",
                phone="1981030003",
                relation="业主",
                activated=True,
            ),
        }
        db.add_all([a, b, *rows.values()])
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def week(dinner: str = "清蒸鲈鱼") -> dict:
    days = [
        {
            "breakfast": ["小米粥", "水煮蛋"],
            "lunch": ["番茄炒蛋", "米饭"],
            "dinner": [dinner, "杂粮饭"],
        }
    ] * 7
    return {
        "note": "少盐少糖，鱼去刺",
        "days": days,
        "shopping": [
            {"name": "鲈鱼", "amount": "1 条"},
            {"name": "小米", "amount": "500 克"},
        ],
    }


class FakeModel:
    def __init__(self, *replies: dict):
        self.replies = list(replies)
        self.asked: list[list[dict]] = []

    async def __call__(self, messages, tools):
        self.asked.append(messages)
        reply = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        return {"content": json.dumps(reply, ensure_ascii=False)}


def test_members_shared_and_checked(c, people):
    h = auth(people["owner"])
    r = c.post(
        "/api/recipes/members",
        json={
            "name": "爷爷",
            "conditions": ["hypertension", "elder"],
            "allergies": "花生、虾",
        },
        headers=h,
    )
    assert r.status_code == 200, r.text
    got = r.json()
    assert got["condition_names"] == ["高血压", "老人"]
    assert [m["name"] for m in c.get("/api/recipes/members", headers=auth(people["family"])).json()] == ["爷爷"]
    assert c.get("/api/recipes/members", headers=auth(people["other"])).json() == []
    assert c.delete(f"/api/recipes/members/{got['id']}", headers=auth(people["other"])).status_code == 404
    r = c.put(
        f"/api/recipes/members/{got['id']}",
        json={"name": "爷爷", "conditions": ["x"]},
        headers=h,
    )
    assert r.status_code == 400
    assert c.post("/api/recipes/members", json={"name": "", "conditions": []}, headers=h).status_code == 400


def test_fridge_manual_and_scan(c, people, monkeypatch):
    h = auth(people["owner"])
    items = c.post(
        "/api/recipes/fridge",
        json={"items": [{"name": "鸡蛋", "amount": "6 个"}]},
        headers=h,
    ).json()
    assert [(i["name"], i["amount"]) for i in items] == [("鸡蛋", "6 个")]
    # 同名的只改数量
    items = c.post(
        "/api/recipes/fridge",
        json={"items": [{"name": "鸡蛋", "amount": "10 个"}]},
        headers=h,
    ).json()
    assert [(i["name"], i["amount"]) for i in items] == [("鸡蛋", "10 个")]
    assert c.get("/api/recipes/fridge", headers=auth(people["other"])).json() == []
    assert c.delete(f"/api/recipes/fridge/{items[0]['id']}", headers=auth(people["other"])).status_code == 404

    def fake_describe(http, db, image, prompt, *, caller):
        assert caller == "recipes-fridge" and image.read_bytes() == JPEG
        reply = {
            "items": [
                {"name": "西红柿", "amount": "3 个"},
                {"name": "鸡蛋", "amount": "半盒"},
                {"name": ""},
            ]
        }
        return vision.VisionResult(json.dumps(reply, ensure_ascii=False), 900, 60, 0.002)

    monkeypatch.setattr(vision, "describe", fake_describe)
    r = c.post(
        "/api/recipes/uploads",
        json={"filename": "f.jpg", "content_type": "image/jpeg", "size": len(JPEG)},
        headers=h,
    )
    FILES[r.json()["fields"]["key"]] = JPEG
    r = c.post("/api/recipes/fridge/scan", json={"file_id": r.json()["id"]}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["items"] == [
        {"name": "西红柿", "amount": "3 个", "have": False},
        {"name": "鸡蛋", "amount": "半盒", "have": True},
    ]
    assert FILES == {}  # 照片认完就删
    assert len(c.get("/api/recipes/fridge", headers=h).json()) == 1  # 认出来的要勾选后才加


def test_plan_dish_and_allergy(c, people, monkeypatch):
    h = auth(people["owner"])
    c.post(
        "/api/recipes/members",
        json={"name": "小宝", "conditions": ["child"], "allergies": "虾"},
        headers=h,
    )
    # 第一次排出来有虾，重排一次没有了
    model = FakeModel(week(dinner="白灼虾"), week())
    monkeypatch.setattr(router, "_complete", model)
    r = c.post("/api/recipes/plans", headers=h)
    assert r.status_code == 200, r.text
    plan = r.json()
    assert len(model.asked) == 2 and "虾" in model.asked[1][-1]["content"]
    assert "高血压：少盐" in model.asked[0][1]["content"] and "过敏忌口：虾" in model.asked[0][1]["content"]
    assert "冰箱里有：鸡蛋（10 个）" in model.asked[0][1]["content"]
    assert len(plan["days"]) == rules.PLAN_DAYS and plan["days"][0]["date"] == cn_today().isoformat()
    assert plan["days"][0]["dinner"] == ["清蒸鲈鱼", "杂粮饭"]
    assert plan["label"] == "AI 生成" and plan["disclaimer"] == rules.DISCLAIMER and plan["shop_link"] == "/s/shops/"
    assert c.get("/api/recipes/plans/latest", headers=auth(people["family"])).json()["plan"]["id"] == plan["id"]
    assert c.get("/api/recipes/plans/latest", headers=auth(people["other"])).json() == {"plan": None}
    assert c.get(f"/api/recipes/plans/{plan['id']}", headers=auth(people["other"])).status_code == 404

    # 采购清单勾已买
    r = c.put(
        f"/api/recipes/plans/{plan['id']}/shopping",
        json={"bought": ["鲈鱼"]},
        headers=h,
    )
    assert [s["bought"] for s in r.json()["shopping"]] == [True, False]

    # 单道菜做法：第一次生成并存起来，再看不调模型
    dish = {
        "ingredients": [{"name": "鲈鱼", "amount": "1 条"}],
        "steps": ["鱼洗净", "蒸 8 分钟"],
        "tips": "少放盐",
    }
    model = FakeModel(dish)
    monkeypatch.setattr(router, "_complete", model)
    r = c.post(f"/api/recipes/plans/{plan['id']}/dish", json={"name": "清蒸鲈鱼"}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["steps"] == ["鱼洗净", "蒸 8 分钟"] and r.json()["label"] == "AI 生成"
    assert r.json()["nutrition"]["per_serving"] is None
    assert r.json()["nutrition"]["missing"] == ["鲈鱼"]
    r = c.post(
        f"/api/recipes/plans/{plan['id']}/dish",
        json={"name": "清蒸鲈鱼"},
        headers=auth(people["family"]),
    )
    assert r.status_code == 200 and len(model.asked) == 1
    assert "清蒸鲈鱼" in c.get(f"/api/recipes/plans/{plan['id']}", headers=h).json()["cooked"]
    r = c.post(f"/api/recipes/plans/{plan['id']}/dish", json={"name": "红烧肉"}, headers=h)
    assert r.status_code == 404
    r = c.post(
        f"/api/recipes/plans/{plan['id']}/dish",
        json={"name": "清蒸鲈鱼"},
        headers=auth(people["other"]),
    )
    assert r.status_code == 404

    model = FakeModel(
        {
            "ingredients": [{"name": "鸡蛋", "amount": "100 克"}, {"name": "番茄", "amount": "50g"}],
            "servings": 2,
            "steps": ["炒鸡蛋和番茄"],
        }
    )
    monkeypatch.setattr(router, "_complete", model)
    generated = c.post(f"/api/recipes/plans/{plan['id']}/dish", json={"name": "番茄炒蛋"}, headers=h)
    assert generated.status_code == 200
    assert generated.json()["nutrition"]["total"]["kcal"] == 152
    assert generated.json()["nutrition"]["per_serving"]["kcal"] == 76

    # 一直有过敏食材、天数不够：不给菜谱
    monkeypatch.setattr(router, "_complete", FakeModel(week(dinner="油焖大虾")))
    assert c.post("/api/recipes/plans", headers=h).status_code == 502
    short = week()
    short["days"] = short["days"][:3]
    monkeypatch.setattr(router, "_complete", FakeModel(short))
    assert c.post("/api/recipes/plans", headers=h).status_code == 502


def test_no_model_key(c, people, monkeypatch):
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")
    assert c.post("/api/recipes/plans", headers=auth(people["other"])).status_code == 503


def test_custom_recipes_owner_crud_and_nutrition(c, people, monkeypatch):
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")
    h = auth(people["owner"])
    base = "/api/recipes/mine"
    original = {
        "name": " 蛋炒饭 ",
        "servings": 2,
        "ingredients": [{"name": "鸡蛋", "amount": 100, "unit": "g"}, {"name": "米饭", "amount": 0.1, "unit": "kg"}],
        "steps": [" 打散鸡蛋 ", " 翻炒米饭 "],
    }
    forbidden = c.post(base, json=original)
    assert forbidden.status_code == 401
    made = c.post(base, json=original, headers=h)
    assert made.status_code == 201, made.text
    recipe = made.json()
    url = f"{base}/{recipe['id']}"
    assert recipe["name"] == "蛋炒饭" and recipe["steps"] == ["打散鸡蛋", "翻炒米饭"]
    assert recipe["nutrition"]["ingredient_grams"] == 200
    assert recipe["nutrition"]["total"] == {"kcal": 273, "protein_g": 15.2, "fat_g": 9.8, "carbs_g": 28.9}
    assert recipe["nutrition"]["per_serving"]["kcal"] == 136.5
    assert c.get(url, headers=h).json() == recipe

    second = c.post(base, json=original | {"name": "另一个菜谱"}, headers=h).json()
    first_page = c.get(base, params={"size": 1}, headers=h).json()
    assert first_page["has_more"] and first_page["items"][0]["id"] == second["id"]
    next_page = c.get(base, params={"size": 1, "page": 2}, headers=h).json()
    assert not next_page["has_more"] and next_page["items"][0]["id"] == recipe["id"]
    for person in ("family", "tenant", "other"):
        another = auth(people[person])
        assert c.get(base, headers=another).json() == {"items": [], "has_more": False}
        assert c.get(url, headers=another).status_code == 404
        assert c.put(url, headers=another, json=original).status_code == 404
        assert c.delete(url, headers=another).status_code == 404

    update = original | {"servings": 4, "ingredients": [{"name": "鸡蛋", "amount": 2, "unit": "piece", "grams": 150}]}
    changed = c.put(url, json=update, headers=h)
    assert changed.status_code == 200, changed.text
    assert changed.json()["nutrition"]["ingredient_grams"] == 150
    assert changed.json()["nutrition"]["total"]["kcal"] == 214.5
    assert changed.json()["nutrition"]["per_serving"]["kcal"] == 53.6
    assert c.get(url, headers=h).json() == changed.json()
    assert c.delete(url, headers=h).status_code == 204
    assert c.delete(f"{base}/{second['id']}", headers=h).status_code == 204
    assert c.get(url, headers=h).status_code == 404
    assert c.get(base, headers=h).json() == {"items": [], "has_more": False}


def test_custom_recipe_missing_data_and_validation(c, people):
    h = auth(people["owner"])
    base = "/api/recipes/mine"
    base_body = {
        "name": "自制饼",
        "servings": 2,
        "steps": ["加热"],
        "ingredients": [{"name": "自制面团", "unit": "g", "amount": 50}],
    }
    for changes in [
        {"name": "  "},
        {"servings": 0},
        {"servings": 1.5},
        {"steps": ["  "]},
        {"ingredients": [{"name": "鸡蛋", "unit": "g", "amount": 0}]},
        {"ingredients": [{"name": "鸡蛋", "unit": "kg", "amount": 101}]},
        {"ingredients": [{"name": "鸡蛋", "unit": "g", "amount": 1, "grams": 100}]},
        {"ingredients": [{"name": "鸡蛋", "unit": "g", "amount": 100, "per_100g": {"kcal": 1}}]},
    ]:
        assert c.post(base, json=base_body | changes, headers=h).status_code == 422
    result = c.post(base, json=base_body, headers=h).json()
    url = f"{base}/{result['id']}"
    assert result["nutrition"]["total"] is None and result["nutrition"]["per_serving"] is None
    assert result["nutrition"]["missing"] == ["自制面团"]
    measured = base_body["ingredients"][0] | {"per_100g": {"kcal": 200, "protein_g": 7, "fat_g": 2, "carbs_g": 40}}
    changed = c.put(
        url,
        json=base_body | {"ingredients": [measured, {"name": "鸡蛋", "unit": "piece", "amount": 1}]},
        headers=h,
    ).json()
    assert changed["nutrition"]["missing"] == ["鸡蛋"] and changed["nutrition"]["ingredient_grams"] is None
    assert changed["nutrition"]["total"]["kcal"] == 100
    assert changed["nutrition"]["per_serving"]["kcal"] == 50
    assert c.delete(url, headers=h).status_code == 204
