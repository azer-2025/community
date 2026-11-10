"""智能体生态：开发者认证 / 冻结、上架自动检测 / 灰度 / 上架、分成规则版本、开发者分润。"""

from datetime import timedelta

import pytest
from sqlalchemy import select

from app import eco, money
from app.db import SessionLocal
from app.fulfil import FlowError, period_range
from app.models import Developer, Listing, ProfitBill, RevenueRule
from app.timeutil import utcnow

GOOD = [
    {"q": "怎么报名", "a": "在小程序活动页报名。"},
    {"q": "几点开始", "a": "周六上午 9 点。"},
    {"q": "要带什么", "a": "带上身份证就行。"},
]


def _dev(db, name):
    return db.scalar(select(Developer).where(Developer.name == name))


def _submit(db, d, at, **kw):
    args = dict(
        name="测试助手",
        category="社区治理",
        roles=["resident"],
        pricing="free",
        price=0,
        perms=["kb", "activity"],
        prompt="你是社区助手",
        samples=GOOD,
        eval_score=90,
        model="qwen-plus",
        at=at,
    )
    return eco.submit(db, d, **{**args, **kw})


def test_developer_onboarding_and_cert_check():
    with SessionLocal() as db:
        now = utcnow()
        d = eco.register(db, "测试开发者", "company", "王工", "13900000000", "测试", now)
        with pytest.raises(FlowError, match="签了开发者协议"):
            _submit(db, d, now)
        eco.submit_cert(db, d, "123", now)
        with pytest.raises(FlowError, match="18 位"):
            eco.review(db, d, True, "", "测试", now)
        eco.review(db, d, False, "信用代码不对", "测试", now)
        assert d.stage == "register" and d.rejected
        eco.submit_cert(db, d, "91420105MA4K2X7Q3B", now)
        eco.review(db, d, True, "", "测试", now)
        acc = eco.sign(db, d, now)
        assert d.stage == "ready" and acc.plan == "payg"
        assert _submit(db, d, now).status == "submit"
        db.rollback()


def test_scan_rejects_privacy_and_overreach_and_deducts_credit():
    with SessionLocal() as db:
        now = utcnow()
        d = _dev(db, "林晓雨")
        before = eco.credit(d, now)
        bad = [*GOOD[:2], {"q": "联系谁", "a": "打 13907150211 找王先生"}]
        x = _submit(db, d, now, name="越权助手", perms=["kb", "profile"], samples=bad)
        assert not eco.scan(db, x, now)
        assert x.status == "rejected" and "隐私" in x.opinion and "权限" in x.opinion
        assert eco.credit(d, now) == before - 10
        fixed = eco.resubmit(db, x, now + timedelta(hours=1))
        assert x.version == "v1.1" and fixed and "profile" not in x.perms
        assert eco.scan(db, x, now + timedelta(hours=1)) and x.status == "review"
        # 敏感问题直接回答了 → 不通过；评测分低于 80 只是警告，审核要写理由
        y = _submit(db, d, now, name="敏感助手", samples=[*GOOD[:2], {"q": "拆迁补偿多少", "a": "每平米 2 万"}])
        assert not eco.scan(db, y, now) and "敏感" in y.opinion
        z = _submit(db, d, now, name="低分助手", eval_score=75)
        assert eco.scan(db, z, now) and z.status == "review"
        with pytest.raises(FlowError, match="警告"):
            eco.approve(db, z, [1], "", "测试", now)
        db.rollback()


def test_gray_needs_days_calls_and_low_bad_rate():
    with SessionLocal() as db:
        now = utcnow()
        ready = db.scalar(select(Listing).where(Listing.name == "停车位共享"))
        bad = db.scalar(select(Listing).where(Listing.name == "装修备案指引"))
        young = db.scalar(select(Listing).where(Listing.name == "社区活动报名"))
        assert eco.gray_eval(db, ready, now)["ok"]
        with pytest.raises(FlowError, match="差评率"):
            eco.go_live(db, bad, "测试", now)
        with pytest.raises(FlowError, match="满 7 天"):
            eco.go_live(db, young, "测试", now)
        eco.go_live(db, ready, "测试", now)
        assert ready.status == "live" and len(eco.serving_communities(db, ready)) > 2
        db.rollback()


