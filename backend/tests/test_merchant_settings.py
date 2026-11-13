"""技能、通知开关存到中台（docs/rules/merchant.md「技能」「通知」）：店长开关技能，AI 店长不用关掉的；
每个账号开关自己的通知，差评、日报、审核结果的短信按开关发。"""

import pytest
from community_fixtures import fake_storage
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_shop_review_merge import BREAKFAST, OWNER, bill_review, linked, merchant, resident

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.merchant import MerchantLog, MerchantUser
from app.models.notify import NotifyMessage
from app.rules.merchant import NOTIFY, SKILLS

SVC = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}


@pytest.fixture
def c(monkeypatch):
    fake_storage(monkeypatch)
    with TestClient(app) as client_:
        yield client_


def owner_id() -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantUser.id).where(MerchantUser.phone == OWNER))


def clerk_of_breakfast() -> MerchantUser:
    store_id, _ = linked()
    with SessionLocal() as db:
        u = db.scalar(select(MerchantUser).where(MerchantUser.store_id == store_id, MerchantUser.active))
        assert u, "演示数据里早餐铺有店员"
        db.expunge(u)
        return u


def sms_to(phone: str) -> list[NotifyMessage]:
    with SessionLocal() as db:
        return list(
            db.scalars(select(NotifyMessage).where(NotifyMessage.phone == phone, NotifyMessage.channel == "sms"))
        )


def test_defaults_in_me(c):
    me = c.get("/api/merchant/me", headers=merchant(OWNER)).json()
    assert me["merchant"]["skills"] == {k: v[1] for k, v in SKILLS.items()}
    assert me["user"]["notify"] == dict.fromkeys(NOTIFY, True)


def test_skill_off_stops_ai(c):
    h = merchant(OWNER)
    url = f"/api/internal/shop/reviews?merchant_user_id={owner_id()}"
    assert c.get(url, headers=SVC).status_code == 200
    try:
        out = c.put("/api/merchant/skills", json={"reviews": False}, headers=h).json()
        assert out["reviews"] is False and out["marketing"] is True
        assert c.get("/api/merchant/me", headers=h).json()["merchant"]["skills"]["reviews"] is False, "换手机也一样"
        r = c.get(url, headers=SVC)
        assert r.status_code == 403 and "评价助手" in r.json()["detail"]
        # 关了的技能只拦 AI 店长：商户端自己的「点评」照常能看
        assert c.get("/api/merchant/shop/reviews", headers=h).status_code == 200
        with SessionLocal() as db:
            log = db.scalars(select(MerchantLog).where(MerchantLog.action == "skill_edit")).all()[-1]
            assert log.detail == "评价助手关"
        assert c.put("/api/merchant/skills", json={"nope": True}, headers=h).status_code == 400
        clerk = clerk_of_breakfast()
        assert c.put("/api/merchant/skills", json={"reviews": True}, headers=merchant(clerk.phone)).status_code == 403
    finally:
        c.put("/api/merchant/skills", json={"reviews": True}, headers=h)
    assert c.get(url, headers=SVC).status_code == 200


def test_low_review_sms_follows_switches(c):
    clerk = clerk_of_breakfast()
    _, shop_id = linked()
    before_owner, before_clerk = len(sms_to(OWNER)), len(sms_to(clerk.phone))
    bill_review(c, resident(6), shop_id, 2, "包子皮太厚")
    owner_msgs, clerk_msgs = sms_to(OWNER), sms_to(clerk.phone)
    assert len(owner_msgs) == before_owner + 1 and len(clerk_msgs) == before_clerk + 1
    assert (
        BREAKFAST in owner_msgs[-1].body
        and "2 星到店买单" in owner_msgs[-1].body
        and "包子皮太厚" in owner_msgs[-1].body
    )

    # 店员关了差评通知就不发给他；好评不发
    hc = merchant(clerk.phone)
    try:
        assert c.put("/api/merchant/notify", json={"reviews": False}, headers=hc).json()["reviews"] is False
        assert c.put("/api/merchant/notify", json={"x": False}, headers=hc).status_code == 400
        bill_review(c, resident(7), shop_id, 1, "等了很久")
        bill_review(c, resident(8), shop_id, 5, "好吃")
        assert len(sms_to(clerk.phone)) == before_clerk + 1
        assert len(sms_to(OWNER)) == before_owner + 2
    finally:
        c.put("/api/merchant/notify", json={"reviews": True}, headers=hc)


def test_report_sms_follows_switch(c):
    from datetime import timedelta

    from app.models.merchant import Merchant
    from app.models.shop import ShopReport
    from app.services import shop_report
    from app.timeutil import cn_today

    h = merchant(OWNER)
    c.put("/api/merchant/notify", json={"report": False}, headers=h)
    try:
        with SessionLocal() as db:
            m = db.scalar(select(Merchant).join(MerchantUser).where(MerchantUser.phone == OWNER))
            day = cn_today() - timedelta(days=400)  # 早就过了、没推过的日子
            n = len(sms_to(OWNER))
            assert shop_report.push_merchant(db, m, day)
            db.flush()
            assert len(sms_to(OWNER)) == n, "店长关了日报短信：报告照样生成，不发短信"
            db.rollback()
            assert not db.scalar(select(ShopReport.id).where(ShopReport.start_date == day - timedelta(days=1)))
    finally:
        c.put("/api/merchant/notify", json={"report": True}, headers=h)
