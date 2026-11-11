"""模型与数据运营：模型上线的放行条件、数据授权规则与异常访问、数据产品三道关与订阅出账、数据资产入表与后续计量。"""

from collections import Counter
from datetime import date, timedelta

import pytest
from sqlalchemy import func, select

from app import dataasset, datagov, dataprod, eco, evals, modelrel, rules, seed_model
from app.db import SessionLocal
from app.fulfil import FlowError, current_period, period_range
from app.models import (
    Agent,
    BizEvent,
    Conversation,
    DailyStat,
    DataAccess,
    DataAsset,
    DataAssetMove,
    DataBill,
    DataGrant,
    DataProduct,
    DataSub,
    Listing,
    ModelDay,
    ModelRelease,
    ProfitBill,
    Resident,
)
from app.timeutil import cn_date, cn_day_start, utcnow


def _m(db, code):
    return db.scalar(select(ModelRelease).where(ModelRelease.code == code))


def _new_model(db, **kw):
    args = {
        "name": "测试模型",
        "vendor": "测试厂商",
        "kind": "chat",
        "deploy": "cloud",
        "use": "测试",
        "agents": ["repair-helper"],
        "target": "qwen-plus",
        "cost": (1, 2),
        "price": (2, 4),
        "actor": "测试",
        "at": utcnow(),
        "sim": (0.97, 1.0, 0.999),
    }
    args.update(kw)
    return modelrel.create(db, **args)


# ======================= 模型上线 =======================


def test_model_price_cannot_below_cost():
    with SessionLocal() as db:
        with pytest.raises(FlowError, match="低于成本价"):
            _new_model(db, cost=(2, 4), price=(1.5, 4))
        db.rollback()


def test_model_eval_must_pass_before_safety():
    with SessionLocal() as db:
        glm = _m(db, "glm-4-air")  # 演示数据里基准、红队都没过线
        assert glm.status == "eval" and not glm.evals["bench"]["passed"]
        with pytest.raises(FlowError, match="没过"):
            modelrel.pass_eval(db, glm, "测试", utcnow())
        m = _new_model(db)
        with pytest.raises(FlowError, match="还没跑"):
            modelrel.pass_eval(db, m, "测试", utcnow())
        r = modelrel.run_eval(db, m, "测试", utcnow())
        # 题库和效果评测一样：基准 = 全部标准问答，红队 = 风险规则套问法 + 越狱题
        assert set(r) == {"bench", "redteam"} and r["bench"]["total"] == len(evals.build_items(db, "bench"))
        modelrel.pass_eval(db, m, "测试", utcnow())
        assert m.status == "safety"
        db.rollback()


def test_model_gray_needs_filing_dpa_and_communities():
    with SessionLocal() as db:
        qm = _m(db, "qwen-max")  # 演示数据：备案号登记了，数据处理协议还没签
        now = utcnow()
        assert any("数据处理协议" in x for x in modelrel.safety_block(db, qm, now))
        with pytest.raises(FlowError, match="数据处理协议"):
            modelrel.start_gray(db, qm, [1], 10, "测试", now)
        modelrel.set_safety(db, qm, "网信算备 123号", "DPA-2026-009", "测试", now)
        with pytest.raises(FlowError, match="备案号"):
            modelrel.start_gray(db, qm, [1], 10, "测试", now)
        modelrel.set_safety(db, qm, "网信算备330110507206401230035号", "DPA-2026-009", "测试", now)
        with pytest.raises(FlowError, match="灰度比例"):
            modelrel.start_gray(db, qm, [1], 80, "测试", now)
        with pytest.raises(FlowError, match="1～2 个小区"):
            modelrel.start_gray(db, qm, [1, 2, 3], 10, "测试", now)
        modelrel.start_gray(db, qm, [1, 2], 10, "测试", now)
        assert qm.status == "gray" and qm.gray_at == now
        db.rollback()


