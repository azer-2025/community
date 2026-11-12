"""宠物管家（D-131）：宠物档案（带照片）、疫苗驱虫下次时间与提醒、健康问答（紧急症状提示就医）、附近宠物店和宠物医院、
按户共享与权限。问答换成假的模型（routers.pets._complete），对象存储换成内存里的字典。
"""

import io
import json
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.nearby import NearbyShop
from app.routers import pets as router
from app.rules import pets as rules
from app.security import create_resident_token
from app.storage import client as storage
from app.timeutil import cn_today

FILES: dict[str, bytes] = {}


def jpeg() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (80, 60), "orange").save(out, "JPEG")
    return out.getvalue()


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
    monkeypatch.setattr(storage, "read", lambda b, key: FILES[key])
    monkeypatch.setattr(storage, "put_bytes", lambda b, key, data, ct: FILES.__setitem__(key, data))
    monkeypatch.setattr(storage, "temp_link", lambda b, key, expires=0: f"https://s.test/{key}")
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    with TestClient(app) as client_:
        yield client_


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="宠物测试楼")
        db.add(building)
        db.flush()
        a, b = (
            House(building=building, unit="1", room="0101"),
            House(building=building, unit="1", room="0102"),
        )
        rows = {
            "owner": Resident(
                house=a,
                name="宠物业主",
                phone="19966660001",
                relation="业主",
                activated=True,
            ),
            "family": Resident(
                house=a,
                name="宠物家属",
                phone="19966660002",
                relation="家属",
                activated=True,
            ),
            "other": Resident(
                house=b,
                name="别户业主",
                phone="19966660003",
                relation="业主",
                activated=True,
            ),
        }
        db.add_all([a, b, *rows.values()])
        db.add(
            NearbyShop(
                name="测试宠物医院",
                category="pet",
                sub="宠物医院",
                address="某路",
                distance_m=300,
            )
        )
        db.add(
            NearbyShop(
                name="测试宠物店",
                category="pet",
                sub="宠物用品",
                address="某路",
                distance_m=100,
            )
        )
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def new_pet(c, who: Resident, **changes) -> dict:
    body = {
        "name": "橘子",
        "species": "cat",
        "breed": "田园猫",
        "gender": "male",
        "birthday": "2023-05-01",
    }
    r = c.post("/api/pets/pets", json=body | changes, headers=auth(who))
    assert r.status_code == 200, r.text
    return r.json()


def test_profile_with_photo_and_permissions(c, people):
    data = jpeg()
    r = c.post(
        "/api/pets/uploads",
        json={"filename": "cat.jpg", "content_type": "image/jpeg", "size": len(data)},
        headers=auth(people["owner"]),
    )
    FILES[r.json()["fields"]["key"]] = data
    pet = new_pet(c, people["owner"], weight_kg=5.2, photo_file_id=r.json()["id"])
    assert pet["species_name"] == "猫" and pet["photo"].startswith("https://s.test/") and pet["age"]
    listed = c.get("/api/pets/pets", headers=auth(people["family"])).json()
    assert [p["name"] for p in listed] == ["橘子"] and listed[0]["thumb"]
    assert c.get("/api/pets/pets", headers=auth(people["other"])).json() == []
    for method in ("get", "delete"):
        assert getattr(c, method)(f"/api/pets/pets/{pet['id']}", headers=auth(people["other"])).status_code == 404
    r = c.put(
        f"/api/pets/pets/{pet['id']}",
        json={"name": "橘子", "species": "cat", "weight_kg": 6},
        headers=auth(people["family"]),
    )
    assert r.status_code == 200 and r.json()["weight_kg"] == 6
    tomorrow = (cn_today() + timedelta(days=1)).isoformat()
    for bad in [
        {"name": "", "species": "cat"},
        {"name": "小白", "species": "fish"},
        {"name": "小白", "species": "dog", "birthday": tomorrow},
        {"name": "小白", "species": "dog", "weight_kg": 0},
    ]:
        assert c.post("/api/pets/pets", json=bad, headers=auth(people["owner"])).status_code == 400, bad


