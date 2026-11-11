"""P3 模型与数据的演示数据：模型上线、数据授权与访问日志、数据产品与订阅、数据资产入表。都是【演示】数据。

和 seed_biz 一样按时间回放：用 modelrel / datagov / dataprod / dataasset 里同一套流转函数，按时间先后执行运营的动作；
每一步之前先把模拟（模型监控、访问日志）补到那一天、跑到点该自动处理的（到期复审 / 回收、月底出账、摊销）。
所以授权被异常访问自动暂停、产品授权到期自动下架、订阅出账、存货结转都是规则真算出来的。
用自己的 random.Random，放在已有数据之后，不改变订单 / 居民 / 分润的回放结果。
"""

import random
from collections.abc import Callable
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import dataasset, datagov, dataprod, modelrel, money, rules
from .fulfil import current_period, log
from .models import Agent, Community, DataProduct, Listing, ModelRelease, ProfitBill, Provider, Settlement, User
from .timeutil import cn_date, cn_day_start

ADMIN = "陈静"
OPS = "李运营"
DATA = "王晓"
SIM_DAYS = 30  # 监控、访问日志从多少天前开始模拟


def seed_model(db: Session, now: datetime) -> None:
    rnd = random.Random(53)
    plan: list[tuple[datetime, Callable[[datetime], None]]] = []
    day0 = cn_date(now) - timedelta(days=SIM_DAYS)
    sim_from = cn_day_start(day0)
    modelrel.start_sim(db, day0 - timedelta(days=1))
    datagov.start_sim(db, day0 - timedelta(days=1))

    def at(t: datetime, fn: Callable[[datetime], None]) -> None:
        if t < now:
            plan.append((t, fn))

    def d(days: float, hour: int = 10) -> datetime:
        """days 天前的北京时间某点"""
        return cn_day_start(cn_date(now) - timedelta(days=int(days))) + timedelta(hours=hour)

    comm = {c.name: c.id for c in db.scalars(select(Community))}
    agent = {a.code: a for a in db.scalars(select(Agent))}
    listing = {x.name: x for x in db.scalars(select(Listing))}
    prov = {p.short: p for p in db.scalars(select(Provider))}
    staff = {u.username: u for u in db.scalars(select(User))}

    _models(db, at, d, comm)
    box: dict[str, object] = {}
    _grants(db, at, d, agent, listing, prov, staff, box)
    _products(db, at, d, box)
    _assets(db, at, d, box)

    for t, fn in sorted(plan, key=lambda x: x[0]):
        _advance(db, t, sim_from)
        fn(t)
        db.flush()
    _advance(db, now, sim_from)
    _settle(db, now, rnd)
    _property_bills(db, now)
    db.flush()


def _property_bills(db: Session, now: datetime) -> None:
    """seed_biz 算上月分润时这些数据产品还没回放出来；还没发给物业的上月物业分润单补算上数据产品分成
    （已发出的锁定了，按规则进下一期）"""
    last = seed_biz_last(now)
    for b in db.scalars(
        select(ProfitBill)
        .where(ProfitBill.period == last, ProfitBill.kind == "property", ProfitBill.status == "calc")
        .order_by(ProfitBill.id)
    ):
        if dataprod.property_lines(db, b.community_id, last):
            money.recalc_bill(db, b, "数据产品订阅出账后补上数据产品分成", "系统", b.computed_at + timedelta(hours=1))


def seed_biz_last(now: datetime) -> str:
    y, m = map(int, current_period(now).split("-"))
    return f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"


def _advance(db: Session, t: datetime, sim_from: datetime) -> None:
    """把模拟补到 t 的前一天，再跑到点的自动处理"""
    if t >= sim_from:
        modelrel.sim_tick(db, t)
        datagov.sim_tick(db, t)
    datagov.tick(db, t)
    dataprod.tick(db, t)
    dataasset.tick(db, t)


# ---------------- 模型 ----------------