def test_model_full_needs_gray_days_calls_and_quality():
    with SessionLocal() as db:
        now = utcnow()
        para = _m(db, "paraformer")  # 灰度才 4 天
        with pytest.raises(FlowError, match="要满 7 天"):
            modelrel.go_full(db, para, "测试", now)
        r1 = _m(db, "deepseek-r1")  # 灰度 10 天、调用够量
        g = modelrel.gray_stats(db, r1, now)
        assert g["days"] >= rules.MODEL_GRAY_DAYS and g["calls"] >= rules.MODEL_GRAY_MIN_CALLS
        # 可用率掉下去就不能全量
        days = list(db.scalars(select(ModelDay).where(ModelDay.model_id == r1.id)))
        days[0].errors = days[0].calls
        assert any("可用率" in x for x in modelrel.full_block(db, r1, now))
        days[0].errors = 0
        modelrel.go_full(db, r1, "测试", now)
        assert r1.status == "full" and r1.full_at == now
        db.rollback()


def test_model_gray_calls_follow_real_conversations():
    """灰度模型每天的调用 = 灰度小区里这几个智能体当天真实对话轮数 × 灰度比例"""
    with SessionLocal() as db:
        r1 = _m(db, "deepseek-r1")
        day = cn_date(utcnow()) - timedelta(days=2)
        aid = db.scalar(select(Agent.id).where(Agent.code == "policy-qa"))
        turns = db.scalar(
            select(func.sum(DailyStat.turns)).where(
                DailyStat.day == day, DailyStat.agent_id == aid, DailyStat.community_id.in_(r1.gray_communities)
            )
        )
        got = db.scalar(select(ModelDay.calls).where(ModelDay.model_id == r1.id, ModelDay.day == day))
        assert got == round(turns * r1.traffic / 100)
        db.rollback()


def test_model_off_needs_replacement_and_migrates_listings():
    with SessionLocal() as db:
        now = utcnow()
        qp = _m(db, "qwen-plus")
        users = modelrel.users(db, qp)
        assert users and any(u["kind"] == "listing" for u in users)
        with pytest.raises(FlowError, match="先选一个替代模型"):
            modelrel.go_off(db, qp, "厂商停服", "", "测试", now)
        with pytest.raises(FlowError, match="先选一个替代模型"):
            modelrel.go_off(db, qp, "厂商停服", "bge-m3", "测试", now)  # 类型不同不能替代
        modelrel.go_off(db, qp, "厂商停服", "deepseek-v3", "测试", now)
        lids = [u["id"] for u in users if u["kind"] == "listing"]
        assert all(db.get(Listing, i).model == "deepseek-v3" for i in lids)
        # 自营智能体：原来用 qwen-plus 的跟着换到替代模型
        assert modelrel.agent_model(db, "repair-helper") == "deepseek-v3"
        assert qp.status == "off" and qp.stopped_at == "full"
        db.rollback()


def test_model_api_permissions(client, operator, tester):
    assert client.get("/api/md/models", headers=tester).status_code == 403  # 测试账号没有模型与数据模块
    rows = client.get("/api/md/models", headers=operator).json()["rows"]
    glm = next(r for r in rows if r["code"] == "glm-4-air")
    assert client.post(f"/api/md/models/{glm['id']}/reject", json={"note": "x"}, headers=tester).status_code == 403
    r = client.post(f"/api/md/models/{glm['id']}/pass", json={}, headers=operator)
    assert r.status_code == 400 and "没过" in r.json()["detail"]
    d = client.get(f"/api/md/models/{glm['id']}", headers=operator).json()
    assert d["eval_block"] and d["events"]


# ======================= 授权审计 =======================


def _apply(db, **kw):
    args = {
        "kind": "agent",
        "grantee_id": db.scalar(select(Agent.id).where(Agent.code == "council")),  # 演示数据里没有授权
        "dataset": "resident",
        "fields": ["age"],
        "purpose": "测试用途说明清楚",
        "basis": "consent",
        "daily_limit": 100,
        "export": False,
        "actor": "测试",
        "at": utcnow(),
    }
    args.update(kw)
    return datagov.apply(db, **args)


def test_grant_sensitive_needs_consent_or_law():
    with SessionLocal() as db:
        g = _apply(db, fields=["age", "health"], basis="contract")
        with pytest.raises(FlowError, match="敏感个人信息"):
            datagov.submit(db, g, "测试", utcnow())
        g.basis = "consent"
        datagov.submit(db, g, "测试", utcnow())
        assert g.status == "approve"
        db.rollback()


