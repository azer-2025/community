"""定价、额度的演示数据。

- 价目在订单回放之前建好（下单要按当时的单价）：seed_prices。
- 计费客户、每月额度、加量升级、调价单在订单和生态回放之后：seed_quota，用 pricing 里同一套函数按时间回放，
  上个月的账单由 tick 在 1 日出账，再把应收结算单推到不同环节。
"""

from collections.abc import Callable
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import money, pricing, rules
from .fulfil import current_period, period_range
from .models import Account, Community, QuotaPeriod, Settlement
from .timeutil import cn_at, cn_date, cn_day_start

FIRST = cn_at(2026, 3, 1)  # 首发价从 3 月 1 日起
PLAN_INIT = {"trial": (0, 450), "basic": (980, 1500), "pro": (2680, 5000)}  # 月费、月额度（万 token）
MODEL_INIT = {
    "deepseek-v3": (4, 12),
    "qwen-plus": (1.6, 4),
    "qwen-4b": (0.8, 1.6),
    "bge-m3": (0.5, 0),
}
# 每个小区的物业公司（计费客户名）和 10 月起的套餐
PROPERTY = {
    "澍园小区": ("澍园物业服务有限公司", "basic"),
    "江景苑": ("江景苑物业服务中心", "basic"),
    "梧桐里": ("梧桐里物业服务中心", "trial"),
    "锦绣花园": ("锦绣花园物业管理处", "pro"),
    "汉阳老街社区": ("汉阳老街社区物业站", "trial"),
}


def seed_prices(db: Session) -> None:
    for name, (_, price, _) in rules.SERVICES.items():
        pricing.add_item(db, "service", name, name, "次", {"price": price}, FIRST)
    for code, (fee, quota) in PLAN_INIT.items():
        pricing.add_item(db, "plan", code, rules.PLANS[code]["name"], "小区·月", {"fee": fee, "quota": quota}, FIRST)
    for code, (i, o) in MODEL_INIT.items():
        pricing.add_item(db, "model", code, rules.MODELS[code]["name"], "百万 token", {"in": i, "out": o}, FIRST)
    db.flush()