# 已在 Token 定价里的模型：code、提供方、部署、用途、备案、协议、模拟（质量、响应秒、可用率）、几天前全量
REGISTERED = [
    (
        "deepseek-v3",
        "深度求索（官方 API）",
        "cloud",
        "对话主模型（政策解读）",
        "网信算备110108823483901230011号",
        "DPA-2026-001",
        (0.93, 1.6, 0.9975),
        160,
    ),
    (
        "qwen-plus",
        "阿里云百炼",
        "cloud",
        "对话主模型（报修、通知、网格）",
        "网信算备330110507206401230035号",
        "DPA-2026-002",
        (0.91, 1.2, 0.999),
        200,
    ),
    ("qwen-4b", "自有边缘节点（Ollama）", "local", "离线兜底 / 敏感数据不出内网", "", "", (0.82, 2.6, 0.986), 120),
    ("bge-m3", "自有边缘节点", "local", "知识库向量检索", "", "", (0.95, 0.08, 0.999), 200),
]


def _models(db: Session, at, d, comm: dict[str, int]) -> None:
    for code, vendor, deploy, use, filing, dpa, sim, ago in REGISTERED:
        x = rules.MODELS[code]

        def mk(t, code=code, vendor=vendor, deploy=deploy, use=use, filing=filing, dpa=dpa, sim=sim, x=x):
            m = ModelRelease(
                code=code,
                name=x["name"],
                vendor=vendor,
                kind=x["kind"],
                deploy=deploy,
                use=use,
                agents=[],
                filing=filing or (rules.MODEL_PLATFORM_FILING if x["kind"] in rules.MODEL_GEN_KINDS else ""),
                dpa=dpa,
                status="full",
                quality=sim[0],
                latency=sim[1],
                uptime=sim[2],
                created_by=OPS,
                created_at=t - timedelta(days=21),
                gray_at=t - timedelta(days=10),
                full_at=t,
            )
            db.add(m)
            db.flush()
            log(db, "model", m.id, OPS, "登记接入", f"{vendor} · {rules.MODEL_KINDS[m.kind]} · {use}", m.created_at)
            log(
                db,
                "model",
                m.id,
                "合规 · 陈静",
                "安全评估、核对备案号",
                m.filing or "非生成式，不需要备案",
                t - timedelta(days=12),
            )
            log(db, "model", m.id, OPS, "开始灰度", "先给 10% 流量", m.gray_at)
            log(db, "model", m.id, OPS, "灰度达标，全量", "（平台上线前的历史记录）", t)

        at(d(ago), mk)

    def cand(name, vendor, kind, deploy, use, agents, target, cost, price, sim, steps):
        box: dict[str, ModelRelease] = {}

        def mk(t):
            box["m"] = modelrel.create(
                db,
                name=name,
                vendor=vendor,
                kind=kind,
                deploy=deploy,
                use=use,
                agents=agents,
                target=target,
                cost=cost,
                price=price,
                actor=OPS,
                at=t,
                sim=sim,
            )

        at(steps[0][0], mk)
        for t, act, arg in steps[1:]:
            at(t, lambda w, act=act, arg=arg: _step(db, box["m"], act, arg, w))

    cand(
        "DeepSeek-R1",
        "深度求索（官方 API）",
        "chat",
        "cloud",
        "复杂推理（政策计算）",
        ["policy-qa"],
        "deepseek-v3",
        (4, 16),
        (6, 24),
        (0.94, 2.4, 0.998),
        [
            (d(19), "create", None),
            (d(18), "eval", None),
            (d(17, 15), "pass", None),
            (d(16), "safety", ("网信算备110108823483901230011号", "DPA-2026-001")),
            (d(10), "gray", ([comm["澍园小区"], comm["锦绣花园"]], 20)),
        ],
    )
    cand(
        "paraformer 语音识别",
        "阿里云百炼",
        "asr",
        "cloud",
        "老人语音提问转文字",
        ["elder-care"],
        "",
        (0.6, 0),
        (0.9, 0),
        (0.93, 0.6, 0.998),
        [
            (d(12), "create", None),
            (d(11), "eval", None),
            (d(10, 16), "pass", None),
            (d(8), "safety", ("", "DPA-2026-004")),
            (d(4), "gray", ([comm["澍园小区"], comm["汉阳老街社区"]], 30)),
        ],
    )
    cand(
        "通义千问 Qwen-Max",
        "阿里云百炼",
        "chat",
        "cloud",
        "运营报告生成",
        ["notice-writer"],
        "qwen-plus",
        (2.4, 9.6),
        (3.2, 12.8),
        (0.95, 2.6, 0.998),
        [
            (d(6), "create", None),
            (d(5), "eval", None),
            (d(4, 15), "pass", None),
            (d(2), "safety", ("网信算备330110507206401230035号", "")),
        ],
    )
    cand(
        "Qwen-VL-Plus",
        "阿里云百炼",
        "vision",
        "cloud",
        "报修图片识别",
        ["repair-helper"],
        "",
        (1.5, 4.5),
        (2.0, 6.0),
        (0.9, 2.2, 0.997),
        [(d(1, 16), "create", None)],
    )
    cand(
        "GLM-4-Air",
        "智谱开放平台",
        "chat",
        "cloud",
        "对话主模型（候选，比 Qwen-Plus 便宜）",
        ["repair-helper", "grid-assistant"],
        "qwen-plus",
        (0.5, 0.5),
        (0.8, 0.8),
        (0.72, 1.9, 0.993),
        [(d(3), "create", None), (d(2), "eval", None)],
    )

    # 旧版对话模型：早就全量，10 月初换掉下线（没有智能体在用了，不用选替代）
    def ernie(t):
        m = modelrel.create(
            db,
            name="ERNIE-Speed",
            vendor="百度千帆",
            kind="chat",
            deploy="cloud",
            use="旧版对话模型",
            agents=["policy-old"],
            target="",
            cost=(0.4, 0.8),
            price=(0.6, 1.2),
            actor=OPS,
            at=t - timedelta(days=190),
            filing="网信算备110108202309150016号",
        )
        m.dpa, m.status, m.gray_at, m.full_at = "DPA-2025-007", "full", t - timedelta(days=170), t - timedelta(days=160)
        log(db, "model", m.id, OPS, "灰度达标，全量", "（平台上线前的历史记录）", m.full_at)
        modelrel.go_off(db, m, "10 月起政策问答换成 DeepSeek-V3，旧模型停用", "", OPS, t)

    at(d(41), ernie)