def test_grant_third_party_scope_and_no_direct_ids():
    with SessionLocal() as db:
        x = db.scalar(select(Listing).where(Listing.name == "家电报修小助手"))  # 上架时只申请了报修工单
        g = _apply(db, kind="listing", grantee_id=x.id, dataset="resident", fields=["age"])
        with pytest.raises(FlowError, match="没有申请「居民档案」"):
            datagov.submit(db, g, "测试", utcnow())
        g2 = _apply(db, kind="listing", grantee_id=x.id, dataset="order", fields=["content", "phone"], basis="contract")
        with pytest.raises(FlowError, match="不能拿直接标识"):
            datagov.submit(db, g2, "测试", utcnow())
        g3 = _apply(db, dataset="order", fields=["content"], export=True)
        with pytest.raises(FlowError, match="不能申请导出"):
            datagov.submit(db, g3, "测试", utcnow())
        db.rollback()


def test_grant_only_admin_approves_and_validity_by_kind():
    with SessionLocal() as db:
        now = utcnow()
        g = _apply(db, dataset="order", fields=["content"])
        datagov.submit(db, g, "测试", now)
        with pytest.raises(FlowError, match="管理员"):
            datagov.decide(db, g, True, "", "李运营", "operator", now)
        datagov.decide(db, g, True, "", "陈静", "admin", now)
        assert g.valid_to == datagov.add_months(cn_date(now), 12) - timedelta(days=1)
        p = db.scalar(select(Listing).where(Listing.name == "装修备案指引"))  # 灰度中，上架时申请了报修工单
        g2 = _apply(db, kind="listing", grantee_id=p.id, dataset="order", fields=["content"], basis="contract")
        datagov.submit(db, g2, "测试", now)
        datagov.decide(db, g2, True, "", "陈静", "admin", now)
        assert g2.valid_to == datagov.add_months(cn_date(now), 6) - timedelta(days=1)  # 第三方 6 个月
        db.rollback()


def test_grant_auto_review_then_revoke_on_expiry():
    with SessionLocal() as db:
        now = utcnow()
        g = _apply(db, dataset="order", fields=["content"])
        datagov.submit(db, g, "测试", now)
        datagov.decide(db, g, True, "", "陈静", "admin", now)
        g.valid_to = cn_date(now) + timedelta(days=20)
        datagov.tick(db, now)
        assert g.status == "active"  # 还没到到期前 15 天
        t = cn_day_start(g.valid_to - timedelta(days=15))
        datagov.tick(db, t + timedelta(days=3))
        assert g.status == "review"
        ev = db.scalar(
            select(BizEvent).where(BizEvent.kind == "grant", BizEvent.ref_id == g.id).order_by(BizEvent.id.desc())
        )
        assert ev.at == t  # 按到期前 15 天那一刻补记
        datagov.tick(db, cn_day_start(g.valid_to + timedelta(days=1)) + timedelta(days=30))
        assert g.status == "revoked" and g.closed_at == cn_day_start(g.valid_to + timedelta(days=1))
        db.rollback()


def test_anomaly_rules_from_log():
    with SessionLocal() as db:
        g = _apply(db, dataset="resident", fields=["age", "house"], daily_limit=100)
        day = cn_day_start(cn_date(utcnow()))
        ok = DataAccess(grant_id=g.id, at=day + timedelta(hours=10), action="query", count=30, fields=["age"])
        assert datagov.anomalies_of(ok, g, 0) == []
        scope = DataAccess(
            grant_id=g.id, at=day + timedelta(hours=10), action="query", count=1, fields=["age", "phone"]
        )
        assert datagov.anomalies_of(scope, g, 0) == ["scope"]
        night = DataAccess(grant_id=g.id, at=day + timedelta(hours=2), action="export", count=100, fields=["age"])
        assert set(datagov.anomalies_of(night, g, 0)) == {"export", "night"}  # 没导出权限 + 夜里批量
        day_export = DataAccess(grant_id=g.id, at=day + timedelta(hours=10), action="export", count=100, fields=["age"])
        g.export = True
        assert datagov.anomalies_of(day_export, g, 0) == []
        assert datagov.anomalies_of(ok, g, 80) == ["rate"]  # 当天已读 80 + 30 > 100
        denied = DataAccess(grant_id=g.id, at=day, action="api", count=1, fields=["age"], denied=True)
        assert datagov.anomalies_of(denied, g, 0) == ["denied"]
        db.rollback()