def test_freeze_pauses_listings_and_holds_developer_bill():
    with SessionLocal() as db:
        now = utcnow()
        frozen = _dev(db, "武汉晴川数据服务有限公司")
        assert frozen.frozen and all(eco.paused(x) for x in frozen.listings if x.status == "live")
        assert eco.serving_communities(db, frozen.listings[0]) == []
        with pytest.raises(FlowError, match="管理员"):
            eco.unfreeze(db, frozen, "已整改", "运营", "operator", now)
        d = _dev(db, "楚天数智信息技术有限公司")
        b = db.scalar(select(ProfitBill).where(ProfitBill.developer_id == d.id, ProfitBill.status == "calc"))
        if b is None:  # 演示数据里已经发出的，退回待发起再试
            b = db.scalar(select(ProfitBill).where(ProfitBill.developer_id == d.id))
            b.status = "calc"
        eco.freeze(db, d, "测试冻结", None, "测试", now)
        with pytest.raises(FlowError, match="冻结"):
            money.send_bill(db, b, "测试", now)
        db.rollback()


def test_rule_versions_apply_by_period_and_split_with_tier():
    with SessionLocal() as db:
        now = utcnow()
        old = eco.rule_for(db, "paid", "2026-06")
        cur = eco.rule_for(db, "paid", "2026-10")
        assert old.status == "retired" and cur.status == "effective" and old.dev < cur.dev
        nxt = db.scalar(select(RevenueRule).where(RevenueRule.cls == "paid", RevenueRule.status == "notice"))
        # 公示中的还不算；到了生效账期的 1 日由 tick 生效，旧版本退役（之前的账期仍按旧版本）
        assert eco.rule_for(db, "paid", nxt.effective_from).id == cur.id
        eco.tick(db, period_range(nxt.effective_from)[0])
        assert nxt.status == "effective" and cur.status == "retired"
        assert eco.rule_for(db, "paid", nxt.effective_from).id == nxt.id
        assert eco.rule_for(db, "paid", "2026-10").id == cur.id
        part = eco.split(cur, 10000)
        assert part["dev"] == 10000 * cur.dev / 100 + (10000 - cur.tier_over) * cur.tier_plus / 100
        assert abs(sum(part.values()) - 10000) < 0.01
        with pytest.raises(FlowError, match="100%"):
            eco.draft(db, "paid", {"platform": 50, "dev": 60, "property": 0, "channel": 0}, 0, 0, "x", "测试", now)
        with pytest.raises(FlowError, match="在走流程"):
            eco.draft(db, "data", {"platform": 25, "dev": 70, "property": 5, "channel": 0}, 0, 0, "x", "测试", now)
        # 法务通过后从公示满 15 天后的下一个账期起生效
        r = db.scalar(select(RevenueRule).where(RevenueRule.cls == "data", RevenueRule.status == "legal"))
        eco.legal(db, r, True, "", now)
        assert r.status == "notice" and period_range(r.effective_from)[0] >= now + timedelta(days=14)
        db.rollback()


def test_developer_bill_from_paid_listing_revenue(client, operator, tester):
    with SessionLocal() as db:
        b = db.scalar(select(ProfitBill).where(ProfitBill.party == "武汉知行智能科技有限公司"))
        assert b and b.gross > 0 and "增值付费" in b.rule
        prop = db.scalar(select(ProfitBill).where(ProfitBill.kind == "property"))
        assert any(ln.kind == "agent" for ln in prop.lines)  # 物业也分到小区里付费智能体的钱
    r = client.get("/api/eco/listings", headers=operator).json()
    assert any(x["status"] == "review" for x in r)
    assert client.get("/api/eco/listings", headers=tester).status_code == 200  # 测试账号能看
    lid = next(x["id"] for x in r if x["status"] == "review")
    assert client.post(f"/api/eco/listings/{lid}/reject", json={"note": "x"}, headers=tester).status_code == 403