def _step(db: Session, m: ModelRelease, act: str, arg, t: datetime) -> None:
    if act == "eval":
        modelrel.run_eval(db, m, OPS, t)
    elif act == "pass":
        modelrel.pass_eval(db, m, OPS, t)
    elif act == "safety":
        modelrel.set_safety(db, m, arg[0], arg[1], "合规 · 陈静", t)
    elif act == "gray":
        modelrel.start_gray(db, m, arg[0], arg[1], OPS, t)


# ---------------- 数据授权 ----------------


def _grants(db: Session, at, d, agent, listing, prov, staff, box) -> None:
    def g(
        key, t_apply, kind, gid, name, dataset, fields, purpose, basis, limit, export, sim, upto, t_dec=None, note=""
    ):
        def mk(t):
            box[key] = datagov.apply(
                db,
                kind=kind,
                grantee_id=gid,
                name=name,
                dataset=dataset,
                fields=fields,
                purpose=purpose,
                basis=basis,
                daily_limit=limit,
                export=export,
                actor=OPS
                if kind in ("agent", "staff", "product")
                else f"{datagov.grantee_name(db, kind, gid, name)}（门户提交）",
                at=t,
                sim=sim,
            )

        at(t_apply, mk)
        if upto == "apply":
            return
        at(t_apply + timedelta(hours=2), lambda t: datagov.submit(db, box[key], OPS, t))
        if upto == "approve":
            return
        dec = t_dec or t_apply + timedelta(days=1)
        if upto == "rejected":
            at(dec, lambda t: datagov.decide(db, box[key], False, note, ADMIN, "admin", t))
            return
        at(dec, lambda t: datagov.decide(db, box[key], True, note, ADMIN, "admin", t))

    def day(n: int) -> str:
        return cn_date(d(n)).isoformat()

    a = agent
    g(
        "政策",
        d(150),
        "agent",
        a["policy-qa"].id,
        "",
        "resident",
        ["age", "hukou", "alone"],
        "判断高龄津贴、独居补贴等政策是否适用",
        "consent",
        400,
        False,
        {"rate": 0.3, "burst_on": [day(9)]},
        "active",
    )
    # 一年前批的，到期前 15 天自动转了复审
    g(
        "养老",
        d(352),
        "agent",
        a["elder-care"].id,
        "",
        "resident",
        ["age", "contact", "alone"],
        "独居老人异常时通知紧急联系人",
        "consent",
        300,
        False,
        {"rate": 0.3},
        "active",
    )
    g(
        "报修",
        d(140),
        "agent",
        a["repair-helper"].id,
        "",
        "order",
        ["content", "house"],
        "创建和查询报修工单",
        "contract",
        800,
        False,
        {"rate": 0.4},
        "active",
    )
    g(
        "速修",
        d(70),
        "provider",
        prov["速修到家"].id,
        "",
        "order",
        ["content", "house", "phone"],
        "上门维修联系居民",
        "contract",
        30,
        False,
        {"burst_on": [day(6)]},
        "active",
    )
    g(
        "晴川",
        d(60),
        "provider",
        prov["晴川颐养"].id,
        "",
        "resident",
        ["age", "health", "house"],
        "居家养老上门服务评估",
        "consent",
        40,
        False,
        {"night_on": [day(3)]},
        "active",
    )
    g(
        "社卫",
        d(55),
        "provider",
        prov["四新社卫"].id,
        "",
        "health",
        ["chronic", "doctor", "name"],
        "家庭医生签约随访",
        "law",
        50,
        False,
        {},
        "active",
    )
    g(
        "家电",
        d(45),
        "listing",
        listing["家电报修小助手"].id,
        "",
        "order",
        ["content"],
        "家电故障初判、生成报修单",
        "contract",
        200,
        False,
        {"rate": 0.5, "scope_on": [day(12)]},
        "active",
    )
    g(
        "催缴明细",
        d(4),
        "listing",
        listing["物业费催缴助手"].id,
        "",
        "resident",
        ["name", "phone", "id_no"],
        "催缴物业费时核对业主身份",
        "contract",
        500,
        False,
        {},
        "apply",
    )
    g(
        "催缴",
        d(4, 15),
        "listing",
        listing["物业费催缴助手"].id,
        "",
        "fee",
        ["status", "amount"],
        "提醒未缴费的业主（只看缴费状态和金额）",
        "contract",
        300,
        False,
        {},
        "approve",
    )
    g(
        "法律",
        d(2),
        "listing",
        listing["社区法律咨询"].id,
        "",
        "resident",
        ["hukou"],
        "租赁纠纷咨询时判断户籍",
        "consent",
        100,
        False,
        {},
        "apply",
    )
    g(
        "楚安",
        d(120),
        "partner",
        None,
        "楚安智能设备有限公司",
        "device",
        ["status", "access"],
        "门禁、烟感设备运维",
        "contract",
        5000,
        False,
        {"daily": 1800},
        "active",
    )
    g(
        "王晓",
        d(90),
        "staff",
        staff["wangxiao"].id,
        "",
        "resident",
        ["age", "house", "alone"],
        "整理独居老人走访名单",
        "contract",
        200,
        True,
        {"daily": 25, "night_on": [day(11)]},
        "active",
    )
    g(
        "积分",
        d(195),
        "partner",
        None,
        "旧版积分商城",
        "resident",
        ["phone"],
        "积分兑换到账短信通知",
        "consent",
        500,
        False,
        {"daily": 40, "retry": 0.6},
        "active",
    )
    g(
        "明细",
        d(8),
        "partner",
        None,
        "汉阳区某保险代理公司",
        "resident",
        ["name", "phone", "age"],
        "老人意外险推荐",
        "contract",
        1000,
        True,
        {},
        "rejected",
        d(7),
        "商业营销用途，居民授权协议不包含，驳回",
    )