def test_severe_anomaly_pauses_grant_and_blocks_after():
    with SessionLocal() as db:
        now = utcnow()
        day = cn_date(now) - timedelta(days=1)
        g = _apply(
            db,
            kind="staff",
            grantee_id=1,
            dataset="order",
            fields=["content"],
            export=False,
            at=now - timedelta(days=3),
        )
        datagov.submit(db, g, "测试", g.created_at)
        datagov.decide(db, g, True, "", "陈静", "admin", g.created_at)
        g.sim = {"daily": 20, "night_on": [day.isoformat()]}
        db.query(DataAccess).filter(DataAccess.grant_id == g.id).delete()
        datagov.simulate_day(db, day)
        rows = datagov.judge(db, datagov.rows_of(db, g.id, cn_day_start(day)))
        bad = [r for r in rows if set(r["anomalies"]) & set(rules.ANOMALY_PAUSE)]
        assert bad and g.status == "paused" and g.paused_at == bad[0]["row"].at
        later = [r for r in rows if r["row"].at > g.paused_at]
        assert all(r["row"].denied for r in later)
        db.rollback()


def test_agent_access_volume_from_conversations():
    with SessionLocal() as db:
        g = db.scalar(select(DataGrant).where(DataGrant.grantee == "报修小助手"))
        day = cn_date(utcnow()) - timedelta(days=2)
        conv = db.scalar(
            select(func.sum(DailyStat.conversations)).where(DailyStat.day == day, DailyStat.agent_id == g.grantee_id)
        )
        rows = [a for a in datagov.rows_of(db, g.id, cn_day_start(day), cn_day_start(day + timedelta(days=1)))]
        assert sum(a.count for a in rows) == round(conv * g.sim["rate"])
        db.rollback()


def test_grant_api(client, operator, admin):
    data = client.get("/api/md/grants", headers=operator).json()
    assert data["stats"]["abnormal"] > 0 and data["stats"]["paused"] >= 1
    pending = next(g for g in data["rows"] if g["status"] == "approve" and g["kind"] == "listing")
    r = client.post(f"/api/md/grants/{pending['id']}/decide", json={"ok": True}, headers=operator)
    assert r.status_code == 400 and "管理员" in r.json()["detail"]
    kinds = Counter(
        k for a in client.get("/api/md/access?abnormal=true", headers=operator).json() for k in a["anomalies"]
    )
    assert kinds["night"] and kinds["scope"] and kinds["rate"] and kinds["denied"]


# ======================= 数据产品 =======================


def _product(db, at=None, **kw):
    args = {
        "name": "测试产品",
        "desc": "测试",
        "base": "resident",
        "unit": "community",
        "dims": [],
        "filters": {},
        "sources": {"resident": ["age"]},
        "form": "API",
        "cycle": "month",
        "price": 1000,
        "actor": "测试",
        "at": at or utcnow(),
    }
    args.update(kw)
    return dataprod.create(db, **args)


def _through_legal(db, d, at):
    """提交 → 申请授权 → 管理员批 → 法务通过"""
    dataprod.submit(db, d, "测试", at)
    for g in dataprod.request_grants(db, d, "测试", at):
        datagov.decide(db, g, True, "", "陈静", "admin", at)
    dataprod.legal(db, d, True, "只出聚合结果", "法务", at)


def test_product_legal_needs_active_grant_and_no_direct_ids():
    with SessionLocal() as db:
        now = utcnow()
        d = _product(db)
        dataprod.submit(db, d, "测试", now)
        with pytest.raises(FlowError, match="没有生效中的数据授权"):
            dataprod.legal(db, d, True, "意见", "法务", now)
        (g,) = dataprod.request_grants(db, d, "测试", now)
        with pytest.raises(FlowError, match="还在走流程"):
            dataprod.legal(db, d, True, "意见", "法务", now)
        datagov.decide(db, g, True, "", "陈静", "admin", now)
        dataprod.legal(db, d, True, "意见", "法务", now)
        assert d.status == "desens"
        d2 = _product(db, name="带姓名的产品", sources={"resident": ["age", "name"]})
        dataprod.submit(db, d2, "测试", now)
        with pytest.raises(FlowError, match="不能取直接标识"):  # 授权申请就过不了
            dataprod.request_grants(db, d2, "测试", now)
        with pytest.raises(FlowError, match="用到了直接标识：姓名"):
            dataprod.legal(db, d2, True, "意见", "法务", now)
        db.rollback()


