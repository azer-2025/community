"""社区治理（D-147）：随手拍报事（AI 判断分类、照片、我报的、大家报的脱敏、我也遇到了）、工作人员受理处理办结和站内信、
公告置顶与新标记、政策问答（AI 结合政策库 / AI 不可用时照样列政策）、志愿报名取消与时长等级徽章、演示数据补灌。
模型换成假的（routers.gov._complete），对象存储换成内存里的字典。
"""

import io
import json
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.gov import GovVolunteer, GovVolunteerSignup
from app.models.houses import Building, House, Resident
from app.models.notices import Notice
from app.models.notify import NotifyMessage
from app.models.staff import Staff
from app.routers import gov as router
from app.rules import gov as rules
from app.security import create_resident_token, create_token
from app.seed import gov as seed
from app.storage import client as storage
from app.timeutil import utcnow

FILES: dict[str, bytes] = {}
REPLIES: list[str] = []


def jpeg() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (80, 60), "gray").save(out, "JPEG")
    return out.getvalue()


async def fake_complete(messages: list[dict], tools: list[dict]) -> dict:
    return {"content": REPLIES.pop(0)}


@pytest.fixture
def c(monkeypatch):
    FILES.clear()
    REPLIES.clear()
    monkeypatch.setattr(storage, "presign_upload", lambda b, key, ct, size: {"url": "mem://", "fields": {"key": key}})
    monkeypatch.setattr(
        storage,
        "inspect",
        lambda b, key: storage.Stored(len(FILES[key]), "image/jpeg", FILES[key][:16]) if key in FILES else None,
    )
    monkeypatch.setattr(storage, "read", lambda b, key: FILES[key])
    monkeypatch.setattr(storage, "put_bytes", lambda b, key, data, ct: FILES.__setitem__(key, data))
    monkeypatch.setattr(storage, "temp_link", lambda b, key, expires=0: f"https://s.test/{key}")
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    monkeypatch.setattr(router, "_complete", fake_complete)
    with TestClient(app) as client_:
        yield client_


@pytest.fixture(scope="module")
def people() -> dict:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="7栋")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0701"), House(building=building, unit="2", room="0702")
        rows = {
            "me": Resident(house=a, name="治理张阿姨", phone="1981470001", relation="业主", activated=True),
            "nb": Resident(house=b, name="治理李叔", phone="1981470002", relation="业主", activated=True),
            "nb2": Resident(house=b, name="治理小王", phone="1981470003", relation="家属", activated=True),
        }
        staff = {
            "grid": Staff(username="gov-grid", name="网格员小周", role="grid", password_hash="x"),
            "station": Staff(username="gov-station", name="驿站员", role="station", password_hash="x"),
        }
        db.add_all([a, b, *rows.values(), *staff.values()])
        db.commit()
        out = {k: (v.id, v.house_id) for k, v in rows.items()}
        out |= {k: (s.id, s.token_version) for k, s in staff.items()}
        return out


def auth(people: dict, who: str) -> dict[str, str]:
    a, b = people[who]
    token = create_token(a, b) if who in ("grid", "station") else create_resident_token(a, b)
    return {"Authorization": f"Bearer {token}"}


def upload(c, people) -> int:
    data = jpeg()
    r = c.post(
        "/api/resident/uploads",
        json={"service": "tickets", "filename": "light.jpg", "content_type": "image/jpeg", "size": len(data)},
        headers=auth(people, "me"),
    )
    assert r.status_code == 200, r.text
    FILES[r.json()["upload"]["fields"]["key"]] = data
    return r.json()["file_id"]


def report(c, people, who="me", **changes) -> dict:
    body = {"text": "3 栋东边的路灯不亮了", "category": "light", "near": "3栋", "place": "东侧小路"}
    r = c.post("/api/gov/reports", json=body | changes, headers=auth(people, who))
    assert r.status_code == 200, r.text
    return r.json()


def test_classify(c, people, monkeypatch):
    REPLIES.append('{"category": "parking"}')
    r = c.post("/api/gov/reports/classify", json={"text": "南门消防通道又停满了车"}, headers=auth(people, "me"))
    assert r.json() == {"category": "parking", "category_name": "占道停车"}
    REPLIES.append("不知道")
    r = c.post("/api/gov/reports/classify", json={"text": "南门消防通道又停满了车"}, headers=auth(people, "me"))
    assert r.status_code == 502 and "自己选" in r.json()["message"]
    assert c.post("/api/gov/reports/classify", json={"text": "灯"}, headers=auth(people, "me")).status_code == 400
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")
    r = c.post("/api/gov/reports/classify", json={"text": "南门消防通道又停满了车"}, headers=auth(people, "me"))
    assert r.status_code == 503 and "自己选" in r.json()["message"]