# ---------------- 数据产品 ----------------

PRODUCTS = [
    # key、名称、说明、基础表、统计单元、维度、过滤、用到的数据、形式、周期、价格
    (
        "人口",
        "社区人口结构指数",
        "各小区年龄结构、常住人口，每月更新",
        "resident",
        "community",
        ["age_band"],
        {},
        {"resident": ["age", "hukou"]},
        "API + 月报",
        "month",
        3000,
    ),
    (
        "养老",
        "居家养老需求热力",
        "各小区 60 岁以上老人数量与分布，指导养老服务布点",
        "resident",
        "community",
        [],
        {"min_age": 60},
        {"resident": ["age", "alone", "health"]},
        "热力图 + API",
        "month",
        5000,
    ),
    (
        "家电",
        "家电维修需求预测",
        "全区家电报修量按月走势，预测未来 4 周需求",
        "order",
        "district",
        ["month"],
        {"categories": ["家电维修"]},
        {"order": ["content"]},
        "API",
        "month",
        1800,
    ),
    (
        "生鲜",
        "生鲜到家消费规模",
        "全区生鲜到家订单量与客单价",
        "order",
        "district",
        [],
        {"categories": ["生鲜商超"]},
        {"order": ["content", "amount"]},
        "看板",
        "month",
        800,
    ),
    (
        "满意",
        "物业满意度指数",
        "各小区服务满意度、低分原因，每季度一期",
        "survey",
        "community",
        [],
        {},
        {"survey": ["score", "comment"]},
        "季报",
        "quarter",
        2000,
    ),
    (
        "团购",
        "社区团购选品参考",
        "各小区各品类下单量，指导团购选品",
        "order",
        "community",
        ["category"],
        {},
        {"order": ["content", "amount"]},
        "API",
        "month",
        1200,
    ),
    (
        "充电",
        "电动车充电需求分布",
        "各楼栋常住人口，估算夜间充电需求",
        "resident",
        "building",
        [],
        {},
        {"resident": ["age"]},
        "报告",
        "month",
        2500,
    ),
    (
        "托育",
        "儿童托育需求画像",
        "0～6 岁儿童家庭分布和托育意愿（还在设计）",
        "resident",
        "community",
        ["age_band"],
        {},
        {"resident": ["age"]},
        "报告",
        "month",
        0,
    ),
    (
        "改造",
        "老旧小区改造参考",
        "各小区维修工单密度，给改造立项做参考",
        "order",
        "community",
        [],
        {"categories": ["管道疏通", "家电维修", "开锁换锁"]},
        {"order": ["content"]},
        "一次性报告",
        "once",
        8000,
    ),
    (
        "出行",
        "居民年龄分层月报",
        "各小区按年龄段的常住人口变化（早期版本）",
        "resident",
        "community",
        ["age_band"],
        {},
        {"resident": ["age"]},
        "API",
        "month",
        1500,
    ),
]
SUBS = {
    "人口": [("汉阳区民政局", "gov", 41), ("鲜邻生鲜便利店（澍园店）", "merchant", 32)],
    "养老": [("汉阳区民政局", "gov", 41), ("晴川颐养居家养老服务中心", "provider", 34), ("汉阳区卫健局", "gov", 5)],
    "家电": [("武汉速修到家维修服务部", "provider", 14)],
    "出行": [("汉阳老街商户联合会", "merchant", 41)],
}


