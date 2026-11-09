"""快递驿站 · 入库（B2-61）：驿站员按手机尾号匹配住户、抄取件码入库。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import House, Resident
from app.models.parcels import Parcel

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def staff(c, username: str) -> dict[str, str]:
    token = c.post("/api/auth/login", json={"username": username, "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def st(c):
    return staff(c, "yizhan")


def free_tail() -> str:
    """居民档案里没人用的尾号。"""
    with SessionLocal() as db:
        used = {p[-4:] for p in db.scalars(select(Resident.phone))}
    return next(f"{n:04d}" for n in range(10000) if f"{n:04d}" not in used)


def body(**changes) -> dict:
    return {
        "tracking_no": "YT1234567890123",
        "carrier": "圆通",
        "phone_tail": "0000",
        "pickup_code": "A1-9001",
        **changes,
    }


def test_station_role_and_permissions(c, st):
    assert c.get("/api/auth/me", headers=st).json()["role_name"] == "驿站员"
    meta = c.get("/api/parcels/meta", headers=st).json()
    assert meta["carrier_prefix"]["SF"] == "顺丰" and "其他" in meta["carriers"]
    assert c.get("/api/parcels", headers=staff(c, "guanjia")).status_code == 200
    for other in ("kefu", "wangge"):
        assert c.get("/api/parcels", headers=staff(c, other)).status_code == 403
    assert c.get("/api/tickets", headers=st).status_code == 403


def test_seeded_today(c, st):
    r = c.get("/api/parcels", headers=st).json()
    assert r["total"] == 9 and r["waiting"] == 6
    times = [p["in_at"] for p in r["items"]]
    assert times == sorted(times, reverse=True)
    assert any(p["house"] == "" for p in r["items"])


def test_match_masks_names(c, st):
    with SessionLocal() as db:
        r = db.scalars(select(Resident).order_by(Resident.id)).first()
        house, name, tail = r.house.label, r.name, r.phone[-4:]
    got = c.get(f"/api/parcels/match?tail={tail}", headers=st).json()["houses"]
    mine = next(h for h in got if h["house"] == house)
    assert name[:1] + "*" * (len(name) - 1) in mine["residents"] and name not in mine["residents"]
    assert c.get("/api/parcels/match?tail=12a4", headers=st).status_code == 422


def test_create_single_match_and_duplicates(c, st):
    tail = free_tail()
    with SessionLocal() as db:
        house = db.scalars(select(House).order_by(House.id)).first()
        db.add(Resident(house_id=house.id, name="测试收件人", phone=f"1390000{tail}"))
        db.commit()
        label = house.label
    p = c.post("/api/parcels", json=body(tracking_no="yt 1234-5678 90123", phone_tail=tail), headers=st).json()
    assert (p["tracking_no"], p["house"], p["status"], p["source"]) == ("YT1234567890123", label, "waiting", "manual")
    r = c.post("/api/parcels", json=body(phone_tail=tail, pickup_code="A1-9002"), headers=st)
    assert (r.status_code, r.json()["detail"]) == (409, "运单号 YT1234567890123 已经入库过了（取件码 A1-9001）")
    r = c.post("/api/parcels", json=body(tracking_no="SF0000000000001", carrier="顺丰", phone_tail=tail), headers=st)
    assert (r.status_code, r.json()["detail"]) == (409, "取件码 A1-9001 已经有一件待取的包裹（运单尾号 0123），请核对")
    with SessionLocal() as db:
        db.scalar(select(Parcel).where(Parcel.id == p["id"])).status = "picked"
        db.commit()
    again = c.post(
        "/api/parcels", json=body(tracking_no="SF0000000000001", carrier="顺丰", phone_tail=tail), headers=st
    )
    assert again.json()["pickup_code"] == "A1-9001"  # 取走以后取件码可以再用


def test_create_needs_choice_when_tail_shared(c, st):
    tail = free_tail()
    with SessionLocal() as db:
        a, b, other = db.scalars(select(House).order_by(House.id.desc()).limit(3)).all()
        db.add_all(
            [
                Resident(house_id=a.id, name="尾号甲", phone=f"1380000{tail}"),
                Resident(house_id=b.id, name="尾号乙", phone=f"1370000{tail}"),
            ]
        )
        db.commit()
        ids, labels, other_id = (a.id, b.id), (a.label, b.label), other.id
    houses = c.get(f"/api/parcels/match?tail={tail}", headers=st).json()["houses"]
    assert {h["house_id"] for h in houses} == set(ids)
    one = body(tracking_no="JT0000000000777", carrier="极兔", phone_tail=tail, pickup_code="B2-7001")
    r = c.post("/api/parcels", json=one, headers=st)
    assert (r.status_code, r.json()["detail"]) == (400, f"尾号 {tail} 对上了 2 户，请看面单上的地址选是哪一户")
    r = c.post("/api/parcels", json={**one, "house_id": other_id}, headers=st)
    assert (r.status_code, r.json()["detail"]) == (400, f"这一户的手机号尾号不是 {tail}，请重新选")
    assert c.post("/api/parcels", json={**one, "house_id": ids[1]}, headers=st).json()["house"] == labels[1]
    two = {**one, "tracking_no": "JT0000000000778", "pickup_code": "B2-7002", "no_house": True}
    assert c.post("/api/parcels", json=two, headers=st).json()["house"] == ""


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"tracking_no": "YT12"}, "运单号要 8～30 位字母或数字"),
        ({"tracking_no": "YT1234567890你好"}, "运单号要 8～30 位字母或数字"),
        ({"carrier": "顺风"}, "请选择快递公司"),
        ({"pickup_code": "  "}, "请填写取件码"),
    ],
    ids=["short", "chinese", "carrier", "blank_code"],
)
def test_input_checks(c, st, change, message):
    r = c.post("/api/parcels", json=body(**change), headers=st)
    assert r.status_code == 422 and r.json()["detail"][0]["msg"] == f"Value error, {message}"
