"""设备与资产：台账放行条件、激活绑定核对 / 审核、告警时限与升级、误报、派单、资产方分润口径、客服投诉打通。"""

import calendar
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import care, compute, device, growth, money, rules
from app.db import SessionLocal
from app.fulfil import FlowError, period_range
from app.models import AssetProject, BizEvent, Community, Device, DeviceAlarm, ProfitBill, Provider, Resident
from app.timeutil import cn_date, cn_day_start, utcnow


def _project(db, at, owner="o1", types=("door", "smoke", "water", "elder", "camera"), cids=(1,), planned=50, share=0.4):
    p = device.create_project(
        db,
        owner=owner,
        name="测试项目",
        types=list(types),
        communities=list(cids),
        planned=planned,
        share=share,
        years=3,
        actor="测试",
        at=at,
    )
    device.start_debug(db, p, "测试", at)
    for c in rules.ASSET_API_CASES:
        device.pass_case(db, p, c, at)
    device.go_live(db, p, "测试", at)
    return p


def _live(db, p, type_="door", at=None, place="南门"):
    """一台在用的公共区域设备"""
    at = at or utcnow() - timedelta(hours=3)
    d = device.stock_in(db, type_, p.owner, 1, "", "测试", at)[0]
    device.ship(db, d, p, p.communities[0], "测试", at)
    device.install(db, d, place, False, "安装队", "测试", at)
    device.activate(db, d, "测试", at)
    device.heartbeat(db, d, at + timedelta(minutes=5))
    return d


def _resident(db, cid=1, old=None, verified=True):
    stmt = select(Resident).where(Resident.community_id == cid, growth.SIMULATED, Resident.suspect == "")
    stmt = stmt.where(Resident.bound_at.is_not(None)) if verified else stmt.where(Resident.verified_at.is_(None))
    year = cn_date(utcnow()).year
    if old is True:
        stmt = stmt.where(Resident.birth_year <= year - 65)
    elif old is False:
        stmt = stmt.where(Resident.birth_year >= year - 50)
    return db.scalar(stmt.order_by(Resident.id.desc()))


def _household(db, p, type_, house, at):
    d = device.stock_in(db, type_, p.owner, 1, "", "测试", at)[0]
    device.ship(db, d, p, p.communities[0], "测试", at)
    device.install(db, d, house, True, "安装队", "测试", at)
    return d


# ---------------- 台账 ----------------


def test_ship_needs_live_project_matching_owner_type_community_and_room():
    with SessionLocal() as db:
        now = utcnow()
        p = device.create_project(
            db, owner="o1", name="x", types=["door"], communities=[1], planned=1, share=0.4, years=3, actor="t", at=now
        )
        d = device.stock_in(db, "door", "o1", 1, "", "t", now)[0]
        with pytest.raises(FlowError, match="联调通过后"):
            device.ship(db, d, p, 1, "t", now)  # 还在签约
        device.start_debug(db, p, "t", now)
        device.pass_case(db, p, rules.ASSET_API_CASES[0], now)
        with pytest.raises(FlowError, match="没联调通过"):
            device.go_live(db, p, "t", now)
        for c in rules.ASSET_API_CASES[1:]:
            device.pass_case(db, p, c, now)
        device.go_live(db, p, "t", now)
        other = device.stock_in(db, "door", "o3", 1, "", "t", now)[0]
        with pytest.raises(FlowError, match="不能投到"):
            device.ship(db, other, p, 1, "t", now)  # 资产方不对
        smoke = device.stock_in(db, "smoke", "o1", 1, "", "t", now)[0]
        with pytest.raises(FlowError, match="不投烟感"):
            device.ship(db, smoke, p, 1, "t", now)
        with pytest.raises(FlowError, match="不投这个小区"):
            device.ship(db, d, p, 2, "t", now)
        device.ship(db, d, p, 1, "t", now)
        d2 = device.stock_in(db, "door", "o1", 1, "", "t", now)[0]
        with pytest.raises(FlowError, match="到计划台数"):
            device.ship(db, d2, p, 1, "t", now)
        db.rollback()


