"""商家活动（README / docs/rules/shop_activity.md）：店员拟稿、店长发布、取消要原因、按商户和门店隔离。"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.merchant import MerchantUser
from app.models.shop_activity import ShopActivity
from app.models.storage import UPLOAD_DONE, StoredFile
from app.security import create_merchant_token
from app.timeutil import utcnow


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def token_of(phone: str) -> str:
    with SessionLocal() as db:
        user = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
        return create_merchant_token(user.id)


def store_of(phone: str) -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantUser).where(MerchantUser.phone == phone)).merchant.stores[0].id


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def poster(phone: str) -> tuple[int, int]:
    """造两条这个账号在 hys-shop 桶里的文件记录，当活动海报用（不连对象存储）。"""
    with SessionLocal() as db:
        user = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
        ids = []
        for _ in range(2):
            f = StoredFile(
                service="shop",
                key=f"image/webp/{uuid4().hex}.webp",
                filename="poster.webp",
                content_type="image/webp",
                size=10,
                uploader=f"merchant:{user.id}",
                status=UPLOAD_DONE,
                done_at=utcnow(),
            )
            db.add(f)
            db.flush()
            ids.append(f.id)
        db.commit()
    return ids[0], ids[1]


def body(store_id: int, poster_ids: tuple[int, int] | None) -> dict:
    now = datetime.now(UTC)
    return {
        "store_id": store_id,
        "title": "周六亲子烘焙体验",
        "body": "现场做面包，老师带着做。",
        "place": "东门店·二楼",
        "join_mode": "signup",
        "fee_fen": 0,
        "capacity": 20,
        "cancel_rule": "开始前 2 小时可取消",
        "starts_at": (now + timedelta(days=2)).isoformat(),
        "ends_at": (now + timedelta(days=2, hours=2)).isoformat(),
        "signup_deadline": (now + timedelta(days=1)).isoformat(),
        **(dict(poster_id=poster_ids[0], poster_thumb_id=poster_ids[1]) if poster_ids else {}),
    }


def test_clerk_drafts_owner_publishes(c):
    clerk = token_of("13900000102")
    owner = token_of("13900000101")
    store = store_of("13900000101")

    created = c.post("/api/merchant/activities", json=body(store, None), headers=bearer(clerk))
    assert created.status_code == 201, created.text
    activity = created.json()
    assert (activity["status"], activity["phase"]) == ("draft", "draft")
    assert activity["creator"]

    # 店员不能发布，店长要海报才能发布
    r = c.post(f"/api/merchant/activities/{activity['id']}/publish", headers=bearer(clerk))
    assert (r.status_code, r.json()["detail"]) == (403, "只有店长能用这个功能")
    r = c.post(f"/api/merchant/activities/{activity['id']}/publish", headers=bearer(owner))
    assert (r.status_code, r.json()["detail"]) == (400, "先上传活动海报，再发布")

    ids = poster("13900000101")
    edited = c.put(f"/api/merchant/activities/{activity['id']}", json=body(store, ids), headers=bearer(owner))
    assert edited.status_code == 200, edited.text
    published = c.post(f"/api/merchant/activities/{activity['id']}/publish", headers=bearer(owner))
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "published"
    assert published.json()["phase"] == "scheduled"

    listed = c.get("/api/merchant/activities", headers=bearer(clerk)).json()["items"]
    assert any(a["id"] == activity["id"] and a["poster"] for a in listed)

    # 发布后店员不能再改，店长能改
    r = c.put(f"/api/merchant/activities/{activity['id']}", json=body(store, ids), headers=bearer(clerk))
    assert r.status_code == 403
    changed = {**body(store, ids), "title": "周日下午亲子烘焙体验"}
    assert c.put(f"/api/merchant/activities/{activity['id']}", json=changed, headers=bearer(owner)).status_code == 200

    # 取消要原因，取消后不能再发布
    r = c.post(f"/api/merchant/activities/{activity['id']}/cancel", json={"reason": ""}, headers=bearer(owner))
    assert r.status_code == 422
    r = c.post(
        f"/api/merchant/activities/{activity['id']}/cancel", json={"reason": "场地临时检修"}, headers=bearer(owner)
    )
    assert r.status_code == 200, r.text
    assert r.json()["phase_name"] == "已取消"
    r = c.post(f"/api/merchant/activities/{activity['id']}/publish", headers=bearer(owner))
    assert (r.status_code, r.json()["detail"]) == (400, "活动已经取消，不能发布")

    with SessionLocal() as db:
        row = db.get(ShopActivity, activity["id"])
        assert row is not None and row.status == "cancelled"
        assert row.cancel_reason == "场地临时检修"


def test_other_merchant_cannot_see_or_change(c):
    owner = token_of("13900000101")
    other = token_of("13900000201")
    store = store_of("13900000101")
    mine = c.post("/api/merchant/activities", json=body(store, None), headers=bearer(owner)).json()
    r = c.get(f"/api/merchant/activities/{mine['id']}", headers=bearer(other))
    assert (r.status_code, r.json()["detail"]) == (404, "活动不存在")
    r = c.put(f"/api/merchant/activities/{mine['id']}", json=body(store, None), headers=bearer(other))
    assert r.status_code == 404
    ids = [a["id"] for a in c.get("/api/merchant/activities", headers=bearer(other)).json()["items"]]
    assert mine["id"] not in ids
    # 不能拿别家的门店建活动
    r = c.post("/api/merchant/activities", json=body(store, None), headers=bearer(other))
    assert (r.status_code, r.json()["detail"]) == (404, "没有这家门店")


def test_validation(c):
    owner = token_of("13900000101")
    store = store_of("13900000101")
    bad = body(store, None)
    bad["ends_at"] = bad["starts_at"]
    r = c.post("/api/merchant/activities", json=bad, headers=bearer(owner))
    assert (r.status_code, r.json()["detail"]) == (400, "结束时间要晚于开始时间")
    bad = body(store, None)
    bad["join_mode"] = "meeting"
    r = c.post("/api/merchant/activities", json=bad, headers=bearer(owner))
    assert r.status_code == 422
    bad = body(store, None)
    bad["capacity"] = 0
    r = c.post("/api/merchant/activities", json=bad, headers=bearer(owner))
    assert r.status_code == 422
