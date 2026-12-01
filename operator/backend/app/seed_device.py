"""P3 设备与资产的演示数据：用 device 里同一套流转函数按时间回放。

- 资产方签约 → 接口联调 → 投放：10 个投放项目（楚安 4 个、城投 3 个、澍园物业 1 个、江城算力 2 个），停在各个阶段。
- 设备：按项目入库 → 出库 → 安装 → 激活（公共区域运营激活；入户的由小区里已实名绑房的模拟居民扫码绑定，系统核对、
  代办的人工审核）→ 首次心跳转在用 → 回访。边缘算力盒子 EB-0001～EB-0005 依次装在 5 个小区机房（算力模块按 SN 引用），
  EB-0006 在库备用。另有在库备件、报废换新、解绑回收、还在审的绑定申请。
- 告警：从上个月 1 日起每天按设备上报模拟（simulate_day），值班确认、派单、到场、恢复、关闭按时间排进时间线，
  每步之前先跑 device.tick(那一刻)，超时升级、自动关闭都按当时的时间算；今天的在途告警停在各个环节。
- 上月资产方分润单：在时间线上按真实设备数据算（money.generate_bills 只算 asset），各家走到不同环节；
  城投有个项目接口中断还没补推，分润单发不出去。
用自己的随机种子，放在已有数据之后，不改变订单、居民、已有分润的回放结果。
"""

import random
from collections.abc import Callable
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import care, device, growth, money, rules
from .fulfil import current_period, period_range
from .models import AssetProject, Community, Device, DeviceAlarm, ProfitBill, Resident
from .services import set_setting
from .timeutil import cn_date, cn_day_start

OPS = ["李运营", "王晓"]
DUTY = "值班 周磊"
BOSS = "陈静"
WH = "仓管 刘强"
INSTALLER = {"o1": "楚安安装队 张工", "o2": "城投安装队 李工", "o3": "澍园物业工程部", "o4": "江城算力 实施工程师"}
DOOR = ["1 号大门", "东门车行口", "南门", "北门人行口", "西门", "3 栋单元门", "5 栋单元门", "8 栋单元门", "地库人行口"]
CAMERA = ["中心花园", "儿童游乐区", "地库入口", "东门岗亭", "垃圾分类站", "南门广场", "健身区", "快递柜"]
PUBLIC_SMOKE = ["{b} 栋 {u} 单元楼道", "{b} 栋电井间", "{b} 栋地下室"]
PUBLIC_WATER = ["{b} 号配电间", "{b} 栋地下室水泵房", "地库 {z} 区集水坑"]
ROOM = {1: "物业楼负一层机房", 2: "3 号楼机房", 3: "社区服务站机房", 4: "物业楼 2 层机房", 5: "老街 8 号社区机房"}
GIVEN = "丽强敏军霞平华芳杰"

# 投放项目：资产方、名称、类型、小区序号、计划台数、资产方比例、阶段、投放（类型 → 台数）、在库备件、多久装完（天）
PROJECTS = [
    ("o1", "澍园小区 门禁 + 烟感一期", ["door", "smoke"], [0], 214, 0.4, "deploy", {"door": 14, "smoke": 200}, {}, 90),
    (
        "o1",
        "江景苑 门禁 + 烟感",
        ["door", "smoke"],
        [1],
        180,
        0.4,
        "deploy",
        {"door": 12, "smoke": 156},
        {"smoke": 12},
        100,
    ),
    (
        "o1",
        "锦绣花园 水浸 + 烟感",
        ["water", "smoke"],
        [3],
        260,
        0.4,
        "deploy",
        {"water": 100, "smoke": 136},
        {"water": 10, "smoke": 14},
        90,
    ),
    (
        "o1",
        "梧桐里 门禁 + 烟感改造",
        ["door", "smoke"],
        [2],
        120,
        0.4,
        "deploy",
        {"door": 10, "smoke": 32},
        {"smoke": 20},
        22,
    ),
    ("o2", "银发陪伴终端 · 澍园小区", ["elder"], [0], 100, 0.5, "deploy", {"elder": 86}, {"elder": 14}, 150),
    ("o2", "银发陪伴终端 · 汉阳老街社区", ["elder"], [4], 80, 0.5, "deploy", {"elder": 64}, {"elder": 16}, 80),
    ("o2", "银发陪伴终端 · 梧桐里", ["elder"], [2], 60, 0.5, "debug", {}, {}, 0),
    ("o3", "澍园小区 公共区域摄像头", ["camera"], [0], 48, 0.3, "deploy", {"camera": 48}, {}, 15),
    ("o4", "社区边缘算力盒子一期", ["edge"], [0, 1, 2, 3, 4], 5, 0.6, "deploy", {"edge": 5}, {"edge": 1}, 0),
    ("o4", "社区边缘算力盒子二期", ["edge"], [0, 1, 2, 3, 4], 10, 0.6, "sign", {}, {}, 0),
]
HOUSEHOLD_SHARE = {"smoke": 0.7, "water": 0.6, "elder": 1.0}


