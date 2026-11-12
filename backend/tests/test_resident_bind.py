"""居民绑定房屋（A3-10～A3-19，D-127）：发验证码、逐级选房、和台账核对、失败 5 次锁 1 小时、再添一套房、
身份 MCP 用的内部接口（get_current_resident、list_my_houses、没绑定返回 not_bound）。验证码开发模式下由接口直接返回。"""

import itertools
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.resident import ResidentBindFail
from app.rules import resident as rules
from app.security import create_resident_token

PHONES = (f"1360000{n:04d}" for n in itertools.count(1))
SERIAL = itertools.count(1)
SERVICE = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture
def ledger():
    """一栋新楼：2 个单元，1 单元 3 套房（0201、0101、1001，故意乱序）、2 单元 1 套；台账里 0101 登记了业主和家属，
    业主在 2 单元那套也登记了（同一个手机号），都还没绑定。"""
    n = next(SERIAL)
    owner, family = next(PHONES), next(PHONES)
    with SessionLocal() as db:
        b = Building(name=f"绑{n}栋")
        db.add(b)
        db.flush()
        houses = {}
        for unit, room in [("1", "0201"), ("1", "0101"), ("1", "1001"), ("2", "0301")]:
            h = House(building_id=b.id, unit=unit, room=room)
            db.add(h)
            db.flush()
            houses[(unit, room)] = h.id
        a = houses[("1", "0101")]
        db.add_all(
            [
                Resident(house_id=a, name="钱绑定", phone=owner, relation="业主"),
                Resident(house_id=a, name="孙绑定", phone=family, relation="家属"),
                Resident(house_id=houses[("2", "0301")], name="钱绑定", phone=owner, relation="业主"),
            ]
        )
        db.commit()
        return {"building": b.id, "name": b.name, "houses": houses, "owner": owner, "family": family}


def code_for(c, phone: str) -> str:
    r = c.post("/api/resident/phone-code", json={"phone": phone})
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["cooldown_seconds"], body["expires_in_seconds"]) == (60, 300)
    assert len(body["dev_code"]) == 6
    return body["dev_code"]


def bind(c, ledger, name="钱绑定", phone=None, room=("1", "0101"), code=None):
    phone = phone or ledger["owner"]
    code = code or code_for(c, phone)
    return c.post(
        "/api/resident/bind", json={"name": name, "phone": phone, "code": code, "house_id": ledger["houses"][room]}
    )


def test_options_level_by_level(c, ledger):
    r = c.get("/api/resident/houses/options")
    assert r.json()["level"] == "building" and r.json()["property_phone"] == rules.PROPERTY_PHONE
    assert {"id": ledger["building"], "name": ledger["name"]} in r.json()["options"]
    r = c.get("/api/resident/houses/options", params={"building_id": ledger["building"]})
    assert r.json()["level"] == "unit"
    assert r.json()["options"] == [{"id": "1", "name": "1单元"}, {"id": "2", "name": "2单元"}]
    r = c.get("/api/resident/houses/options", params={"building_id": ledger["building"], "unit": "1"})
    assert r.json()["level"] == "room"
    rooms = r.json()["options"]
    assert [o["name"] for o in rooms] == ["0101", "0201", "1001"]  # 试点楼的房号全都选得到，按房号排
    assert all(set(o) == {"id", "name"} for o in rooms)  # 只给房号，不给住户


def test_options_errors(c, ledger):
    r = c.get("/api/resident/houses/options", params={"building_id": 99999999})
    assert (r.status_code, r.json()["message"]) == (404, "没有这个楼栋")
    r = c.get("/api/resident/houses/options", params={"building_id": ledger["building"], "unit": "9"})
    assert r.status_code == 404 and "没有9单元" in r.json()["message"]
    r = c.get("/api/resident/houses/options", params={"unit": "1"})
    assert r.status_code == 400


def test_code_cooldown(c):
    phone = next(PHONES)
    code_for(c, phone)
    r = c.post("/api/resident/phone-code", json={"phone": phone})
    assert r.status_code == 429 and r.json()["code"] == "too_many_requests"
    r = c.post("/api/resident/phone-code", json={"phone": "123"})
    assert (r.status_code, r.json()["message"]) == (400, "手机号要填 11 位、1 开头的数字")


def test_bind_success_activates_and_issues_token(c, ledger):
    r = bind(c, ledger, name=" 钱绑定 ")  # 前后空格不算
    assert r.status_code == 200, r.text
    body = r.json()
    me = body["resident"]
    assert me["bound"] and me["relation"] == "业主" and me["phone"].startswith(ledger["owner"][:3])
    assert "****" in me["phone"] and me["house"]["address"] == f"{ledger['name']}1单元0101"
    assert body["expires_at"].endswith("+08:00")
    # 令牌能用
    r = c.get("/api/notify/inbox", headers={"Authorization": f"Bearer {body['token']}"})
    assert r.status_code == 200
    with SessionLocal() as db:
        assert db.get(Resident, me["id"]).activated
    # 验证码用过就作废
    r = c.post(
        "/api/resident/bind",
        json={
            "name": "孙绑定",
            "phone": ledger["owner"],
            "code": "000000",
            "house_id": ledger["houses"][("1", "0101")],
        },
    )
    assert r.status_code == 400