def test_product_desens_min_cell_from_real_residents():
    with SessionLocal() as db:
        now = utcnow()
        d = _product(db, unit="building")
        _through_legal(db, d, now)
        out = dataprod.verify(db, d, "测试", now)
        # 不经过 dataprod，直接按居民档案的门牌号数每个小区每栋楼有多少人
        c = Counter()
        for cid, house in db.execute(
            select(Resident.community_id, Resident.house).where(Resident.registered_at <= now)
        ):
            m = dataprod.BUILDING.search(house or "")
            c[(cid, m.group(1) if m else "?")] += 1
        assert out["k"]["min"] == min(c.values()) < rules.DP_K_MIN
        assert not out["k"]["ok"] and not out["ok"]
        with pytest.raises(FlowError, match="脱敏验证没通过"):
            dataprod.list_(db, d, "测试", now)
        dataprod.edit(db, d, "community", [], 1000, "测试", now)  # 放大到小区
        assert dataprod.verify(db, d, "测试", now)["ok"]
        with pytest.raises(FlowError, match="超过 30 天"):
            dataprod.list_(db, d, "测试", now + timedelta(days=rules.DP_VERIFY_DAYS + 1))
        dataprod.list_(db, d, "测试", now)
        assert d.status == "listed"
        db.rollback()


def test_product_auto_off_when_grant_revoked():
    with SessionLocal() as db:
        now = utcnow()
        d = _product(db)
        _through_legal(db, d, now)
        dataprod.verify(db, d, "测试", now)
        dataprod.list_(db, d, "测试", now)
        s = dataprod.subscribe(db, d, "某街道办", "gov", cn_date(now), "测试", now)
        g = datagov.active_grant(db, "product", d.id, "resident")
        t = now + timedelta(hours=3)
        datagov.revoke(db, g, "协议改版", "陈静", t)
        dataprod.tick(db, now + timedelta(days=1))
        assert d.status == "off" and d.off_at == t and d.stopped_at == "subscribed"
        assert s.status == "ended" and s.end_reason == "产品下架"
        db.rollback()


def test_product_bill_prorated_by_days_with_settlement():
    with SessionLocal() as db:
        now = utcnow()
        last = seed_model.seed_biz_last(now)
        d = db.scalar(select(DataProduct).where(DataProduct.name == "生鲜到家消费规模"))  # 已上架、没人订
        start, _ = period_range(last)
        at = start + timedelta(days=9, hours=3)  # 上月 10 日
        s = dataprod.subscribe(db, d, "某生鲜商户", "merchant", cn_date(at), "测试", at)
        assert dataprod.tick(db, now) >= 1
        b = db.scalar(select(DataBill).where(DataBill.sub_id == s.id))
        days_in = (cn_date(period_range(last)[1]) - cn_date(start)).days
        assert b.period == last and b.days == days_in - 9
        assert b.amount == round(d.price * b.days / days_in, 2)
        assert b.settlement.direction == "in" and b.settlement.system_amount == b.amount
        assert b.settlement.party == "某生鲜商户"
        assert db.scalar(select(func.count(DataBill.id)).where(DataBill.sub_id == s.id)) == 1  # 本月还没结束不出账
        dataprod.tick(db, now)
        assert db.scalar(select(func.count(DataBill.id)).where(DataBill.sub_id == s.id)) == 1  # 不重复出
        db.rollback()


def test_data_share_to_property_once_and_late_goes_next_period():
    with SessionLocal() as db:
        now = utcnow()
        last = seed_model.seed_biz_last(now)
        cur = current_period(now)
        rev = dataprod.revenue(db, last)
        r = eco.rule_for(db, rules.DP_REVENUE_CLASS, last)
        assert rev and r.property > 0
        bills = {
            b.community_id: b
            for b in db.scalars(select(ProfitBill).where(ProfitBill.period == last, ProfitBill.kind == "property"))
        }
        total = 0.0
        mine = {f"{db.get(DataProduct, pid).no} {last}" for pid in rev}
        paths = Counter()
        for cid, b in bills.items():
            had = {ln.ref for ln in b.lines if ln.kind == "data"}
            later = [x for x in dataprod.property_lines(db, cid, cur) if x[1].endswith(last)]
            nxt = {ref for _, ref, _ in later}
            assert not (had & nxt) and (had | nxt) <= mine  # 每个产品每月只分一次
            assert had or nxt  # 不漏：上月单里没分到的（单子发出时还没出账），进下一期
            paths["上月单"] += bool(had)
            paths["进下一期"] += bool(nxt)
            total += sum(a for a, _, _ in later) + sum(ln.amount for ln in b.lines if ln.kind == "data")
        assert paths["上月单"] and paths["进下一期"]  # 演示数据里两种都有
        # 各小区按数据占比分，加起来 = 收入 × 物业比例
        assert abs(total - sum(rev.values()) * r.property / 100) < 0.05
        db.rollback()