def test_report_public_and_metoo(c, people):
    fid = upload(c, people)
    mine = report(c, people, photo_file_ids=[fid], category_by="ai")
    assert mine["status"] == "submitted" and mine["status_name"] == "待受理"
    assert mine["photos"][0]["thumb"].startswith("https://s.test/") and mine["who"] == "7栋居民"
    assert [e["status"] for e in mine["events"]] == ["submitted"]
    secret = report(c, people, text="楼下晚上广场舞声音太大", category="noise", near="中心花园", public=False)

    listed = c.get("/api/gov/reports/public", headers=auth(people, "nb")).json()
    ids = [r["id"] for r in listed]
    assert mine["id"] in ids and secret["id"] not in ids
    text = json.dumps(listed, ensure_ascii=False)
    assert "治理张阿姨" not in text and "0701" not in text and "1981470001" not in text
    assert c.get(f"/api/gov/reports/{secret['id']}", headers=auth(people, "nb")).status_code == 404
    assert c.get(f"/api/gov/reports/{secret['id']}", headers=auth(people, "me")).status_code == 200
    assert {r["id"] for r in c.get("/api/gov/reports/mine", headers=auth(people, "me")).json()} >= {
        mine["id"],
        secret["id"],
    }

    path = f"/api/gov/reports/{mine['id']}/metoo"
    assert c.post(path, headers=auth(people, "me")).status_code == 400  # 自己报的不能点
    assert c.post(path, headers=auth(people, "nb")).json() == {"metoo": True, "metoo_count": 1}
    assert c.post(path, headers=auth(people, "nb")).json()["metoo_count"] == 1  # 再点不加
    assert c.post(path, headers=auth(people, "nb2")).json()["metoo_count"] == 2
    assert c.delete(path, headers=auth(people, "nb2")).json() == {"metoo": False, "metoo_count": 1}
    got = c.get(f"/api/gov/reports/{mine['id']}", headers=auth(people, "nb")).json()
    assert got["metoo"] and not got["mine"]

    for bad in [
        {"text": "灯"},
        {"category": "pets"},
        {"near": "火星"},
        {"place": "很" * 40},
    ]:
        r = c.post(
            "/api/gov/reports",
            json={"text": "路灯坏了好几天了", "category": "light", "near": "3栋"} | bad,
            headers=auth(people, "me"),
        )
        assert r.status_code == 400, bad


def test_staff_flow_and_inbox(c, people):
    r = report(c, people)
    rid = r["id"]
    assert c.get("/api/gov/staff/reports", headers=auth(people, "me")).status_code == 401
    assert c.get("/api/gov/staff/reports", headers=auth(people, "station")).status_code == 403
    rows = c.get("/api/gov/staff/reports?status=submitted", headers=auth(people, "grid")).json()
    row = next(x for x in rows if x["id"] == rid)
    assert row["reporter"]["name"] == "治理张阿姨" and row["reporter"]["house"] == "7栋1单元0701"

    h = auth(people, "grid")
    assert c.post(f"/api/gov/staff/reports/{rid}/finish", json={"note": "好了"}, headers=h).status_code == 409
    assert c.post(f"/api/gov/staff/reports/{rid}/accept", json={"note": "已转电工"}, headers=h).status_code == 200
    assert c.post(f"/api/gov/staff/reports/{rid}/process", json={"note": ""}, headers=h).status_code == 200
    assert c.post(f"/api/gov/staff/reports/{rid}/finish", json={"note": ""}, headers=h).status_code == 400

    data = jpeg()
    up = c.post(
        "/api/gov/staff/uploads",
        json={"filename": "done.jpg", "content_type": "image/jpeg", "size": len(data)},
        headers=h,
    ).json()
    FILES[up["fields"]["key"]] = data
    done = c.post(
        f"/api/gov/staff/reports/{rid}/finish",
        json={"note": "换了灯头，亮了", "photo_file_ids": [up["id"]]},
        headers=h,
    ).json()
    assert done["status"] == "done" and done["done_at"]
    assert [e["status"] for e in done["events"]] == ["submitted", "accepted", "processing", "done"]
    assert done["events"][-1]["photos"] and done["events"][-1]["note"] == "换了灯头，亮了"
    assert done["photos"] == []  # 办结照片挂在办结那一步，不算报事照片
    seen = c.get(f"/api/gov/reports/{rid}", headers=auth(people, "me")).json()
    assert seen["status_name"] == "已办结"
    assert c.post(f"/api/gov/reports/{rid}/metoo", headers=auth(people, "nb")).status_code == 400

    with SessionLocal() as db:
        msgs = db.scalars(
            select(NotifyMessage).where(NotifyMessage.biz == "gov", NotifyMessage.link == f"/s/gov/report/{rid}")
        ).all()
        assert [m.title for m in msgs] == ["你报的事已经受理", "你报的事正在处理", "你报的事已经办结"]