def _last_period(now: datetime) -> str:
    y, m = map(int, current_period(now).split("-"))
    return f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"


def seed_device(db: Session, now: datetime) -> None:
    rnd = random.Random(31)
    comms = [c for c in db.scalars(select(Community).order_by(Community.id)) if c.active]
    pool = {
        c.id: list(
            db.scalars(
                select(Resident)
                .where(
                    Resident.community_id == c.id,
                    growth.SIMULATED,
                    Resident.suspect == "",
                    Resident.bound_at.is_not(None),
                )
                .order_by(Resident.id)
            )
        )
        for c in comms
    }
    house_n: dict[tuple, int] = {}

    def pick(cid: int, type_: str, after: datetime) -> tuple[Resident, datetime] | None:
        """装入户设备的住户：已实名绑房；银发终端要 60 岁以上、一户一台；一户同类不超上限。返回 (居民, 什么时候装)"""
        limit = rules.HOUSEHOLD_LIMIT[type_]
        for _ in range(40):
            r = rnd.choice(pool[cid])
            key = (cid, r.house, type_)
            if house_n.get(key, 0) >= limit:
                continue
            if type_ == "elder" and (growth.age(r, cn_date(now)) or 0) < rules.ELDER_TERMINAL_AGE + 2:
                continue
            t = max(after, r.bound_at + timedelta(days=rnd.uniform(1, 10)))
            if t > now - timedelta(hours=30):
                continue
            house_n[key] = house_n.get(key, 0) + 1
            return r, t
        return None

    projects: list[AssetProject] = []
    for i, (owner, name, types, cidx, planned, share, stage, plan, spare, span) in enumerate(PROJECTS):
        cs = [comms[k] for k in cidx]
        if owner == "o4" and stage == "deploy":
            live = cs[0].opened_at - timedelta(days=20)
        elif i == 3:
            live = now - timedelta(days=25)
        elif stage == "deploy":
            live = cs[0].opened_at + timedelta(days=3 if owner != "o2" else 15)
        else:
            live = now - timedelta(days=6 if stage == "sign" else 2)
        signed = live - timedelta(days=30 if stage == "deploy" else 15)
        p = device.create_project(
            db,
            owner=owner,
            name=name,
            types=types,
            communities=[c.id for c in cs],
            planned=planned,
            share=share,
            years=5 if owner == "o3" else 3,
            actor=BOSS,
            at=signed,
        )
        projects.append(p)
        if stage == "sign":
            continue
        device.start_debug(db, p, rnd.choice(OPS), signed + timedelta(days=3))
        cases = rules.ASSET_API_CASES if stage == "deploy" else rules.ASSET_API_CASES[:2]
        for k, case in enumerate(cases):
            device.pass_case(db, p, case, signed + timedelta(days=6 + k * 3, hours=rnd.randint(9, 17)))
        if stage != "deploy":
            continue
        device.go_live(db, p, BOSS, live)
        # 入库：投放的 + 备件，开始投放前几天到货
        stock: dict[str, list[Device]] = {}
        for t, n in {**plan, **{k: plan.get(k, 0) + v for k, v in spare.items()}}.items():
            got: list[Device] = []
            while n > 0:
                got += device.stock_in(db, t, owner, min(n, rules.DEVICE_BATCH_MAX), "", WH, live - timedelta(days=4))
                n -= rules.DEVICE_BATCH_MAX
            stock[t] = got
        for t, n in plan.items():
            for k, d in enumerate(stock[t][:n]):
                if t == "edge":
                    _edge(db, rnd, d, p, comms[k], now)
                    continue
                c = cs[0]
                when = live + timedelta(
                    days=1 + (span * (k + rnd.random()) / n if span else 0), hours=rnd.randint(0, 8)
                )
                household = rnd.random() < HOUSEHOLD_SHARE.get(t, 0)
                _deploy(db, rnd, d, p, c, when, household, pick, now)
    db.flush()

    _specials(db, rnd, projects, comms, pick, now)
    _alarms(db, rnd, projects, comms, now)
    device.tick(db, now)
    db.flush()