def _products(db: Session, at, d, box) -> None:
    def make(key, t, row):
        _, name, desc, base, unit, dims, filters, sources, form, cycle, price = row

        def mk(w):
            box["p" + key] = dataprod.create(
                db,
                name=name,
                desc=desc,
                base=base,
                unit=unit,
                dims=dims,
                filters=filters,
                sources=sources,
                form=form,
                cycle=cycle,
                price=price,
                actor=DATA,
                at=w,
            )

        at(t, mk)

    def p(key):
        return box["p" + key]

    def grants(key, t, t_dec):
        at(t, lambda w: dataprod.request_grants(db, p(key), DATA, w))

        def ok(w):
            for g in _pending(db, p(key)):
                datagov.decide(db, g, True, "只出聚合结果，居民授权协议第 4 条", ADMIN, "admin", w)

        if t_dec:
            at(t_dec, ok)

    def flow(key, start, upto, sub_key=None):
        row = next(r for r in PRODUCTS if r[0] == key)
        make(key, d(start), row)
        if upto == "design":
            return
        grants(key, d(start - 1), d(start - 2) if upto != "grant_wait" else None)
        at(d(start - 2, 15), lambda w: dataprod.submit(db, p(key), DATA, w))
        if upto in ("grant_wait", "compliance"):
            return
        at(
            d(start - 3),
            lambda w: dataprod.legal(db, p(key), True, "依据居民授权协议第 4 条，只出聚合结果", "法务 · 周律师", w),
        )
        at(d(start - 3, 15), lambda w: dataprod.verify(db, p(key), "数据组", w))
        if upto == "desens":
            return
        at(d(start - 4), lambda w: dataprod.list_(db, p(key), DATA, w))

    flow("人口", 50, "listed")
    flow("养老", 49, "listed")
    flow("家电", 20, "listed")
    flow("生鲜", 10, "listed")
    flow("满意", 6, "desens")
    flow("团购", 9, "desens")
    flow("充电", 6, "grant_wait")
    flow("托育", 2, "design")
    flow("改造", 5, "compliance")
    # 早期产品：居民授权协议改版后原授权被管理员回收，系统自动下架
    flow("出行", 60, "listed")

    def revoke(w):
        for g in _grants_of(db, p("出行")):
            datagov.revoke(db, g, "居民授权协议 11 月改版，原授权范围不再覆盖按年龄分层对外提供", ADMIN, w)

    at(d(8, 16), revoke)

    for key, subs in SUBS.items():
        for who, kind, ago in subs:

            def sub(w, key=key, who=who, kind=kind):
                dataprod.subscribe(db, p(key), who, kind, cn_date(w), f"{who}（门户下单）", w)

            at(d(ago, 9), sub)