def test_stock_in_sn_prefix_and_unique():
    with SessionLocal() as db:
        now = utcnow()
        with pytest.raises(FlowError, match="MJ-"):
            device.stock_in(db, "door", "o1", 1, "YG-9999", "t", now)
        with pytest.raises(FlowError, match="已经在台账"):
            device.stock_in(db, "edge", "o4", 1, "EB-0001", "t", now)
        got = device.stock_in(db, "door", "o1", 3, "", "t", now)
        n = [int(d.sn[3:]) for d in got]
        assert n == [n[0], n[0] + 1, n[0] + 2] and got[0].warranty_to.year == cn_date(now).year + 3
        db.rollback()


def test_public_activate_then_heartbeat_to_use_household_needs_binding():
    with SessionLocal() as db:
        now = utcnow() - timedelta(hours=1)
        p = _project(db, now)
        d = device.stock_in(db, "door", "o1", 1, "", "t", now)[0]
        device.ship(db, d, p, 1, "t", now)
        device.install(db, d, "北门", True, "安装队", "t", now)
        assert not d.household  # 门禁只能装公共区域，勾了入户也不算
        device.activate(db, d, "t", now)
        assert d.status == "active"
        device.tick(db, now + timedelta(minutes=rules.DEVICE_HEARTBEAT_MIN))
        assert d.status == "use" and d.used_at == now + timedelta(minutes=rules.DEVICE_HEARTBEAT_MIN)
        h = _household(db, p, "smoke", "1 栋 1 单元 101", now)
        with pytest.raises(FlowError, match="扫码绑定"):
            device.activate(db, h, "t", now)
        db.rollback()


def test_seed_edge_boxes_for_compute_module():
    with SessionLocal() as db:
        boxes = list(db.scalars(select(Device).where(Device.sn.like("EB-000%")).order_by(Device.sn)))[:5]
        assert [b.sn for b in boxes] == [f"EB-000{i}" for i in range(1, 6)]
        for i, b in enumerate(boxes, start=1):
            c = db.get(Community, i)
            assert b.model == "JC-EB4090" and b.owner == "o4" and b.community_id == i and "机房" in b.place
            assert b.status in ("use", "fault") and abs((b.used_at - c.opened_at).days) <= 3


# ---------------- 激活绑定 ----------------


def test_binding_check_rejects_unverified_and_wrong_house():
    with SessionLocal() as db:
        now = utcnow() - timedelta(hours=1)
        p = _project(db, now)
        r = _resident(db)
        d = _household(db, p, "smoke", r.house + "（别家）", now)
        b = device.apply_binding(db, d, r, "self", r.name, now)
        assert device.check(db, b, now + timedelta(minutes=5)) == "rejected" and "对不上" in b.check_note
        u = _resident(db, verified=False)
        d2 = _household(db, p, "smoke", u.house, now)
        b2 = device.apply_binding(db, d2, u, "self", u.name, now)
        assert device.check(db, b2, now) == "rejected" and "实名" in b2.check_note
        db.rollback()