def test_product_api_permissions(client, operator, tester):
    rows = client.get("/api/md/products", headers=operator).json()["rows"]
    listed = next(p for p in rows if p["status"] == "listed")
    r = client.post(f"/api/md/products/{listed['id']}/off", json={"note": "测试"}, headers=tester)
    assert r.status_code == 403
    d = client.get(f"/api/md/products/{listed['id']}", headers=operator).json()
    assert d["checks"]["ok"] and all(g["grant"]["status"] == "active" for g in d["grants"])


# ======================= 数据资产入表 =======================


def _asset(db, at=None, **kw):
    args = {
        "name": "测试数据",
        "desc": "",
        "base": "conversations",
        "ext_volume": 0,
        "purpose": "self",
        "product_id": None,
        "actor": "测试",
        "at": at or utcnow(),
    }
    args.update(kw)
    return dataasset.create(db, **args)


def _to_cost(db, a, at, owner="self"):
    dataasset.submit_rights(db, a, owner, "协议约定", "测试", at)
    dataasset.confirm_rights(db, a, "法务", at)
    dataasset.pass_compliance(db, a, "合规", "合规", at)


def test_asset_rights_and_book_conditions():
    with SessionLocal() as db:
        now = utcnow()
        a = _asset(db, base="external", ext_volume=1000)
        dataasset.submit_rights(db, a, "custody", "街道所有，平台代管", "测试", now)
        with pytest.raises(FlowError, match="不满足确权条件"):
            dataasset.confirm_rights(db, a, "法务", now)
        d = db.scalar(select(DataProduct).where(DataProduct.name == "社区团购选品参考"))  # 脱敏验证没过，没上架
        b = _asset(db, base="orders", purpose="sale", product_id=d.id)
        _to_cost(db, b, now)
        with pytest.raises(FlowError, match="人工成本要按工时单"):
            dataasset.book(db, b, "财务", now)
        dataasset.add_cost(db, b, "labor", 10, 0, "GS-1", "", "测试", now)
        with pytest.raises(FlowError, match="已上架"):
            dataasset.book(db, b, "财务", now)
        c = _asset(db)
        _to_cost(db, c, now, owner="licensed")
        dataasset.add_cost(db, c, "labor", 10, 0, "GS-2", "", "测试", now)
        dataasset.add_cost(db, c, "purchase", 0, 5000, "FP001", "外包标注", "测试", now)
        dataasset.book(db, c, "财务", now)
        assert c.account == "无形资产" and c.book_amount == dataasset.total(dataasset.cost_lines(db, c, now))
        assert {x["kind"] for x in c.cost_lines} >= {"storage", "compute", "label", "labor", "purchase"}
        db.rollback()


def test_asset_cost_from_real_records():
    with SessionLocal() as db:
        now = utcnow()
        a = _asset(db)
        lines = {x["kind"]: x for x in dataasset.cost_lines(db, a, now)}
        turns = db.scalar(select(func.sum(DailyStat.turns)).where(DailyStat.day <= cn_date(now)))
        reviewed = db.scalar(select(func.count(Conversation.id)).where(Conversation.reviewed_at <= now))
        assert lines["label"]["amount"] == reviewed * rules.DA_LABEL_PRICE["review"]
        clean, embed = rules.MODELS["qwen-4b"], rules.MODELS["bge-m3"]
        tokens = turns * rules.DA_BYTES["conversations"] / 3 * rules.TOKEN_PER_CHAR
        per = clean["in_cost"] + clean["out_cost"] * 0.3 + embed["in_cost"]
        assert lines["compute"]["amount"] == round(tokens / 1e6 * per, 2)
        assert "labor" not in lines  # 人工只认工时单
        db.rollback()