def _ship_install(
    db: Session, rnd: random.Random, d: Device, p: AssetProject, c: Community, t: datetime, place: str, household: bool
) -> None:
    device.ship(db, d, p, c.id, WH, max(p.live_at + timedelta(hours=1), t - timedelta(days=rnd.uniform(0.5, 3))))
    device.install(db, d, place, household, INSTALLER[p.owner], INSTALLER[p.owner], t)


def _deploy(
    db: Session,
    rnd: random.Random,
    d: Device,
    p: AssetProject,
    c: Community,
    when: datetime,
    household: bool,
    pick,
    now: datetime,
) -> None:
    """投一台设备并走到在用：公共区域运营激活；入户的找一户居民扫码绑定"""
    if when > now - timedelta(hours=30):
        return
    if not household:
        b, u, z = rnd.randint(1, 18), rnd.randint(1, 4), rnd.choice("ABC")
        place = {
            "door": lambda: rnd.choice(DOOR),
            "camera": lambda: rnd.choice(CAMERA),
            "smoke": lambda: rnd.choice(PUBLIC_SMOKE).format(b=b, u=u),
            "water": lambda: rnd.choice(PUBLIC_WATER).format(b=b, z=z),
        }[d.type]()
        _ship_install(db, rnd, d, p, c, when, place, False)
        t = when + timedelta(hours=rnd.uniform(0.5, 4))
        device.activate(db, d, rnd.choice(OPS), t)
        device.heartbeat(db, d, t + timedelta(minutes=rules.DEVICE_HEARTBEAT_MIN))
        return
    got = pick(c.id, d.type, when)
    if not got:
        return
    r, when = got
    _ship_install(db, rnd, d, p, c, when, r.house, True)
    _bind(db, rnd, d, r, when + timedelta(minutes=rnd.randint(10, 90)), now)


def _applicant(rnd: random.Random, r: Resident, relation: str) -> str:
    if relation == "child":
        return f"{rnd.choice(['女儿', '儿子'])} {r.name[0]}{rnd.choice(GIVEN)}"
    if relation == "grid":
        return f"网格员 {rnd.choice(['周网格', '吴网格', '郑网格'])}"
    if relation == "kin":
        return f"侄子 {r.name[0]}{rnd.choice(GIVEN)}"
    return r.name


def _bind(db: Session, rnd: random.Random, d: Device, r: Resident, t: datetime, now: datetime, **force) -> None:
    """居民扫码 → 5 分钟后系统核对 → 要审核的运营审核 → 激活 → 心跳 → 回访"""
    if d.type == "elder":
        relation = force.get("relation") or rnd.choices(["child", "grid", "self"], [0.5, 0.25, 0.25])[0]
        living = force.get("living") or rnd.choices(["alone", "couple"], [0.6, 0.4])[0]
        contact = f"1{rnd.choice('3578')}{rnd.randint(0, 999999999):09d}"
    else:
        relation = force.get("relation") or rnd.choices(["self", "tenant", "kin"], [0.9, 0.05, 0.05])[0]
        living, contact = "", ""
    b = device.apply_binding(db, d, r, relation, _applicant(rnd, r, relation), t, living=living, contact=contact)
    t = t + timedelta(minutes=rules.BINDING_CHECK_MIN)
    if t > now:
        return
    if device.check(db, b, t) == "review":
        t += timedelta(hours=rnd.uniform(1, 20))
        if t > now or force.get("stop") == "review":
            return
        if relation == "tenant" and rnd.random() < 0.3:
            device.reject(db, b, "业主没有同意，请租户带业主授权书到物业办理", rnd.choice(OPS), t)
            return
        note = {
            "child": "已电话联系老人本人确认，同意安装",
            "grid": "已和网格员一起上门，老人本人确认",
            "kin": "已电话联系居民本人确认",
            "tenant": "业主已在物业登记同意",
        }.get(relation, "已核实一户多台属实（老人房、厨房各一台）")
        device.approve(db, b, note, rnd.choice(OPS), t)
    if b.status != "active":
        return
    beat = b.activated_at + timedelta(minutes=rules.DEVICE_HEARTBEAT_MIN)
    if beat <= now:
        device.heartbeat(db, d, beat)
    v = b.activated_at + timedelta(hours=rnd.uniform(4, 60))
    if force.get("stop") == "active" or v > now - timedelta(hours=2):
        return
    if rnd.random() < 0.08:
        for k in range(rules.BINDING_VISIT_TRIES):
            device.visit(db, b, False, "电话没人接", "赵敏", v + timedelta(hours=3 * k))
        return
    note = rnd.choice(["会用了，满意", "老人说声音能听清，提醒吃药很有用", "已教会一键呼叫", "装得牢，没问题"])
    device.visit(db, b, True, note, "赵敏", v)