def test_proxy_and_tenant_go_to_review_approve_needs_note_then_activate():
    with SessionLocal() as db:
        now = utcnow() - timedelta(hours=2)
        p = _project(db, now)
        r = _resident(db, old=True)
        d = _household(db, p, "elder", r.house, now)
        with pytest.raises(FlowError, match="紧急联系人"):
            device.apply_binding(db, d, r, "child", "女儿", now, living="alone")
        b = device.apply_binding(db, d, r, "child", "女儿", now, living="alone", contact="13900001111")
        device.tick(db, now + timedelta(minutes=rules.BINDING_CHECK_MIN))  # 5 分钟后系统核对
        assert b.status == "review" and "子女代办" in b.reasons[0] and d.status == "install"
        with pytest.raises(FlowError, match="怎么核实"):
            device.approve(db, b, "", "运营", now + timedelta(hours=1))
        device.approve(db, b, "已电话联系老人本人确认", "运营", now + timedelta(hours=1))
        assert b.status == "active" and d.status == "active"
        assert b.visit_due == now + timedelta(hours=1, days=rules.BINDING_VISIT_DAYS)
        # 本人申请、没有超量：核对通过直接激活
        s = _household(db, p, "water", r.house, now)
        b2 = device.apply_binding(db, s, r, "self", r.name, now)
        assert device.check(db, b2, now + timedelta(minutes=5)) == "active"
        # 一户第 2 台水浸（上限 1 台）转人工审核
        s2 = _household(db, p, "water", r.house, now)
        b3 = device.apply_binding(db, s2, r, "self", r.name, now)
        assert device.check(db, b3, now + timedelta(minutes=5)) == "review" and "一户第 2 台" in b3.reasons[0]
        db.rollback()


def test_elder_terminal_only_for_old_living_alone_or_couple():
    with SessionLocal() as db:
        now = utcnow() - timedelta(hours=1)
        p = _project(db, now)
        young = _resident(db, old=False)
        d = _household(db, p, "elder", young.house, now)
        b = device.apply_binding(db, d, young, "self", young.name, now, living="alone", contact="13900001111")
        assert device.check(db, b, now) == "rejected" and f"{rules.ELDER_TERMINAL_AGE} 岁" in b.check_note
        old = _resident(db, old=True)
        d2 = _household(db, p, "elder", old.house, now)
        b2 = device.apply_binding(db, d2, old, "self", old.name, now, living="family", contact="13900001111")
        assert device.check(db, b2, now) == "rejected" and "独居 / 空巢" in b2.check_note
        db.rollback()


def test_unbind_needs_alarms_closed_and_recycle_returns_to_stock():
    with SessionLocal() as db:
        now = utcnow() - timedelta(hours=3)
        p = _project(db, now)
        r = _resident(db)
        d = _household(db, p, "smoke", r.house, now)
        b = device.apply_binding(db, d, r, "self", r.name, now)
        device.check(db, b, now)
        device.heartbeat(db, d, now + timedelta(minutes=5))
        a = device.open_alarm(db, d, "battery", now + timedelta(minutes=30))
        with pytest.raises(FlowError, match="告警"):
            device.unbind(db, b, "搬走了", True, "运营", now + timedelta(hours=1))
        device.ack(db, a, "运营", now + timedelta(hours=1))
        device.remote_fix(db, a, "换了电池", "运营", now + timedelta(hours=1))
        device.close(db, a, "", "运营", now + timedelta(hours=1), admin=False)
        device.unbind(db, b, "搬走了", True, "运营", now + timedelta(hours=2))
        assert d.status == "stock" and d.project_id is None and b.status == "unbound"
        db.rollback()


# ---------------- 运维监控 ----------------


def test_down_alarm_sets_fault_merges_repeats_and_recovers_to_use():
    with SessionLocal() as db:
        now = utcnow() - timedelta(hours=2)
        p = _project(db, now - timedelta(hours=1))
        d = _live(db, p, at=now - timedelta(hours=1))
        a = device.open_alarm(db, d, "offline", now)
        assert d.status == "fault" and a.level == "urgent"  # 门禁离线：进不去门，紧急
        assert device.open_alarm(db, d, "offline", now + timedelta(minutes=3)) is a and a.repeats == 1
        with pytest.raises(FlowError, match="不能判误报"):
            device.false_alarm(db, a, "x", "运营", now)  # 离线是真断了
        device.ack(db, a, "值班", now + timedelta(minutes=5))
        device.remote_fix(db, a, "远程重启", "值班", now + timedelta(minutes=30))
        assert a.status == "recover" and d.status == "use"
        db.rollback()