def test_notices_pin_and_new(c, people):
    with SessionLocal() as db:
        old = Notice(kind="notice", title="治理测试旧公告", published=True, created_at=utcnow() - timedelta(days=10))
        hidden = Notice(kind="notice", title="治理测试草稿", published=False)
        act = Notice(kind="activity", title="治理测试活动", published=True, start_at=utcnow() + timedelta(days=1))
        db.add_all([old, hidden, act])
        db.commit()
        old_id, hidden_id = old.id, hidden.id
    h = auth(people, "me")
    rows = c.get("/api/gov/notices", headers=h).json()
    titles = [n["title"] for n in rows]
    assert "治理测试旧公告" in titles and "治理测试草稿" not in titles and "治理测试活动" not in titles
    assert not next(n for n in rows if n["id"] == old_id)["new"]
    assert "治理测试活动" in [n["title"] for n in c.get("/api/gov/notices?kind=activity", headers=h).json()]
    assert c.get(f"/api/gov/notices/{hidden_id}", headers=h).status_code == 404

    g = auth(people, "grid")
    for nid in [n["id"] for n in rows if n["pinned"]]:
        c.delete(f"/api/gov/staff/notices/{nid}/pin", headers=g)
    assert c.post(f"/api/gov/staff/notices/{old_id}/pin", headers=g).status_code == 200
    rows = c.get("/api/gov/notices", headers=h).json()
    assert rows[0]["id"] == old_id and rows[0]["pinned"]
    home = c.get("/api/gov/home", headers=h).json()
    assert home["notices"][0]["id"] == old_id and len(home["notices"]) <= rules.HOME_NOTICES
    c.delete(f"/api/gov/staff/notices/{old_id}/pin", headers=g)


def test_policy_ask(c, people, monkeypatch):
    h = auth(people, "me")
    found = c.get("/api/gov/policy/search", params={"q": "老人 高龄津贴"}, headers=h).json()
    assert found, "演示政策库里应能按关键字找到老人相关的政策"
    code = found[0]["code"]
    assert found[0]["link"] == f"/s/policy/p/{code}"

    REPLIES.append(json.dumps({"answer": f"70 岁可以看看高龄津贴（{code}）。", "codes": [code]}, ensure_ascii=False))
    a = c.post("/api/gov/policy/ask", json={"question": "我家老人 70 岁能领什么补贴"}, headers=h).json()
    assert a["ai"] and code in a["answer"] and a["policies"][0]["code"] == code and a["disclaimer"] == rules.DISCLAIMER

    REPLIES.append("乱回")
    bad = c.post("/api/gov/policy/ask", json={"question": "我家老人 70 岁能领什么补贴"}, headers=h).json()
    assert not bad["ai"] and bad["answer"] == "" and bad["ai_error"] and bad["notice"] == rules.AI_DOWN
    assert bad["policies"], "AI 没答上来也要列出按关键字找到的政策"

    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")
    off = c.post("/api/gov/policy/ask", json={"question": "老人补贴"}, headers=h).json()
    assert off["ai_error"] == router.AI_OFF and off["policies"]
    history = c.get("/api/gov/policy/questions", headers=h).json()
    assert [q["question"] for q in history[:3]] == [
        "老人补贴",
        "我家老人 70 岁能领什么补贴",
        "我家老人 70 岁能领什么补贴",
    ]
    assert c.post("/api/gov/policy/ask", json={"question": " "}, headers=h).status_code == 400