def _edge(db: Session, rnd: random.Random, d: Device, p: AssetProject, c: Community, now: datetime) -> None:
    """边缘算力盒子：EB-000k 装在第 k 个小区机房，开通 AI 前一天投用"""
    t = c.opened_at - timedelta(days=2, hours=rnd.randint(0, 6))
    _ship_install(db, rnd, d, p, c, t, ROOM[c.id], False)
    act = c.opened_at - timedelta(days=1)
    device.activate(db, d, BOSS, act)
    device.heartbeat(db, d, act + timedelta(minutes=rules.DEVICE_HEARTBEAT_MIN))


def _specials(
    db: Session, rnd: random.Random, projects: list[AssetProject], comms: list[Community], pick, now: datetime
) -> None:
    """报废换新、解绑回收、梧桐里还在投放（出库没装 / 装了没激活 / 绑定在审）、今天的新申请"""
    by_no = {p.no: p for p in projects}
    # 澍园一台摄像头雷击报废，换一台新的
    cam = db.scalar(select(Device).where(Device.type == "camera", Device.status == "use").order_by(Device.id.desc()))
    t = now - timedelta(days=9, hours=3)
    device.scrap(db, cam, "雷击损坏，主板烧毁，过了质保外的人为 / 自然损坏范围，无法维修", BOSS, t)
    new = device.stock_in(db, "camera", "o3", 1, "", WH, t + timedelta(days=1))[0]
    _ship_install(db, rnd, new, by_no["ZC-008"], comms[0], t + timedelta(days=2), cam.place, False)
    device.activate(db, new, "李运营", t + timedelta(days=2, hours=2))
    device.heartbeat(db, new, t + timedelta(days=2, hours=2, minutes=5))
    # 澍园一位老人搬去和子女住，终端解绑回收
    old = db.scalar(select(Device).where(Device.type == "elder", Device.status == "use").order_by(Device.id))
    b = device.current_binding(db, old)
    device.unbind(db, b, "老人搬去和子女同住，终端回收", True, "李运营", now - timedelta(days=6, hours=2))
    # 梧桐里改造还在投放：2 台门禁出库没装、1 台装了没激活；1 台烟感装好了等住户扫码
    p4 = by_no["ZC-004"]
    c3 = comms[2]
    spare = list(
        db.scalars(select(Device).where(Device.owner == "o1", Device.status == "stock", Device.type == "door"))
    )
    if len(spare) < 3:
        spare += device.stock_in(db, "door", "o1", 3 - len(spare), "", WH, now - timedelta(days=5))
    for k, d in enumerate(spare[:3]):
        device.ship(db, d, p4, c3.id, WH, now - timedelta(days=2, hours=k))
        if k == 2:
            device.install(db, d, "西门", False, INSTALLER["o1"], INSTALLER["o1"], now - timedelta(hours=20))
    smokes = list(
        db.scalars(select(Device).where(Device.owner == "o1", Device.status == "stock", Device.type == "smoke"))
    )
    live_apps = [
        # (小区序号, 项目, 类型, 关系, 居住, 多久前扫码（分钟）, 停在哪)
        (2, "ZC-004", "smoke", "tenant", "", 300, "review"),
        (2, "ZC-004", "smoke", "self", "", 2, None),
        (0, "ZC-005", "elder", "child", "alone", 160, "review"),
        (4, "ZC-006", "elder", "grid", "alone", 95, "review"),
        (0, "ZC-005", "elder", "child", "family", 50, None),
        (4, "ZC-006", "elder", "self", "couple", 26 * 60, "active"),
        (0, "ZC-005", "elder", "self", "alone", 80 * 60, "active"),
        (1, "ZC-002", "smoke", "self", "", 20 * 60, "active"),
    ]
    elders = list(db.scalars(select(Device).where(Device.owner == "o2", Device.status == "stock")))
    for ci, no, t_, relation, living, ago, stop in live_apps:
        d = (smokes if t_ == "smoke" else elders).pop(0)
        c = comms[ci]
        got = pick(c.id, t_, c.opened_at)
        if not got:
            continue
        r, _ = got
        at = now - timedelta(minutes=ago)
        _ship_install(db, rnd, d, by_no[no], c, at - timedelta(minutes=40), r.house, True)
        _bind(db, rnd, d, r, at, now, relation=relation, living=living, stop=stop)
    # 一户第 3 台烟感：找一户已经绑了 2 台的再申请
    for c, house in _houses_with(db, "smoke", 2):
        p = next(x for x in projects if c in x.communities and "smoke" in x.types and x.stage == "deploy")
        if not smokes or device.deployed(db, p) >= p.planned:
            continue
        r = db.scalar(
            select(Resident).where(Resident.community_id == c, Resident.house == house, Resident.bound_at.is_not(None))
        )
        d = smokes.pop(0)
        at = now - timedelta(hours=7)
        _ship_install(db, rnd, d, p, db.get(Community, c), at - timedelta(hours=1), house, True)
        _bind(db, rnd, d, r, at, now, relation="self", stop="review")
        break