def test_timeouts_escalate_at_due_time_and_need_admin_to_close():
    with SessionLocal() as db:
        now = utcnow() - timedelta(hours=5)
        p = _project(db, now - timedelta(hours=1))
        d = _live(db, p, "camera", now - timedelta(hours=1))
        a = device.open_alarm(db, d, "fault", now)  # 摄像头故障：一般，2 小时内确认
        assert a.level == "normal"
        device.tick(db, now + timedelta(hours=3))
        assert a.escalated and "没确认" in a.escalate_reason
        ev = db.scalar(
            select(BizEvent).where(BizEvent.kind == "alarm", BizEvent.ref_id == a.id, BizEvent.action == "升级给主管")
        )
        assert ev.at == a.ack_due  # 按时限那一刻记
        device.ack(db, a, "值班", now + timedelta(hours=3))
        device.remote_fix(db, a, "重启好了", "值班", now + timedelta(hours=3))
        device.tick(db, now + timedelta(hours=40))
        assert a.status == "recover"  # 升级了的不自动关
        with pytest.raises(FlowError, match="主管"):
            device.close(db, a, "", "运营", now + timedelta(hours=4), admin=False)
        device.close(db, a, "", "主管", now + timedelta(hours=4), admin=True)
        assert a.status == "close"
        db.rollback()


def test_self_recover_and_auto_close_after_24h():
    with SessionLocal() as db:
        now = utcnow() - timedelta(days=2)
        p = _project(db, now - timedelta(hours=1))
        d = _live(db, p, "smoke", now - timedelta(hours=1), place="1 栋楼道")
        a = device.open_alarm(db, d, "offline", now, self_recover_at=now + timedelta(minutes=40))
        device.tick(db, now + timedelta(hours=1))
        assert a.status == "recover" and a.recovered_at == now + timedelta(minutes=40) and d.status == "use"
        assert not a.escalated  # 一般告警 2 小时内确认，40 分钟就自己好了
        device.tick(db, now + timedelta(hours=30))
        assert a.status == "close" and a.close_kind == "auto"
        assert a.closed_at == a.recovered_at + timedelta(hours=rules.ALARM_AUTO_CLOSE_H)
        db.rollback()


def test_false_alarm_three_times_in_a_week_hints_check_place():
    with SessionLocal() as db:
        now = utcnow() - timedelta(days=3)
        p = _project(db, now - timedelta(hours=1))
        d = _live(db, p, "smoke", now - timedelta(hours=1), place="2 栋厨房外楼道")
        for k in range(rules.ALARM_FALSE_REPEAT[0]):
            a = device.open_alarm(db, d, "trigger", now + timedelta(hours=k * 10))
            assert a.level == "urgent"
            with pytest.raises(FlowError, match="判断依据"):
                device.false_alarm(db, a, "", "值班", a.at)
            device.false_alarm(db, a, "做饭油烟", "值班", a.at + timedelta(minutes=5))
        assert "检查安装位置" in device.false_hint(db, d, utcnow())
        db.rollback()


def test_dispatch_only_to_fixer_covering_community_or_warranty_for_fault():
    with SessionLocal() as db:
        now = utcnow() - timedelta(hours=2)
        p = _project(db, now - timedelta(hours=1))
        d = _live(db, p, at=now - timedelta(hours=1))
        a = device.open_alarm(db, d, "offline", now)
        device.ack(db, a, "值班", now)
        with pytest.raises(FlowError, match="质保只管硬件故障"):
            device.dispatch(db, a, "warranty", None, "值班", now)
        cleaner = db.scalar(select(Provider).where(Provider.category == "家政保洁"))
        with pytest.raises(FlowError, match="服务商"):
            device.dispatch(db, a, "provider", cleaner.id, "值班", now)
        ok = [f for f in device.fixers(db, d, now) if not f["block"]]
        device.dispatch(db, a, "provider", ok[0]["id"], "值班", now)
        assert a.status == "dispatch" and a.arrive_due == now + timedelta(minutes=rules.ALARM_LIMIT["urgent"]["arrive"])
        device.arrive(db, a, now + timedelta(minutes=150))
        device.tick(db, now + timedelta(minutes=151))
        assert a.escalated and "未到场" in a.escalate_reason  # 紧急 2 小时没到场
        f = device.open_alarm(db, d, "fault", now + timedelta(minutes=10))
        device.ack(db, f, "值班", now + timedelta(minutes=10))
        d.warranty_to = cn_date(now) - timedelta(days=1)
        with pytest.raises(FlowError, match="已过"):
            device.dispatch(db, f, "warranty", None, "值班", now + timedelta(minutes=10))
        db.rollback()