def test_care_schedule_and_reminders(c, people):
    adult = new_pet(c, people["owner"], name="豆豆", species="dog", birthday="2022-01-01")
    today = cn_today()
    young_birthday = (today - timedelta(days=60)).isoformat()
    puppy = new_pet(c, people["owner"], name="小黑", species="dog", birthday=young_birthday)
    h = auth(people["family"])

    # 成年：疫苗一年一次；幼宠：3 周一针
    done = (today - timedelta(days=10)).isoformat()
    r = c.post(
        f"/api/pets/pets/{adult['id']}/cares",
        json={"kind": "vaccine", "name": "狂犬疫苗", "done_on": done},
        headers=h,
    )
    assert r.status_code == 200, r.text
    assert r.json()["next_on"] == (today - timedelta(days=10) + timedelta(days=365)).isoformat()
    r = c.get(f"/api/pets/pets/{puppy['id']}/next?kind=vaccine&done_on={done}", headers=h)
    assert r.json()["next_on"] == (today - timedelta(days=10) + timedelta(days=21)).isoformat()

    # 体外驱虫 27 天前做的：3 天后到期，提醒；体内驱虫 100 天前做的：已经过了
    c.post(
        f"/api/pets/pets/{adult['id']}/cares",
        json={
            "kind": "deworm_out",
            "done_on": (today - timedelta(days=27)).isoformat(),
        },
        headers=h,
    )
    c.post(
        f"/api/pets/pets/{adult['id']}/cares",
        json={
            "kind": "deworm_in",
            "done_on": (today - timedelta(days=100)).isoformat(),
        },
        headers=h,
    )
    due = c.get("/api/pets/reminders", headers=auth(people["owner"])).json()
    assert [(d["pet_name"], d["kind"], d["days_left"], d["overdue"]) for d in due] == [
        ("豆豆", "deworm_in", -10, True),
        ("豆豆", "deworm_out", 3, False),
    ]
    assert c.get("/api/pets/reminders", headers=auth(people["other"])).json() == []
    # 又做了一次体内驱虫，过期的提醒就没了；自己定的下次时间照用
    nxt = (today + timedelta(days=60)).isoformat()
    r = c.post(
        f"/api/pets/pets/{adult['id']}/cares",
        json={"kind": "deworm_in", "done_on": today.isoformat(), "next_on": nxt},
        headers=h,
    )
    assert r.json()["next_on"] == nxt
    assert [d["kind"] for d in c.get("/api/pets/reminders", headers=h).json()] == ["deworm_out"]
    detail = c.get(f"/api/pets/pets/{adult['id']}", headers=h).json()
    assert len(detail["cares"]) == 4 and detail["due"][0]["kind"] == "deworm_out"

    # 校验与权限
    bad = [
        {"kind": "bath", "done_on": today.isoformat()},
        {"kind": "vaccine", "done_on": (today + timedelta(days=1)).isoformat()},
        {"kind": "vaccine", "done_on": "2021-01-01"},  # 早于生日
        {"kind": "vaccine", "done_on": today.isoformat(), "next_on": today.isoformat()},
        {"kind": "vaccine", "done_on": ""},
    ]
    for body in bad:
        assert c.post(f"/api/pets/pets/{adult['id']}/cares", json=body, headers=h).status_code == 400, body
    r = c.post(
        f"/api/pets/pets/{adult['id']}/cares",
        json={"kind": "vaccine", "done_on": done},
        headers=auth(people["other"]),
    )
    assert r.status_code == 404
    care_id = detail["cares"][0]["id"]
    assert c.delete(f"/api/pets/cares/{care_id}", headers=auth(people["other"])).status_code == 404
    assert c.delete(f"/api/pets/cares/{care_id}", headers=h).status_code == 204


class FakeModel:
    def __init__(self, reply: dict):
        self.reply = reply
        self.asked: list[list[dict]] = []

    async def __call__(self, messages, tools):
        self.asked.append(messages)
        return {"content": json.dumps(self.reply, ensure_ascii=False)}


def test_ask_and_urgent(c, people, monkeypatch):
    pet = new_pet(c, people["owner"], name="咪咪", weight_kg=4)
    model = FakeModel({"urgent": False, "answer": "换粮要七天慢慢换。"})
    monkeypatch.setattr(router, "_complete", model)
    r = c.post(
        "/api/pets/ask",
        json={"pet_id": pet["id"], "question": "猫粮怎么换？"},
        headers=auth(people["owner"]),
    )
    assert r.status_code == 200, r.text
    got = r.json()
    assert not got["urgent"] and got["answer"] == "换粮要七天慢慢换。" and got["label"] == "AI 生成"
    assert got["disclaimer"] == rules.DISCLAIMER and "hospitals" not in got
    assert "咪咪，猫" in model.asked[0][1]["content"] and "体重 4 kg" in model.asked[0][1]["content"]

    # 说到紧急症状：不管模型怎么答，最上面提示尽快就医，带上附近宠物医院
    r = c.post(
        "/api/pets/ask",
        json={"question": "狗狗突然抽搐了怎么办"},
        headers=auth(people["family"]),
    )
    got = r.json()
    assert got["urgent"] and got["answer"].startswith(rules.URGENT_TEXT)
    assert [h["name"] for h in got["hospitals"]] == ["测试宠物医院"] or "测试宠物医院" in [
        h["name"] for h in got["hospitals"]
    ]
    # 模型判断严重也一样
    monkeypatch.setattr(router, "_complete", FakeModel({"urgent": True, "answer": "两天不吃要去看。"}))
    got = c.post(
        "/api/pets/ask",
        json={"question": "两天不吃东西"},
        headers=auth(people["owner"]),
    ).json()
    assert got["urgent"] and got["answer"].startswith(rules.URGENT_TEXT)

    qs = c.get("/api/pets/questions", headers=auth(people["family"])).json()
    assert len(qs) == 3 and qs[-1]["pet_name"] == "咪咪"
    assert c.get("/api/pets/questions", headers=auth(people["other"])).json() == []
    # 问别户的宠物、空问题、太长
    r = c.post(
        "/api/pets/ask",
        json={"pet_id": pet["id"], "question": "怎么了"},
        headers=auth(people["other"]),
    )
    assert r.status_code == 404
    assert c.post("/api/pets/ask", json={"question": " "}, headers=auth(people["owner"])).status_code == 400
    assert (
        c.post(
            "/api/pets/ask",
            json={"question": "啊" * 301},
            headers=auth(people["owner"]),
        ).status_code
        == 400
    )
    monkeypatch.setattr(router, "_complete", FakeModel({"answer": ""}))
    assert c.post("/api/pets/ask", json={"question": "掉毛"}, headers=auth(people["owner"])).status_code == 502


def test_places(c, people):
    got = c.get("/api/pets/places", headers=auth(people["owner"])).json()
    names = [p["name"] for p in got]
    assert names.index("测试宠物店") < names.index("测试宠物医院")  # 按距离排
    hospital = next(p for p in got if p["name"] == "测试宠物医院")
    assert hospital["hospital"] and hospital["category"] == "pet"