def _houses_with(db: Session, type_: str, n: int) -> list[tuple[int, str]]:
    from .models import DeviceBinding

    count: dict[tuple[int, str], int] = {}
    for b in db.scalars(select(DeviceBinding).where(DeviceBinding.status.in_(("active", "visit")))):
        if b.device.type == type_:
            k = (b.device.community_id, b.house)
            count[k] = count.get(k, 0) + 1
    return [k for k, v in sorted(count.items()) if v >= n]


# ---------------- 告警：按天模拟 + 运营处理排进时间线 ----------------


def _alarms(
    db: Session, rnd: random.Random, projects: list[AssetProject], comms: list[Community], now: datetime
) -> None:
    last = _last_period(now)
    start, end = period_range(last)
    plan: list[tuple[datetime, Callable[[datetime], None]]] = []

    def at(t: datetime, fn: Callable[[datetime], None]) -> None:
        if t < now:
            plan.append((t, fn))

    def run_until(t: datetime) -> None:
        plan.sort(key=lambda e: e[0])
        while plan and plan[0][0] < t:
            when, fn = plan.pop(0)
            device.tick(db, when)
            fn(when)
            plan.sort(key=lambda e: e[0])

    by_no = {p.no: p for p in projects}
    # 城投老街项目上个月 28 日接口中断，资产方一直没补推（上月分润单发不出去）
    gap = by_no["ZC-006"]
    at(
        cn_day_start(cn_date(end) - timedelta(days=4)) + timedelta(hours=3),
        lambda t: device.api_change(db, gap, "down", "推送中断，重试 3 次失败", t),
    )
    at(
        cn_day_start(cn_date(end) - timedelta(days=3)) + timedelta(hours=10),
        lambda t: device.urge_api(db, gap, "李运营", t),
    )
    # 上月分润：和 seed_biz 一样，下月 2 日出 SLA 后算分润；资产方的在这里按设备数据算
    sla_at = max(end, min(end + timedelta(days=1, hours=1), now - timedelta(hours=30)))
    t_bill = sla_at + timedelta(hours=3, minutes=30)
    at(t_bill, lambda t: _asset_bills(db, last, t))

    day = cn_date(start)
    while day < cn_date(now):
        run_until(cn_day_start(day))
        for a in device.simulate_day(db, day):
            _handle(db, rnd, a, at)
        for p in projects:
            if p is not gap and p.api == "down" and p.api_since and cn_date(p.api_since) == day:
                at(
                    p.api_since + timedelta(hours=2),
                    lambda t, p=p: p.api == "down" and device.urge_api(db, p, "李运营", t),
                )
                at(
                    p.api_since + timedelta(hours=rnd.uniform(10, 40)),
                    lambda t, p=p: p.api == "down" and device.fix_api(db, p, t),
                )
        day += timedelta(days=1)
    set_setting(db, "device_until", (cn_date(now) - timedelta(days=1)).isoformat())
    _today(db, rnd, at, now)
    run_until(now)
    # 锦绣花园项目今天推送延迟
    device.api_change(db, by_no["ZC-003"], "slow", "推送延迟 18 分钟", now - timedelta(minutes=50))