# ---------------- 资产方分润 ----------------


def test_asset_fee_counts_day_end_in_use_days_times_share():
    """设备服务费 = 日终在用的台·天 × 月服务费 ÷ 当月天数 × 资产方比例；离线没恢复的那几天不算"""
    with SessionLocal() as db:
        now = utcnow()
        y, m = map(int, money.current_period(now).split("-"))
        period = f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"
        start, _ = period_range(period)
        first = cn_date(start)
        dim = calendar.monthrange(first.year, first.month)[1]
        p = _project(db, start - timedelta(days=5), owner="o3", types=("camera",), share=0.3)
        d = _live(db, p, "camera", cn_day_start(first + timedelta(days=9)) + timedelta(hours=10))  # 10 日上午投用
        down = device.open_alarm(db, d, "offline", cn_day_start(first + timedelta(days=19)) + timedelta(hours=12))
        device.ack(db, down, "值班", down.at + timedelta(minutes=10))
        device.remote_fix(db, down, "重启", "值班", cn_day_start(first + timedelta(days=21)) + timedelta(hours=9))
        days = device.use_days(db, p, period)
        assert days == {"camera": dim - 9 - 2}  # 10 日起每天日终在用，20、21 日日终离线
        base, line = device.fee_lines(db, "o3", period)[-1]
        assert line.ref == p.no and base == round((dim - 11) * rules.DEVICE_TYPES["camera"]["fee"] / dim, 2)
        assert line.amount == round(base * 0.3, 2) and line.kind == "device_fee"
        db.rollback()


def test_asset_bills_one_per_owner_and_api_gap_blocks_sending():
    with SessionLocal() as db:
        bills = list(db.scalars(select(ProfitBill).where(ProfitBill.kind == "asset")))
        assert {b.party for b in bills} == {o["name"] for o in rules.ASSET_OWNERS.values()}
        for b in bills:
            assert b.source == "orders" and b.lines and {ln.kind for ln in b.lines} <= {"device_fee", "edge_rent"}
            owner = device.owner_of(b.party)
            want = sum(line.amount for src in money.ASSET_SOURCES for _, line in src(db, owner, b.period))
            assert abs(b.amount - want) < 0.01
        # 江城算力的边缘盒子闲时出租收入进了它的分润单：单独一行，= 这期出租收入 × 协议比例
        jc = next(b for b in bills if b.party == rules.COMPUTE_EDGE_OWNER)
        income = compute.rental_income_by_device(db, jc.period)
        rent = [ln for ln in jc.lines if ln.kind == "edge_rent"]
        assert income and rent
        p = db.scalar(select(AssetProject).where(AssetProject.no == rent[0].ref))
        edge = {sn: v for sn, v in income.items() if sn.startswith("EB-")}
        assert sum(ln.amount for ln in rent) == pytest.approx(round(sum(edge.values()) * p.share, 2), abs=0.02)
        cb = next(b for b in bills if b.party == rules.ASSET_OWNERS["o2"]["name"])
        assert cb.status == "calc"
        with pytest.raises(FlowError, match="接口推送中断"):
            money.send_bill(db, cb, "运营", utcnow())
        for p in db.scalars(select(AssetProject).where(AssetProject.owner == "o2", AssetProject.api == "down")):
            device.fix_api(db, p, utcnow())
        money.send_bill(db, cb, "运营", utcnow())
        assert cb.status == "confirm"
        db.rollback()