def _grants_of(db: Session, prod: DataProduct) -> list:
    from .models import DataGrant

    return list(
        db.scalars(
            select(DataGrant).where(
                DataGrant.grantee_kind == "product", DataGrant.grantee_id == prod.id, DataGrant.status == "active"
            )
        )
    )


def _pending(db: Session, prod: DataProduct) -> list:
    from .models import DataGrant

    return list(
        db.scalars(
            select(DataGrant).where(
                DataGrant.grantee_kind == "product", DataGrant.grantee_id == prod.id, DataGrant.status == "approve"
            )
        )
    )


# ---------------- 数据资产 ----------------


def _assets(db: Session, at, d, box) -> None:
    def asset(key, t, name, desc, base, purpose, product=None, ext=0):
        def mk(w):
            box["a" + key] = dataasset.create(
                db,
                name=name,
                desc=desc,
                base=base,
                ext_volume=ext,
                purpose=purpose,
                product_id=box["p" + product].id if product else None,
                actor=DATA,
                at=w,
            )

        at(t, mk)

    def a(key):
        return box["a" + key]

    def steps(key, start, owner, note, upto, hours=0, invoice=0):
        at(d(start - 1), lambda w: dataasset.submit_rights(db, a(key), owner, note, DATA, w))
        if upto == "rights":
            return
        at(d(start - 2), lambda w: dataasset.confirm_rights(db, a(key), "法务 · 周律师", w))
        if upto == "compliance":
            return
        at(
            d(start - 3),
            lambda w: dataasset.pass_compliance(db, a(key), "来源合法、有授权，可持续使用", "合规 · 陈静", w),
        )
        if hours:
            at(
                d(start - 4),
                lambda w: dataasset.add_cost(db, a(key), "labor", hours, 0, f"GS-{key}", "数据组整理、清洗", DATA, w),
            )
        if invoice:
            at(
                d(start - 4, 14),
                lambda w: dataasset.add_cost(
                    db, a(key), "purchase", 0, invoice, f"FP{start:04d}{len(key)}", "外包标注服务", DATA, w
                ),
            )
        if upto == "cost":
            return
        at(d(start - 5), lambda w: dataasset.book(db, a(key), "财务 · 王会计", w))

    asset("工单", d(32), "居民服务工单库", "报修、保洁、养老上门等服务工单和客服工单", "orders", "self")
    steps("工单", 32, "self", "服务过程中产生，平台服务协议第 6 条约定归平台", "book", hours=160)
    asset("语料", d(20), "智能体对话语料库", "居民与智能体的问答（脱敏后），用于评测和优化", "conversations", "self")
    steps("语料", 20, "licensed", "居民使用协议第 9 条授权脱敏后用于改进服务", "cost", hours=120, invoice=18000)
    asset("知识", d(40), "知识库政策文档", "整理过的社区政策、办事指南、标准问答", "kb", "self")
    steps("知识", 40, "self", "运营团队整理加工，平台自有", "book", hours=240)
    asset(
        "人口", d(36), "社区人口结构数据集", "脱敏聚合后的人口结构，已做成数据产品对外订阅", "residents", "sale", "人口"
    )
    steps("人口", 36, "self", "居民注册数据，脱敏聚合后平台自有", "book", hours=80)
    asset("养老", d(10), "居家养老需求数据集", "60 岁以上老人分布，做成数据产品", "residents", "sale", "养老")
    steps("养老", 10, "self", "居民注册数据，脱敏聚合后平台自有", "book", hours=60)
    asset("问卷", d(6), "居民满意度问卷", "服务、AI、活动评价与回访记录", "surveys", "self")
    steps("问卷", 6, "self", "平台发起的问卷，平台自有", "rights")
    asset("评测", d(7), "效果评测题库", "基准问答、红队题与人工复核结果", "evals", "self")
    steps("评测", 7, "self", "运营团队编制", "compliance")
    asset("走访", d(4), "网格走访记录", "网格员入户走访记录（街道系统导入）", "external", "self", ext=34000)
    steps("走访", 4, "custody", "街道所有，平台按委托协议代管，没有使用权", "rights")