def _handle(db: Session, rnd: random.Random, a: DeviceAlarm, at) -> None:
    """值班对一条历史告警的处理：确认 → 远程 / 派单 → 到场 → 修好 → 关闭（有的等系统自动关，升级了的主管关）"""
    d = a.device
    limit = rules.ALARM_LIMIT[a.level]["ack"]
    late_ack = rnd.random() < 0.08
    ack_at = a.at + timedelta(minutes=rnd.uniform(limit, limit * 2) if late_ack else rnd.uniform(2, limit * 0.9))
    who = rnd.choice([DUTY, *OPS])
    at(ack_at, lambda t: a.status == "alarm" and device.ack(db, a, who, t))
    manual = rnd.random() < 0.6
    late = timedelta(hours=rnd.uniform(14, 30))

    def shut(t: datetime) -> None:
        """恢复后值班回访住户关闭；不关的等系统 24 小时自动关；升级了的主管关"""
        if a.status == "recover" and (manual or a.escalated):
            device.close(db, a, "回访住户确认正常", BOSS if a.escalated else who, t, a.escalated)

    at(a.at + late, shut)
    at(a.at + late + timedelta(hours=30), shut)
    if a.self_recover_at:
        at(a.self_recover_at, lambda t: a.status in ("alarm", "ack") and device.self_recover(db, a))
        return
    nxt = ack_at + timedelta(minutes=rnd.uniform(5, 40))
    if a.kind == "battery":
        note = "已提醒子女给终端充电" if d.type == "elder" else "已通知住户 / 物业更换电池"
        at(
            ack_at + timedelta(hours=rnd.uniform(1, 8)),
            lambda t: a.status == "ack" and device.remote_fix(db, a, note, who, t),
        )
    elif a.kind == "trigger":
        if rnd.random() < 0.75:
            why = rnd.choice(["电话联系住户，是做饭油烟", "住户说是洗澡水汽", "网格员上门看过，没有异常"])
            at(nxt, lambda t: a.status == "ack" and device.false_alarm(db, a, why, who, t))
            return
        note = "网格员和物业上门，确认是锅烧干了，已处理，设备复位"
        at(nxt, lambda t: a.status == "ack" and device.remote_fix(db, a, note, who, t))
    elif a.kind == "offline" and d.type in ("elder", "smoke", "water"):
        note = "联系子女，终端插头松了，已插回" if d.type == "elder" else "物业换了电池，重新入网"
        at(
            ack_at + timedelta(hours=rnd.uniform(1, 10)),
            lambda t: a.status == "ack" and device.remote_fix(db, a, note, who, t),
        )
    else:
        warranty = a.kind == "fault" and rnd.random() < 0.5

        def go(t: datetime) -> None:
            if a.status != "ack":
                return
            if warranty and cn_date(t) <= d.warranty_to:
                device.dispatch(db, a, "warranty", None, who, t)
            else:
                ok = [f for f in device.fixers(db, d, t) if not f["block"]]
                if not ok:
                    device.remote_fix(db, a, "没有能派的维修服务商，资产方远程重置后恢复", who, t)
                    return
                device.dispatch(db, a, "provider", ok[0]["id"], who, t)
            urgent = a.level == "urgent"
            gap = timedelta(minutes=rnd.uniform(30, 110)) if urgent else timedelta(hours=rnd.uniform(2, 20))
            at(t + gap, lambda t2: a.status == "dispatch" and device.arrive(db, a, t2))
            fix = rnd.choice(
                [
                    "更换网络模块，恢复上线",
                    "重新接线、紧固接头",
                    "更换主板（质保换新）" if warranty else "更换电源适配器",
                ]
            )
            at(
                t + gap + timedelta(minutes=rnd.uniform(30, 150)),
                lambda t2: a.status == "fix" and device.repaired(db, a, fix, t2),
            )

        at(nxt, go)