def test_new_asset_source_by_sn_adds_own_line_per_project(monkeypatch):
    """加一类按 SN 给收入的来源（如边缘盒子闲时出租）：只算这家资产方的设备，归到项目、× 协议比例，单独一行"""
    with SessionLocal() as db:
        now = utcnow()
        y, m = map(int, money.current_period(now).split("-"))
        period = f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"
        income = {"EB-0001": 1000.0, "EB-0002": 500.0, "MJ-0001": 999.0}  # MJ 是楚安的门禁，不算江城算力的
        p = db.scalar(select(AssetProject).where(AssetProject.no == "ZC-009"))

        def rental(db_, owner, per):
            return device.income_lines(db_, owner, per, income, "edge_rent", "边缘盒子闲时出租")

        monkeypatch.setattr(money, "ASSET_SOURCES", [device.fee_lines, rental])
        bill = ProfitBill(no="T", period=period, kind="asset", party=rules.ASSET_OWNERS["o4"]["name"])
        money._fill_asset(db, bill, "o4", period)
        rent = [ln for ln in bill.lines if ln.kind == "edge_rent"]
        assert len(rent) == 1 and rent[0].ref == p.no and rent[0].amount == round(1500 * p.share, 2)
        fee = sum(ln.amount for ln in bill.lines if ln.kind == "device_fee")
        assert fee == sum(ln.amount for _, ln in device.fee_lines(db, "o4", period))
        assert device.income_lines(db, "o1", period, income, "edge_rent", "x")[0][0] == 999.0
        db.rollback()


# ---------------- 客服投诉打通 ----------------


def test_ticket_routed_to_device_opens_alarm_and_syncs_back_when_recovered():
    with SessionLocal() as db:
        now = utcnow() - timedelta(hours=3)
        p = _project(db, now - timedelta(hours=1))
        d = _live(db, p, at=now - timedelta(hours=1))
        t, _ = care.register(
            db,
            channel="phone",
            type_="设备故障",
            community_id=1,
            resident="吴爷爷",
            phone="13900007777",
            content="南门门禁刷脸刷不开",
            actor="客服",
            at=now,
        )
        other = db.scalar(select(Device).where(Device.community_id == 2, Device.status == "use"))
        with pytest.raises(FlowError, match="不在这个小区"):
            care.route(db, t, "device", "客服", now, device_id=other.id)
        care.route(db, t, "device", "客服", now, device_id=d.id)
        a = care.ticket_alarm(db, t)
        assert a.source == "ticket" and a.kind == "fault" and t.ext_no == a.no and d.status == "fault"
        with pytest.raises(FlowError, match="自动同步"):
            care.sim_reply(db, t, "修好了", now)
        device.ack(db, a, "值班", now + timedelta(minutes=5))
        device.remote_fix(db, a, "重新录入人脸库", "值班", now + timedelta(minutes=40))
        care.tick(db, now + timedelta(hours=1))
        assert t.status == "visit" and a.no in t.result and t.done_at == now + timedelta(minutes=40)
        db.rollback()


def test_api_pages_and_permissions(client, admin, operator, tester):
    for path in ("ledger", "bindings", "alarms", "monitor", "projects", "options"):
        r = client.get(f"/api/devices/{path}", headers=operator)
        assert r.status_code == 200, path
    assert client.get("/api/devices/ledger", headers=tester).status_code == 403
    assert client.post("/api/devices/ledger", json={"type": "door", "owner": "o1"}, headers=tester).status_code == 403
    assert client.get("/api/finance/summary", headers=admin).json()["devices"]["deployed"] > 800
    with SessionLocal() as db:
        assert db.scalar(select(DeviceAlarm.id).where(DeviceAlarm.source == "ticket"))  # 演示数据里有客服转来的