def test_mismatch_gives_property_phone_and_locks_after_five(c, ledger):
    code = code_for(c, ledger["owner"])
    for left in range(rules.BIND_FAIL_MAX - 1, -1, -1):
        r = bind(c, ledger, name="钱不对", code=code)
        assert r.status_code == 409 and r.json()["code"] == "conflict"
        assert rules.PROPERTY_PHONE in r.json()["message"]
        assert (f"还能再试 {left} 次" if left else "1 小时后再试") in r.json()["message"]
    # 第 6 次：名字对了也先不让试，发验证码也不行
    r = bind(c, ledger, code=code)
    assert r.status_code == 429 and rules.PROPERTY_PHONE in r.json()["message"]
    assert c.post("/api/resident/phone-code", json={"phone": ledger["owner"]}).status_code == 429
    # 1 小时以前的不算
    with SessionLocal() as db:
        for f in db.scalars(select(ResidentBindFail).where(ResidentBindFail.phone == ledger["owner"])):
            f.created_at -= rules.BIND_FAIL_WINDOW + timedelta(minutes=1)
        db.commit()
    assert bind(c, ledger, code=code).status_code == 200


def test_wrong_house_or_other_persons_phone(c, ledger):
    code = code_for(c, ledger["owner"])
    assert bind(c, ledger, room=("1", "0201"), code=code).status_code == 409  # 房号不对
    r = bind(c, ledger, name="孙绑定", code=code)  # 名字是家属的，手机号是业主的
    assert r.status_code == 409
    r = bind(c, ledger, name="孙绑定", phone=ledger["family"])
    assert r.status_code == 200 and r.json()["resident"]["relation"] == "家属"  # 身份取台账


def test_wrong_code(c, ledger):
    code_for(c, ledger["owner"])
    r = bind(c, ledger, code="000000")
    assert r.status_code == 400 and "验证码" in r.json()["message"]
    r = c.post("/api/resident/bind", json={"name": "钱绑定", "house_id": ledger["houses"][("1", "0101")]})
    assert (r.status_code, r.json()["message"]) == (400, "请填验证码")


def test_add_second_house_without_code(c, ledger):
    token = bind(c, ledger).json()["token"]
    auth = {"Authorization": f"Bearer {token}"}
    house2 = ledger["houses"][("2", "0301")]
    r = c.post("/api/resident/bind", json={"name": "钱绑定", "house_id": house2}, headers=auth)
    assert r.status_code == 200, r.text
    assert r.json()["resident"]["house"]["id"] == house2
    # 别人的房：用的是自己已绑定的手机号核对，对不上
    r = c.post("/api/resident/bind", json={"name": "钱绑定", "house_id": ledger["houses"][("1", "0201")]}, headers=auth)
    assert r.status_code == 409
    r = c.post("/api/resident/bind", json={"name": "钱绑定", "house_id": house2}, headers={"Authorization": "Bearer x"})
    assert r.status_code == 401


# ---- 身份 MCP 的内部接口 ----


def test_internal_me_and_houses(c, ledger):
    me = bind(c, ledger).json()["resident"]
    house2 = ledger["houses"][("2", "0301")]
    q = {"resident_id": me["id"], "house_id": me["house"]["id"]}
    r = c.get("/api/internal/resident/me", params=q, headers=SERVICE)
    assert r.json() == {
        "bound": True,
        "name": "钱绑定",
        "phone_tail": ledger["owner"][-4:],
        "relation": "业主",
        "house": me["house"],
        "house_count": 1,
    }
    token = create_resident_token(me["id"], me["house"]["id"])
    c.post(
        "/api/resident/bind", json={"name": "钱绑定", "house_id": house2}, headers={"Authorization": f"Bearer {token}"}
    )
    assert c.get("/api/internal/resident/me", params=q, headers=SERVICE).json()["house_count"] == 2
    houses = c.get("/api/internal/resident/houses", params=q, headers=SERVICE).json()["houses"]
    assert [(h["id"], h["current"], h["relation"]) for h in houses] == [
        (me["house"]["id"], True, "业主"),
        (house2, False, "业主"),
    ]


def test_internal_not_bound(c, ledger):
    with SessionLocal() as db:
        r = db.scalar(select(Resident).where(Resident.phone == ledger["family"]))
        q = {"resident_id": r.id, "house_id": r.house_id}
    me = c.get("/api/internal/resident/me", params=q, headers=SERVICE).json()
    assert me == {"bound": False, "message": rules.NOT_BOUND_TEXT, "link": rules.BIND_PATH}
    r = c.get("/api/internal/resident/houses", params=q, headers=SERVICE)
    assert r.status_code == 403
    assert r.json() == {"code": "not_bound", "message": rules.NOT_BOUND_TEXT, "detail": rules.NOT_BOUND_TEXT}
    # 只认服务令牌
    assert c.get("/api/internal/resident/me", params=q).status_code == 401