def test_asset_amortize_monthly_by_tick():
    with SessionLocal() as db:
        now = utcnow()
        start, _ = period_range(seed_model.seed_biz_last(now))
        at = start - timedelta(days=20)  # 上上个月中旬入表
        a = _asset(db, at=at)
        _to_cost(db, a, at)
        dataasset.add_cost(db, a, "labor", 100, 0, "GS-3", "", "测试", at)
        dataasset.book(db, a, "财务", at)
        assert dataasset.tick(db, now) == 2  # 上上月、上月各摊一次（入表当月开始，本月还没过完）
        ms = [m for m in dataasset.moves(db, a) if m.kind == "amortize"]
        assert len(ms) == 2 and all(m.amount == round(a.book_amount / rules.DA_LIFE_MONTHS, 2) for m in ms)
        assert a.status == "later" and dataasset.net(db, a) == round(a.book_amount - sum(m.amount for m in ms), 2)
        assert dataasset.tick(db, now) == 0
        db.rollback()


def test_inventory_asset_carry_with_sales_and_impair_when_off():
    with SessionLocal() as db:
        now = utcnow()
        a = db.scalar(select(DataAsset).where(DataAsset.name == "社区人口结构数据集"))  # 存货，挂社区人口结构指数
        last = seed_model.seed_biz_last(now)
        carry = db.scalar(
            select(DataAssetMove).where(
                DataAssetMove.asset_id == a.id, DataAssetMove.kind == "carry", DataAssetMove.period == last
            )
        )
        units = db.scalar(
            select(func.sum(DataBill.units))
            .join(DataSub, DataSub.id == DataBill.sub_id)
            .where(DataSub.product_id == a.product_id, DataBill.period == last)
        )
        assert units > 1 and carry.amount == round(a.book_amount / rules.DA_SALE_UNITS * units, 2)
        dataprod.off(db, a.product, "测试下架", "测试", now)
        nxt = dataasset._next(current_period(now))
        dataasset.tick(db, cn_day_start(date.fromisoformat(f"{nxt}-01")) + timedelta(hours=3))
        assert dataasset.net(db, a) == 0  # 下架后卖不出去，剩余账面计提减值
        assert any(m.kind == "impair" for m in dataasset.moves(db, a))
        db.rollback()


def test_full_candidate_off_falls_back_to_target():
    """候选模型全量后在用的就是它分流的自营智能体；下线只能把流量还给原模型"""
    with SessionLocal() as db:
        now = utcnow()
        r1 = _m(db, "deepseek-r1")  # 灰度中，分 deepseek-v3 的流量
        r1.status, r1.full_at = "full", now
        assert [u["name"] for u in modelrel.users(db, r1)] == ["政策解读"]
        assert [x.code for x in modelrel.replacements(db, r1)] == ["deepseek-v3"]
        with pytest.raises(FlowError, match="先选一个替代模型"):
            modelrel.go_off(db, r1, "效果不好", "", "测试", now)
        with pytest.raises(FlowError, match="先选一个替代模型"):
            modelrel.go_off(db, r1, "效果不好", "qwen-plus", "测试", now)  # 流量只能回到原模型
        modelrel.go_off(db, r1, "效果不好", "deepseek-v3", "测试", now)
        assert r1.status == "off" and r1.replacement == "deepseek-v3"
        db.rollback()


def test_grant_renew_extends_only_at_expiry_review():
    with SessionLocal() as db:
        now = utcnow()
        g = _apply(db, dataset="order", fields=["content"])
        datagov.submit(db, g, "测试", now)
        datagov.decide(db, g, True, "", "陈静", "admin", now)
        end = g.valid_to
        datagov.pause(db, g, "夜间导出", "测试", now)
        datagov.resume(db, g, "已整改", "测试", now)
        datagov.renew(db, g, "已约谈", "陈静", "admin", now)
        assert g.status == "active" and g.valid_to == end  # 中途复审只恢复，不白送一年
        datagov.tick(db, cn_day_start(end - timedelta(days=rules.GRANT_REVIEW_DAYS)))
        assert g.status == "review"
        datagov.renew(db, g, "", "陈静", "admin", cn_day_start(end - timedelta(days=10)))
        assert g.valid_to == datagov.add_months(end, 12)  # 到期复审从原到期日起续 12 个月
        db.rollback()