def test_volunteer_signup_hours_and_badges(c, people):
    g = auth(people, "grid")
    start = utcnow() + timedelta(days=2)
    body = {
        "title": "治理测试清扫",
        "kind": "clean",
        "place": "中心花园",
        "start_at": start.isoformat() + "Z",
        "end_at": (start + timedelta(hours=2)).isoformat() + "Z",
        "need": 1,
        "hours": 2,
    }
    v = c.post("/api/gov/staff/volunteer/activities", json=body, headers=g).json()
    assert v["state"] == "open" and v["left"] == 1
    assert c.post("/api/gov/staff/volunteer/activities", json=body | {"kind": "fly"}, headers=g).status_code == 400

    path = f"/api/gov/volunteer/activities/{v['id']}/signup"
    got = c.post(path, headers=auth(people, "me")).json()
    assert got["mine"] and got["signed"] == 1 and got["state"] == "full" and got["can_cancel"]
    assert c.post(path, headers=auth(people, "nb")).status_code == 400  # 报满了
    assert c.delete(path, headers=auth(people, "me")).json()["mine"] is False
    assert c.post(path, headers=auth(people, "nb")).json()["mine"]
    assert c.delete(path, headers=auth(people, "me")).status_code == 404

    soon = c.post(
        "/api/gov/staff/volunteer/activities",
        json=body
        | {
            "start_at": (utcnow() + timedelta(hours=1)).isoformat() + "Z",
            "end_at": (utcnow() + timedelta(hours=3)).isoformat() + "Z",
            "need": 5,
        },
        headers=g,
    ).json()
    soon_path = f"/api/gov/volunteer/activities/{soon['id']}/signup"
    assert c.post(soon_path, headers=auth(people, "me")).json()["can_cancel"] is False
    assert c.delete(soon_path, headers=auth(people, "me")).status_code == 400

    # 参加过 3 次环境清洁（其中一次标了没到，不算）
    with SessionLocal() as db:
        me_id = people["me"][0]
        for k in range(4):
            past = utcnow() - timedelta(days=10 + k)
            pv = GovVolunteer(
                title=f"治理测试旧活动{k}",
                kind="clean",
                place="花园",
                start_at=past,
                end_at=past + timedelta(hours=3),
                need=10,
                hours=3,
            )
            db.add(pv)
            db.flush()
            db.add(GovVolunteerSignup(volunteer_id=pv.id, resident_id=me_id, absent=k == 3))
        db.commit()
    mine = c.get("/api/gov/volunteer/me", headers=auth(people, "me")).json()
    assert mine["hours"] == 9 and mine["times"] == 3
    assert mine["level"]["name"] == "新手志愿者" and mine["level"]["next"] == {
        "name": "一星志愿者",
        "hours": 10,
        "left": 1,
    }
    badges = {b["key"]: b for b in mine["badges"]}
    assert badges["first"]["got"] and badges["clean"]["got"] and not badges["elder"]["got"]
    assert soon["id"] in [u["id"] for u in mine["upcoming"]]
    signups = c.get(f"/api/gov/staff/volunteer/activities/{v['id']}/signups", headers=g).json()
    assert [s["name"] for s in signups] == ["治理李叔"]
    r = c.post(f"/api/gov/staff/volunteer/signups/{signups[0]['id']}/absent", json={"absent": True}, headers=g)
    assert r.json()["absent"] is True


def test_seed_and_backfill(c):
    with SessionLocal() as db:
        assert seed.backfill(db).startswith(("都有了", "补了"))
        assert seed.backfill(db) == "都有了，没补"
    assert set(rules.FLOW) == set(rules.STATUSES)


def test_property_dispatch_and_reply(c, people):
    from workflow_helpers import manager

    headers = manager()
    key = report(c, people, public=False)["id"]
    url = f"/api/gov/staff/reports/{key}"
    target = c.get("/api/gov/staff/handlers", headers=headers).json()[0]["id"]

    def step(action, **data):
        return c.post(url + "/" + action, headers=headers, json=data)

    assert step("accept").status_code == 200
    assert step("process", assignee_id=target).status_code == 200
    assert any(
        r["id"] == key and r["assignee_id"] == target for r in c.get("/api/gov/staff/reports", headers=headers).json()
    )
    assert step("process", note="明天维修").status_code == 200
    assert step("finish", note="已修复").status_code == 200
    row = c.get(f"/api/gov/reports/{key}", headers=auth(people, "me")).json()
    assert row["status"] == "done" and any(e["note"] == "明天维修" for e in row["events"])
    assert "assignee_id" not in row