def seed_quota(db: Session, now: datetime) -> None:
    plan: list[tuple[datetime, Callable[[datetime], None]]] = []

    def at(t: datetime, fn: Callable[[datetime], None]) -> None:
        if t < now:
            plan.append((t, fn))

    cur = current_period(now)
    y, m = map(int, cur.split("-"))
    last = f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"
    l0, l1 = period_range(last)
    c0, _ = period_range(cur)
    accs: dict[str, Account] = {}
    n = len(db.scalars(select(Account)).all())
    for c in db.scalars(select(Community).where(Community.active).order_by(Community.id)):
        if c.name not in PROPERTY:
            continue
        name, p = PROPERTY[c.name]
        n += 1
        a = Account(no=f"KH-{n:03d}", name=name, kind="property", community_id=c.id, plan=p, created_at=l0)
        db.add(a)
        db.flush()
        accs[c.name] = a
        pricing.log(
            db, "account", a.id, "王晓", "开通计费账户", f"{rules.PLANS[p]['name']}，按小区里 AI 对话用量扣额度", l0
        )

    def day(base: datetime, d: int, h: float) -> datetime:
        return base + timedelta(days=d - 1, hours=h)

    # 上个月：梧桐里体验版用完降级后买加量包；澍园基础版用完按量计费，月底前升级专业版
    at(day(l0, 15, 2), lambda w: pricing.buy_pack(db, accs["梧桐里"], 1000, "王晓", w))
    at(day(l0, 24, 3), lambda w: pricing.change_plan(db, accs["澍园小区"], "pro", "王晓", w))
    # 本月：锦绣花园预约下月降到基础版
    at(day(c0, 5, 2), lambda w: pricing.change_plan(db, accs["锦绣花园"], "basic", "李运营", w))

    def remind_if_due(w: datetime) -> None:
        account = accs["汉阳老街社区"]
        # 回放时刻可能已进入新账期，只有用量达到提醒条件才写演示记录。
        if pricing.current(db, account, w).state in pricing.STATE_ACTION:
            pricing.remind(db, account, "王晓", w)

    at(now - timedelta(hours=20), remind_if_due)

    # 调价单：各环节都有，测算按当时的真实数据
    def change(t, kind, code, field, new, reason, planned: date, upto, by="王晓", note=""):
        it = pricing.item(db, kind, code)
        box = {}

        def mk(w):
            old = pricing.values_at(it, w)[field]
            first = pricing.earliest(kind, pricing.worse(field, old, new), w)
            box["c"] = pricing.propose(db, it, field, new, reason, max(planned, first), by, w)

        at(t, mk)
        k = {"propose": 0, "measured": 1, "approve": 2, "notice": 3, "live": 3, "rejected": 3}[upto]
        if k >= 1:
            at(t + timedelta(minutes=20), lambda w: pricing.measure(db, box["c"], by, w))
        if k >= 2:
            at(t + timedelta(hours=1), lambda w: pricing.submit(db, box["c"], by, w))
        if k >= 3:
            ok = upto != "rejected"
            at(t + timedelta(hours=20), lambda w: pricing.decide(db, box["c"], ok, note, "陈静", "admin", w))

    today = cn_date(now)
    dd = lambda n: today + timedelta(days=n)  # noqa: E731
    first_next = date(y + (m == 12), m % 12 + 1, 1)
    # 模型
    change(
        cn_day_start(dd(-8)) + timedelta(hours=2),
        "model",
        "qwen-plus",
        "in",
        1.2,
        "百炼 11 月降价，跟进下调让利物业",
        dd(-4),
        "live",
        note="降价对客户有利，同意",
    )
    change(
        cn_day_start(dd(-3)) + timedelta(hours=2),
        "model",
        "bge-m3",
        "in",
        0.4,
        "知识库入库量大的物业反馈向量费贵",
        dd(1),
        "notice",
        by="赵敏",
    )
    change(
        cn_day_start(dd(-2)) + timedelta(hours=3),
        "model",
        "deepseek-v3",
        "out",
        14,
        "上游输出价上调，毛利被压缩",
        first_next,
        "approve",
        by="李运营",
    )
    change(
        cn_day_start(dd(-6)) + timedelta(hours=1),
        "model",
        "deepseek-v3",
        "in",
        6,
        "想拉高企业客户毛利",
        dd(10),
        "rejected",
        note="涨幅 50% 太大，先和重点物业沟通再说",
    )
    change(now - timedelta(hours=3), "model", "qwen-4b", "out", 1.2, "本地节点电费下调", dd(4), "propose", by="李运营")
    # 居民服务
    change(
        cn_day_start(dd(-4)) + timedelta(hours=2),
        "service",
        "日常保洁 3 小时",
        "price",
        160,
        "服务商结算价上调，保洁员工时成本涨 6%",
        dd(4),
        "notice",
    )
    change(
        cn_day_start(dd(-1)) + timedelta(hours=1),
        "service",
        "空调清洗",
        "price",
        99,
        "双 11 期间降价冲量",
        dd(2),
        "approve",
        by="李运营",
    )
    change(
        cn_day_start(dd(-1)) + timedelta(hours=4),
        "service",
        "代取快递",
        "price",
        6,
        "跑腿单量少，降价拉使用",
        dd(3),
        "measured",
    )
    change(
        now - timedelta(hours=5),
        "service",
        "康复护理",
        "price",
        168,
        "护理员持证上岗成本上升",
        dd(8),
        "propose",
        by="赵敏",
    )
    # 套餐
    change(
        cn_day_start(dd(-2)) + timedelta(hours=1),
        "plan",
        "basic",
        "fee",
        1080,
        "基础版额度从 1000 万提到 1500 万后一直没调价",
        first_next,
        "approve",
        by="李运营",
    )
    change(
        cn_day_start(dd(-1)) + timedelta(hours=2),
        "plan",
        "trial",
        "quota",
        300,
        "体验版两个小区都用超了，降额度引导升级",
        first_next,
        "measured",
    )

    for t0, fn in sorted(plan, key=lambda x: x[0]):
        pricing.tick(db, t0)
        fn(t0)
    pricing.tick(db, now)
    db.flush()

    # 上个月的应收结算单推到不同环节：客户确认、到账、对账、审批、收款、开票
    qps = db.scalars(
        select(QuotaPeriod)
        .where(QuotaPeriod.period == last, QuotaPeriod.settlement_id.is_not(None))
        .order_by(QuotaPeriod.id)
    )
    t = l1 + timedelta(hours=10)
    stages = {
        "澍园物业服务有限公司": "done",
        "江景苑物业服务中心": "approve",
        "梧桐里物业服务中心": "pay",
        "锦绣花园物业管理处": "diff",
        "武汉知行智能科技有限公司": "done",
        "楚天数智信息技术有限公司": "recon",
    }
    for i, qp in enumerate(qps):
        s: Settlement = qp.settlement
        upto = stages.get(qp.account.name, "draft")
        w = t + timedelta(hours=i)
        if upto == "draft":
            continue
        money.customer_confirm(db, s, s.system_amount, w + timedelta(hours=8))
        money.channel_arrive(db, s, round(s.system_amount - (12 if upto == "diff" else 0), 2), w + timedelta(hours=26))
        if upto == "diff":
            s.diff_note = "到账少 ¥12：客户对公转账时扣了手续费"
        money.start_recon(db, s, "王会计", w + timedelta(hours=27))
        if upto == "recon":
            continue
        if not money.reconcile(db, s, "王会计", w + timedelta(hours=28)) or upto == "approve":
            continue
        money.approve(db, s, True, "", "陈静", "admin", w + timedelta(hours=30))
        if upto == "pay":
            continue
        money.pay(db, s, s.system_amount, f"SK{s.id:06d}", "王会计", w + timedelta(hours=40))
        money.invoice(db, s, f"4200{s.id:08d}", "王会计", w + timedelta(hours=44))
    db.flush()
