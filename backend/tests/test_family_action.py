"""DEV_ONLY: two real resident sessions, synthetic data, real DB transactions; no outside AI calls."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import inspect, text

from app import config, errors
from app.db import SessionLocal, engine
from app.models.houses import Building, House, Resident
from app.routers import family_action as router
from app.rules import family_action as rules
from app.security import create_resident_token
from app.services import family_action as backend
from app.timeutil import CN

API = "/api/family-action"
app = FastAPI()
errors.install(app)
app.include_router(router.action_router)
client = TestClient(app)


def test_registration_requires_both_switches(monkeypatch):
    assert router.DEV_ONLY
    for dev, enabled, expected in [(False, "1", False), (True, None, False), (True, "0", False), (True, "1", True)]:
        monkeypatch.setattr(config, "DEV_MODE", dev)
        if enabled is None:
            monkeypatch.delenv("FAMILY_ACTION_ENABLED", raising=False)
        else:
            monkeypatch.setenv("FAMILY_ACTION_ENABLED", enabled)
        assert bool(router.for_development().routes) is expected


@pytest.fixture
def store(tmp_path, monkeypatch):
    path = tmp_path / "action.sqlite3"
    monkeypatch.setenv("FAMILY_ACTION_DB", str(path))
    monkeypatch.setattr(router, "_calls", {})
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")
    return path


@pytest.fixture
def people(store):
    with SessionLocal() as db:
        building = Building(name="测试" + uuid4().hex)
        a = House(building=building, unit="1", room="001")
        b = House(building=building, unit="2", room="002")
        rows = {
            name: Resident(
                house=b if name == "外户" else a,
                name=name,
                phone="test-" + uuid4().hex[:14],
                relation=relation,
                activated=name != "未激活",
            )
            for name, relation in [
                ("组织者", "业主"),
                ("采购人", "家属"),
                ("备选人", "家属"),
                ("租客", "租户"),
                ("外户", "业主"),
                ("未激活", "家属"),
            ]
        }
        db.add_all(rows.values())
        db.commit()
        db.expunge_all()
        return rows


def auth(person):
    return {"Authorization": "Bearer " + create_resident_token(person.id, person.house_id)}


def when(hours=0):
    return (datetime.now(CN).replace(microsecond=0) + timedelta(hours=hours)).isoformat()


def payload(people):
    return {
        "request_id": uuid4().hex,
        "at": when(72),
        "title": "周末聚餐",
        "people": 4,
        "dishes": ["番茄炒蛋"],
        "shopping": ["西红柿", "鸡蛋"],
        "tasks": [
            {"title": "买菜", "assignee_id": people["采购人"].id, "due": when(69)},
            {"title": "开饭", "assignee_id": people["组织者"].id, "due": when(71)},
        ],
    }


def post(person, body, path=API, expected=200):
    response = client.post(path, headers=auth(person), json=body)
    assert response.status_code == expected, response.text
    return response.json()


def inbox(person):
    response = client.get(API, headers=auth(person))
    assert response.status_code == 200
    assert "no-store" in response.headers["cache-control"]
    return response.json()


def action(person, plan, kind, expected=200, **kwargs):
    body = {"type": kind, "revision": plan["revision"], "request_id": uuid4().hex, **kwargs}
    return post(person, body, f"{API}/{plan['id']}/actions", expected)


def test_accept_shop_finish_confirm_and_replay(people, store):
    owner, buyer = people["组织者"], people["采购人"]
    start = inbox(owner)
    assert not store.exists() and not start["plans"]
    assert start["members"] == [{"id": p.id, "name": p.name} for p in list(people.values())[:3]]
    draft = payload(people)
    plan = post(owner, draft)
    assert plan == post(owner, draft) == inbox(buyer)["plans"][0]
    assert plan["owner_id"] == owner.id
    assert "_binding" not in str(plan) and buyer.phone not in str(plan)
    assert [t["status"] for t in plan["tasks"]] == ["pending", "accepted"]
    post(owner, {**draft, "title": "重复提交不同内容"}, expected=409)
    buy, meal = [t["id"] for t in plan["tasks"]]
    action(owner, plan, "close", 409)
    action(owner, plan, "accept", 403, task_id=buy)
    action(buyer, plan, "purchase", 403, item="西红柿")
    action(buyer, plan, "done", 409, task_id=buy)
    accepted = action(buyer, plan, "accept", task_id=buy)
    action(buyer, plan, "purchase", 409, item="西红柿")
    action(buyer, accepted, "done", 409, task_id=buy)
    action(buyer, accepted, "purchase", 422, item="无该项")
    picked = action(buyer, accepted, "purchase", item="西红柿")
    action(owner, picked, "purchase", 409, item="西红柿")
    bought = action(owner, picked, "purchase", item="鸡蛋")
    finished = action(buyer, bought, "done", task_id=buy)
    action(owner, finished, "reassign", 409, task_id=buy, assignee_id=owner.id)
    ready = action(owner, finished, "done", task_id=meal)
    assert ready["status"] == "ready"
    action(buyer, ready, "close", 403)
    done = action(owner, ready, "close", note="聚餐已办成")
    assert done["status"] == "closed" and done["events"][-1]["note"] == "聚餐已办成"
    assert inbox(buyer)["plans"] == [done] and post(owner, draft) == done
    action(owner, done, "cancel", 409)


def test_decline_move_reassign_old_invite_no_access(people):
    owner, buyer, new = people["组织者"], people["采购人"], people["备选人"]
    plan = post(owner, payload(people))
    tid = plan["tasks"][0]["id"]
    accepted = action(buyer, plan, "accept", task_id=tid)
    declined = action(buyer, accepted, "decline", task_id=tid, note="有课")
    assert declined["tasks"][0]["status"] == "declined"
    action(buyer, declined, "done", 409, task_id=tid)
    renewed = action(owner, declined, "reassign", task_id=tid, assignee_id=buyer.id)
    action(buyer, renewed, "reschedule", 422, task_id=tid)
    change = {
        "revision": renewed["revision"],
        "type": "reschedule",
        "task_id": tid,
        "note": "晚一小时",
        "request_id": uuid4().hex,
    }
    path = f"{API}/{plan['id']}"
    proposed = post(buyer, change, path + "/actions")
    assert proposed["at"] == plan["at"]
    new_time = when(85)
    moved = action(owner, proposed, "move", at=new_time)
    assert moved["at"] == new_time and moved["tasks"][0]["status"] == "pending"
    action(buyer, renewed, "accept", 409, task_id=tid)
    assigned = action(owner, moved, "reassign", task_id=tid, assignee_id=new.id)
    assigned_new = inbox(new)["plans"][0]
    assert assigned["tasks"][0]["note"] == "" and assigned_new["id"] == assigned["id"]
    assert "有课" not in str(assigned_new) and "晚一小时" not in str(assigned_new)
    assert "晚一小时" in str(assigned) and "_binding" not in str(assigned_new)
    assert inbox(buyer)["plans"] == [] and client.get(path, headers=auth(buyer)).status_code == 404
    post(buyer, change, path + "/actions", 404)
    action(buyer, assigned, "accept", 404, task_id=tid)
    cancelled = action(owner, assigned, "cancel")
    assert cancelled["status"] == "cancelled"
    action(new, cancelled, "accept", 409, task_id=tid)


def test_bound_identity_and_same_group_only(people):
    owner, buyer = people["组织者"], people["采购人"]
    assert client.get(API).status_code == 401
    assert client.get(API, headers=auth(people["未激活"])).status_code == 401
    plan = post(owner, payload(people))
    path = f"{API}/{plan['id']}"
    for name in ("租客", "外户", "备选人"):
        assert not inbox(people[name])["plans"]
        assert client.get(path, headers=auth(people[name])).status_code == 404
    for name in ("租客", "外户", "未激活"):
        action(owner, plan, "reassign", 422, task_id=plan["tasks"][0]["id"], assignee_id=people[name].id)
    with SessionLocal() as db:
        account = db.get(Resident, buyer.id)
        account.activated = False
        db.commit()
        assert client.get(path, headers=auth(buyer)).status_code == 401
        assert not inbox(owner)["plans"][0]["tasks"][0]["available"]
        account.activated = True
        account.phone = "replacement"
        db.commit()
        assert client.get(path, headers=auth(buyer)).status_code == 404
        assert not inbox(owner)["plans"][0]["tasks"][0]["available"]
        assert inbox(owner)["plans"][0]["tasks"][0]["assignee_id"] == 0
        account.phone = buyer.phone
        account.relation = "租户"
        db.commit()
        assert client.get(path, headers=auth(buyer)).status_code == 404
        account.relation = "家属"
        db.get(Resident, owner.id).activated = False
        db.commit()
        assert client.get(path, headers=auth(buyer)).status_code == 404


def test_move_keeps_done_purchases_and_reopens_only_unfinished_invites(people):
    owner, buyer, helper = people["组织者"], people["采购人"], people["备选人"]
    draft = payload(people)
    draft["tasks"].insert(1, {"title": "准备餐桌", "assignee_id": helper.id, "due": when(70)})
    plan = post(owner, draft)
    buy, table, _ = [t["id"] for t in plan["tasks"]]
    plan = action(helper, plan, "accept", task_id=table)
    plan = action(buyer, plan, "accept", task_id=buy)
    for item in draft["shopping"]:
        plan = action(buyer, plan, "purchase", item=item)
    plan = action(buyer, plan, "done", task_id=buy)
    moved = action(owner, plan, "move", at=when(96))
    assert moved["tasks"][0] == plan["tasks"][0] and moved["bought"] == plan["bought"]
    assert moved["tasks"][1]["status"] == "pending" and moved["tasks"][1]["due"] != plan["tasks"][1]["due"]
    assert moved["tasks"][2]["status"] == "accepted"
    action(helper, plan, "done", 409, task_id=table)
    action(helper, moved, "done", 409, task_id=table)
    action(helper, moved, "accept", task_id=table)


def test_private_note_and_replacement_before_reassign(people):
    owner, buyer, helper = people["组织者"], people["采购人"], people["备选人"]
    draft = payload(people)
    draft["tasks"][1]["assignee_id"] = helper.id
    plan = post(owner, draft)
    task = plan["tasks"][0]["id"]
    plan = action(buyer, plan, "decline", task_id=task, note="临时有事")
    assert "临时有事" in str(inbox(owner)["plans"]) and "临时有事" not in str(inbox(helper)["plans"])
    with SessionLocal() as db:
        db.get(Resident, buyer.id).activated = False
        db.commit()
    updated = inbox(owner)["plans"][0]
    assert updated["events"][-1]["by"] == 0 and updated["tasks"][0]["assignee_id"] == 0
    assert "临时有事" not in str(inbox(helper)["plans"])
    action(owner, updated, "move", 409, at=when(95))
    replaced = action(owner, updated, "reassign", task_id=task, assignee_id=owner.id)
    assert replaced["tasks"][0]["status"] == "accepted"
    assert action(owner, replaced, "move", at=when(95))["revision"] == plan["revision"] + 2


def test_concurrent_idempotency_and_version(people):
    owner, buyer = people["组织者"], people["采购人"]
    draft = payload(people)
    with ThreadPoolExecutor(max_workers=2) as pool:
        a, b = list(pool.map(lambda _: post(owner, draft), range(2)))
        assert a == b and len(inbox(owner)["plans"]) == 1

        def reply(kind):
            response = client.post(
                f"{API}/{a['id']}/actions",
                headers=auth(buyer),
                json={
                    "type": kind,
                    "revision": a["revision"],
                    "request_id": uuid4().hex,
                    "task_id": a["tasks"][0]["id"],
                },
            )
            return response.status_code

        assert sorted(pool.map(reply, ["accept", "decline"])) == [200, 409]
    assert inbox(owner)["plans"][0]["revision"] == 2


def test_validation_and_expired_not_done(people, monkeypatch):
    owner, buyer = people["组织者"], people["采购人"]
    draft = payload(people)
    for extra in [
        {"at": when(72)[:19]},
        {"at": when(60)},
        {"people": False},
        {"status": "closed"},
        {"title": "   "},
        {"shopping": ["盐", "盐"]},
    ]:
        post(owner, {**draft, **extra}, expected=422)
    draft["tasks"][0]["due"] = when(-1)
    post(owner, draft, expected=422)
    assert inbox(owner)["plans"] == []
    expired = post(owner, payload(people))
    task_id = expired["tasks"][0]["id"]
    action(owner, expired, "move", 422, at=when(1))
    action(owner, expired, "reassign", 422, task_id=task_id, assignee_id=buyer.id, due=when(-1))
    monkeypatch.setattr(backend, "_now", lambda: datetime.fromisoformat(when(70)))
    action(buyer, expired, "accept", 409, task_id=task_id)
    assert inbox(owner)["plans"][0]["status"] == "active"
    action(buyer, expired, "reschedule", task_id=task_id, note="请改明天")


def test_independent_file_and_rollback(people, store, monkeypatch):
    owner = people["组织者"]
    with engine.connect() as db:
        before = db.scalar(text("select version_num from alembic_version"))
    draft = payload(people)
    plan = post(owner, draft)
    assert store.is_file()
    with closing(sqlite3.connect(store)) as sidecar:
        assert sidecar.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert sidecar.execute("PRAGMA user_version").fetchone() == (1,)
        assert sidecar.execute("SELECT COUNT(*) FROM receipt").fetchone() == (1,)
    with engine.connect() as db:
        assert db.scalar(text("select version_num from alembic_version")) == before
        assert not {"dinner", "receipt"}.intersection(inspect(db).get_table_names())
    with monkeypatch.context() as config_override:
        config_override.setenv("FAMILY_ACTION_DB", str(engine.url.database))
        post(owner, draft, expected=503)
        config_override.setenv("FAMILY_ACTION_DB", str(store.with_suffix(".other")))
        assert inbox(owner)["plans"] == []
    assert inbox(owner)["plans"] == [plan]
    with closing(sqlite3.connect(store)) as sidecar:
        sidecar.execute("PRAGMA user_version=99")
    post(owner, draft, expected=503)
    with closing(sqlite3.connect(store)) as sidecar:
        assert sidecar.execute("PRAGMA user_version").fetchone() == (99,)


def test_ai_is_optional_private_stateless_and_does_not_assign(people, store, monkeypatch):
    owner = people["组织者"]
    endpoint = API + "/suggest"
    draft = {"prompt": "明晚五人家宴", "people": 5, "at": when(24)}
    post(owner, draft, endpoint, 503)
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "fake-for-tests")
    proposal = {
        "title": "家宴",
        "at": draft["at"],
        "people": 5,
        "tasks": [{"title": "按清单采购", "due": when(20)}, {"title": "准备开饭", "due": when(23)}],
        "advice": "先确认人数",
    }

    async def complete(messages):
        assert all(
            p.name not in messages[-1]["content"] and p.phone not in messages[-1]["content"] for p in people.values()
        )
        return {"content": json.dumps(proposal)}

    monkeypatch.setattr(router, "_complete", complete)
    result = post(owner, draft, endpoint)
    assert result == {**proposal, "label": router.LABEL_TEXT}
    proposal["tasks"][0]["assignee_id"] = owner.id
    post(owner, draft, endpoint, 502)
    proposal["tasks"] = [{"title": "替换任务", "due": when(23)}]
    adjusted = post(owner, {**draft, "task_title": "按清单采购", "mode": "adjust"}, endpoint)
    assert adjusted["tasks"][0]["title"] == "按清单采购"
    proposal["tasks"][0]["due"] = when(36)
    post(owner, draft, endpoint, 502)

    async def failed(messages):
        raise TimeoutError("provider private data")

    monkeypatch.setattr(router, "_complete", failed)
    for _ in range(rules.AI_BURST - 4):
        assert "provider" not in post(owner, draft, endpoint, 502)["detail"]
    post(owner, draft, endpoint, 429)
    assert not store.exists()