# ---------------- 结算单往前走 ----------------


def _settle(db: Session, now: datetime, rnd: random.Random) -> None:
    """数据产品的应收结算单：客户确认、到账（模拟），财务对账、审批、开票——几张走到不同环节"""
    rows = list(db.scalars(select(Settlement).where(Settlement.source.like("数据产品 · %")).order_by(Settlement.id)))
    plan = ["done", "pay", "approve", "recon", "confirm"]
    for i, s in enumerate(rows):
        upto = plan[i] if i < len(plan) else "draft"
        t = s.created_at + timedelta(hours=8 + rnd.randint(0, 6))
        if upto == "draft" or t >= now:
            continue
        money.customer_confirm(db, s, s.system_amount, t)
        if upto == "confirm":
            continue
        money.channel_arrive(db, s, s.system_amount, t + timedelta(days=2))
        money.start_recon(db, s, "王会计", t + timedelta(days=2, hours=2))
        if upto == "recon":
            continue
        money.reconcile(db, s, "王会计", t + timedelta(days=2, hours=3))
        if upto == "approve":
            continue
        money.approve(db, s, True, "", ADMIN, "admin", t + timedelta(days=3))
        if upto == "pay":
            continue
        money.pay(db, s, s.system_amount, f"SK{s.id:06d}", "王会计", t + timedelta(days=4))
        money.invoice(db, s, f"4200{s.id:08d}", "王会计", t + timedelta(days=5))