def _today(db: Session, rnd: random.Random, at, now: datetime) -> None:
    """今天的在途告警，停在各个环节"""

    def dev(type_: str, cid: int | None = None) -> Device | None:
        stmt = select(Device).where(Device.type == type_, Device.status == "use")
        if cid:
            stmt = stmt.where(Device.community_id == cid)
        return db.scalar(stmt.order_by(Device.id.desc()))

    def mk(type_: str, kind: str, ago: float, cid: int | None = None, back: float | None = None) -> DeviceAlarm | None:
        d = dev(type_, cid)
        if not d:
            return None
        t = now - timedelta(minutes=ago)
        return device.open_alarm(db, d, kind, t, self_recover_at=now + timedelta(minutes=back) if back else None)

    a = mk("water", "fault", 25, 4)  # 新告警，过了 15 分钟没确认 → 已升级
    a = mk("door", "offline", 130, 1)
    if a:
        device.ack(db, a, DUTY, a.at + timedelta(minutes=6))
        f = [x for x in device.fixers(db, a.device, now) if not x["block"]]
        if f:
            device.dispatch(db, a, "provider", f[0]["id"], DUTY, a.at + timedelta(minutes=20))
    a = mk("elder", "battery", 70, 5)
    if a:
        device.ack(db, a, "王晓", a.at + timedelta(minutes=40))
    mk("smoke", "trigger", 8, 2)
    a = mk("camera", "offline", 300, 1)
    if a:
        device.ack(db, a, DUTY, a.at + timedelta(minutes=30))
        f = [x for x in device.fixers(db, a.device, now) if not x["block"]]
        if f:
            device.dispatch(db, a, "provider", f[0]["id"], DUTY, a.at + timedelta(minutes=50))
            device.arrive(db, a, a.at + timedelta(hours=3))
    a = mk("edge", "offline", 280, 2)
    if a:
        device.ack(db, a, DUTY, a.at + timedelta(minutes=5))
        device.remote_fix(db, a, "远程重启盒子，恢复上线；已通知江城算力排查交换机", DUTY, a.at + timedelta(minutes=50))
    mk("elder", "offline", 4, 1)
    mk("smoke", "trigger", 200, 4)
    # 居民打电话说家里烟感一直响：客服登记、转运维监控（指明哪台设备）
    d = db.scalar(
        select(Device)
        .where(Device.type == "smoke", Device.household, Device.status == "use", Device.community_id == 3)
        .order_by(Device.id)
    )
    if d:
        b = device.current_binding(db, d)
        t = now - timedelta(minutes=95)
        tk, _ = care.register(
            db,
            channel="phone",
            type_="设备故障",
            community_id=d.community_id,
            resident=b.resident.name if b else "居民",
            phone=b.resident.phone if b else "13800000000",
            content="家里的烟感一直滴滴响，按了也停不下来，晚上睡不着",
            actor="赵敏",
            at=t,
        )
        care.contact(db, tk, "已电话联系居民，说明会安排运维处理", "赵敏", t + timedelta(minutes=8))
        care.route(db, tk, "device", "赵敏", t + timedelta(minutes=10), device_id=d.id)
        al = care.ticket_alarm(db, tk)
        device.ack(db, al, DUTY, t + timedelta(minutes=16))


def _asset_bills(db: Session, period: str, t: datetime) -> None:
    """上月资产方分润单：按设备数据算，再走到不同环节"""
    money.generate_bills(db, period, "系统", t, kinds=("asset",))
    db.flush()
    bills = {
        b.party: b
        for b in db.scalars(select(ProfitBill).where(ProfitBill.period == period, ProfitBill.kind == "asset"))
    }
    plan = {"o1": 4, "o3": 6, "o4": 1, "o2": 0}  # 0 待发出（城投接口中断发不出去）/ 1 待对方确认 / 4 待付款 / 6 已完成
    for k, (code, upto) in enumerate(plan.items()):
        b = bills.get(rules.ASSET_OWNERS[code]["name"])
        if not b or upto == 0 or device.api_gap(db, code, period):
            continue
        at = t + timedelta(hours=1 + k * 0.5)
        money.send_bill(db, b, "李运营", at)
        if upto == 1:
            continue
        s = money.partner_confirm(db, b, at + timedelta(hours=6))
        money.start_recon(db, s, "王会计", at + timedelta(hours=8))
        money.reconcile(db, s, "王会计", at + timedelta(hours=8, minutes=20))
        money.approve(db, s, True, "", BOSS, "admin", at + timedelta(hours=12))
        if upto >= 6:
            money.pay(db, s, s.system_amount, f"HB{s.id:06d}", BOSS, at + timedelta(hours=28))
            money.invoice(db, s, f"4200{s.id:08d}", "王会计", at + timedelta(hours=48))
