"""产品与套餐定价、套餐额度、Token 定价。

- 价目（PriceItem）按版本存，按时间取：居民下单按下单那一刻的单价，月初发额度按月初的套餐价，Token 按当天的价计费。
- 调价单（PriceChange）：提出 → 测算影响（按最近 30 天真实订单 / 上个账期真实用量算）→ 审批（管理员）→ 公示 → 到生效日自动生效。
- 用量按已有对话记录算：每个小区每天各智能体的对话轮数（DailyStat）× 每轮 Token（从对话样本按字数估）；
  开发者按第三方智能体的调用（ListingDay）算。
- 每个客户每月一张额度（QuotaPeriod）：过 80% 提醒、用完按套餐策略（按量计费 / 降级），加量包、升级立即生效，降级下月生效；
  月底出账生成应收结算单。超阈值的提醒按当时的时间补记（tick）。
"""

from collections import defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import qualify, rules
from .fulfil import FlowError, current_period, log, period_range
from .models import (
    Account,
    Agent,
    Conversation,
    DailyStat,
    Listing,
    ListingDay,
    PriceChange,
    PriceItem,
    PriceVersion,
    QuotaPeriod,
    ServiceOrder,
    Settlement,
)
from .timeutil import CN, cn_date, cn_day_start

SYSTEM = "系统"
WAN = 10000


# ---------------- 价目 ----------------


def item(db: Session, kind: str, code: str) -> PriceItem:
    it = db.scalar(select(PriceItem).where(PriceItem.kind == kind, PriceItem.code == code))
    if not it:
        raise FlowError("没有这个价目")
    return it


def values_at(it: PriceItem, at: datetime) -> dict:
    """at 那一刻生效的取值；at 早于首个版本时按首个版本"""
    cur = it.versions[0].values
    for v in it.versions:
        if v.effective_at <= at:
            cur = v.values
    return cur


def price_of(db: Session, kind: str, code: str, field: str, at: datetime) -> float:
    return values_at(item(db, kind, code), at)[field]


def add_item(db: Session, kind: str, code: str, name: str, unit: str, values: dict, at: datetime) -> PriceItem:
    it = PriceItem(kind=kind, code=code, name=name, unit=unit)
    db.add(it)
    db.flush()
    db.add(PriceVersion(item_id=it.id, values=values, effective_at=at, note="首发价"))
    db.flush()
    db.refresh(it)
    return it


def margin(it: PriceItem, vals: dict) -> float | None:
    """模型毛利率：按输入:输出 = 3:1 加权；套餐、居民服务的成本不在这里算"""
    if it.kind != "model":
        return None
    m = rules.MODELS[it.code]
    price = vals["in"] * 3 + vals["out"]
    return (price - m["in_cost"] * 3 - m["out_cost"]) / price if price else None


# ---------------- 用量：按对话记录算 Token ----------------


def agent_profiles(db: Session) -> dict[int, dict]:
    """每个智能体平均每轮的 Token：从对话样本按字数估（输入含系统提示、知识库片段、前几轮对话）"""
    tpc = rules.TOKEN_PER_CHAR
    convs: dict[int, list] = defaultdict(list)
    for c in db.scalars(select(Conversation)):
        convs[c.agent_id].append(c.turns)
    out: dict[int, dict] = {}
    agents = list(db.scalars(select(Agent)))
    for a in agents:
        v = a.current_version
        prompt = len(v.prompt) if v else 0
        kb = bool(v and v.kb_ids)
        ins = outs = embs = n = 0.0
        for turns in convs[a.id]:
            hist = 0
            for t in turns:
                q, ans = len(t.get("q", "")), len(t.get("a", ""))
                ins += rules.SYS_TOKENS + (prompt + hist + q) * tpc + (rules.KB_TOKENS if kb else 0)
                outs += ans * tpc
                embs += q * tpc if kb else 0
                hist += q + ans
                n += 1
        out[a.id] = {
            "model": rules.AGENT_MODEL.get(a.code, rules.DEFAULT_AGENT_MODEL),
            "n": n,
            "in": ins / n if n else 0,
            "out": outs / n if n else 0,
            "embed": embs / n if n else 0,
        }
    sampled = [p for p in out.values() if p["n"]]
    for p in out.values():  # 没有对话样本的按全部样本的平均
        if not p["n"] and sampled:
            for k in ("in", "out", "embed"):
                p[k] = sum(x[k] for x in sampled) / len(sampled)
    return out


Usage = dict[date, dict[str, list[float]]]  # 天 → 模型 → [输入, 输出]


def usage_days(db: Session, acc: Account, start: date, end: date, prof: dict | None = None) -> Usage:
    """[start, end] 每天各模型的 Token"""
    days: Usage = defaultdict(lambda: defaultdict(lambda: [0.0, 0.0]))
    if acc.kind == "property":
        prof = prof or agent_profiles(db)
        rows = db.scalars(
            select(DailyStat).where(
                DailyStat.community_id == acc.community_id, DailyStat.day >= start, DailyStat.day <= end
            )
        )
        for r in rows:
            p = prof.get(r.agent_id)
            if not p or not r.turns:
                continue
            d = days[r.day]
            d[p["model"]][0] += r.turns * p["in"]
            d[p["model"]][1] += r.turns * p["out"]
            if p["embed"]:
                d[rules.EMBED_MODEL][0] += r.turns * p["embed"]
    else:
        rows = db.execute(
            select(ListingDay, Listing.model)
            .join(Listing, Listing.id == ListingDay.listing_id)
            .where(Listing.developer_id == acc.developer_id, ListingDay.day >= start, ListingDay.day <= end)
        )
        for r, model in rows:
            d = days[r.day]
            d[model][0] += r.in_tokens
            d[model][1] += r.out_tokens
    return days


# ---------------- 额度 ----------------


def plan_at(qp: QuotaPeriod, at: datetime) -> tuple[str, float]:
    """at 那一刻的套餐和月额度（万 token）：月初发放的，之后升级过就按升级后的"""
    plan, quota = qp.plan, qp.quota
    for u in qp.upgrades:
        if datetime.fromisoformat(u["at"]) <= at:
            plan, quota = u["to"], u["quota"]
    return plan, quota


def cap_at(qp: QuotaPeriod, at: datetime) -> float:
    """at 那一刻的可用额度（Token）= 月额度 + 已买的加量包"""
    _, quota = plan_at(qp, at)
    extra = sum(p["wan"] for p in qp.packs if datetime.fromisoformat(p["at"]) <= at)
    return (quota + extra) * WAN


def _state(policy: str, covered: float, cap: float) -> str:
    if policy == "payg":
        return "payg"
    if cap and covered >= cap - 0.5:
        return policy  # overage / degrade
    if cap and covered >= cap * rules.QUOTA_WARN:
        return "warn"
    return "normal"


def _when(d: date, frac: float, floor: datetime | None, now: datetime) -> datetime:
    """一天里用量到某个比例的时刻：按北京时间 8 点到 22 点均匀用掉估"""
    t = cn_day_start(d) + timedelta(hours=8 + 14 * min(max(frac, 0), 1))
    if floor and t <= floor:
        t = floor + timedelta(minutes=1)
    return min(t, now)


def meter(
    db: Session, qp: QuotaPeriod, now: datetime, prof: dict | None = None, quota_override: float | None = None
) -> dict:
    """把这个月到 now 为止的用量按天走一遍：额度内的、超出的（按当天的 Token 价计费）、状态在哪天变的"""
    acc = qp.account
    start, end = period_range(qp.period)
    upto = min(now, end)
    days = usage_days(db, acc, cn_date(start), cn_date(upto - timedelta(seconds=1)), prof)
    tier = rules.TOKEN_TIER[acc.kind]
    items = {it.code: it for it in db.scalars(select(PriceItem).where(PriceItem.kind == "model"))}
    covered = used = 0.0
    bill: dict[str, dict] = defaultdict(lambda: {"in": 0.0, "out": 0.0, "amount": 0.0})
    degraded = 0.0
    trans: list[tuple[datetime, str]] = []
    daily = []
    state = None
    for d in sorted(days):
        usage = days[d]
        day_end = min(cn_day_start(d + timedelta(days=1)), upto)
        plan, _ = plan_at(qp, day_end)
        policy = rules.PLANS[plan]["policy"]
        cap = quota_override * WAN if quota_override is not None else cap_at(qp, day_end)
        total = sum(i + o for i, o in usage.values())
        if state is None:
            state = _state(policy, covered, cap)
        room = max(0.0, cap - covered) if policy != "payg" else 0.0
        cov = min(room, total)
        over = total - cov
        f = over / total if total else 0
        # 这一天里状态变化的时刻（先过 80% 再用完）
        if policy != "payg" and total:
            warn_line = cap * rules.QUOTA_WARN
            if covered < warn_line <= covered + cov and state == "normal":
                trans.append((d, (warn_line - covered) / total, "warn"))
            if room > 0 and over > 0:
                trans.append((d, room / total, policy))
        covered += cov
        used += total
        state = _state(policy, covered, cap)
        daily.append({"day": d.isoformat(), "tokens": round(total), "over": round(over)})
        if not over:
            continue
        price_t = cn_day_start(d)
        for model, (i, o) in usage.items():
            b = bill[model]
            b["in"] += i * f
            b["out"] += o * f
            if policy == "degrade":
                degraded += (i + o) * f
                continue
            v = values_at(items[model], price_t)
            b["amount"] += (i * f * v["in"] + o * f * v["out"]) / 1e6 * tier
    plan, quota = plan_at(qp, upto)
    cap = quota_override * WAN if quota_override is not None else cap_at(qp, upto)
    final = _state(rules.PLANS[plan]["policy"], covered, cap)
    return {
        "used": used,
        "covered": covered,
        "cap": cap,
        "ratio": covered / cap if cap else None,
        "state": final,
        "plan": plan,
        "quota": quota,
        "billable": {k: {kk: round(vv, 2) for kk, vv in v.items()} for k, v in bill.items() if v["in"] or v["out"]},
        "over_amount": round(sum(b["amount"] for b in bill.values()), 2),
        "degraded": degraded,
        "trans": trans,
        "daily": daily,
    }


def _issue(db: Session, acc: Account, period: str, at: datetime) -> QuotaPeriod:
    start, _ = period_range(period)
    issue_at = max(start, acc.created_at)
    if acc.next_plan:
        log(
            db,
            "account",
            acc.id,
            SYSTEM,
            "按预约换套餐",
            f"{rules.PLANS[acc.plan]['name']} → {rules.PLANS[acc.next_plan]['name']}",
            issue_at,
        )
        acc.plan, acc.next_plan = acc.next_plan, None
    if acc.plan == "payg":
        fee, quota = 0.0, 0.0
    else:
        v = values_at(item(db, "plan", acc.plan), issue_at)
        fee, quota = v["fee"], v["quota"]
    qp = QuotaPeriod(
        account_id=acc.id,
        period=period,
        plan=acc.plan,
        fee=fee,
        quota=quota,
        state="payg" if acc.plan == "payg" else "normal",
        issued_at=issue_at,
        logged_until=issue_at,
    )
    qp.account = acc
    db.add(qp)
    db.flush()
    if acc.plan != "payg":  # 按量的没有额度可发
        note = f"{rules.PLANS[acc.plan]['name']}：月额度 {quota:g} 万 token，月费 ¥{fee:g}"
        log(db, "account", acc.id, SYSTEM, f"{int(period[5:])} 月额度发放", note, issue_at)
    return qp


def current(db: Session, acc: Account, at: datetime) -> QuotaPeriod:
    qp = db.scalar(
        select(QuotaPeriod).where(QuotaPeriod.account_id == acc.id, QuotaPeriod.period == current_period(at))
    )
    if not qp:
        raise FlowError("这个月的额度还没发放")
    return qp


STATE_ACTION = {
    "warn": ("用量过 80%，已提醒", "短信 + 物业后台站内信，建议买加量包或升级套餐"),
    "overage": ("额度用完", "执行超额策略：超出部分按 Token 标准价计费，月底随账单收"),
    "degrade": ("额度用完", "执行超额策略：降到本地小模型回答，不另收费；买加量包或升级后恢复"),
}


def _follow(db: Session, qp: QuotaPeriod, now: datetime, prof: dict) -> int:
    """按用量补记状态变化（过 80%、用完）；已经记到 logged_until 的不重复记"""
    m = meter(db, qp, now, prof)
    n = 0
    for d, frac, st in m["trans"]:
        at = _when(d, frac, None, now)
        if at <= (qp.logged_until or qp.issued_at) or st == qp.state:
            continue
        if st == "warn" and qp.state != "normal":
            continue
        title, note = STATE_ACTION[st]
        log(db, "account", qp.account_id, SYSTEM, title, note, at)
        qp.state, qp.logged_until = st, at
        qp.was_out = qp.was_out or st in ("overage", "degrade")
        n += 1
    return n


def _bill(db: Session, qp: QuotaPeriod, at: datetime, prof: dict) -> None:
    """月底出账：月费 + 升级补差 + 加量包 + 超额 / 按量 → 应收结算单"""
    _, end = period_range(qp.period)
    m = meter(db, qp, end, prof)
    lines = []
    if qp.fee:
        lines.append(
            {"kind": "fee", "name": f"套餐月费 · {rules.PLANS[qp.plan]['name']}", "amount": qp.fee, "note": ""}
        )
    for u in qp.upgrades:
        lines.append(
            {
                "kind": "upgrade",
                "name": f"升级到{rules.PLANS[u['to']]['name']}补差",
                "amount": u["amount"],
                "note": u["note"],
            }
        )
    for p in qp.packs:
        lines.append({"kind": "pack", "name": f"加量包 {p['wan']:g} 万 token", "amount": p["amount"], "note": ""})
    kind = "usage" if qp.plan == "payg" else "overage"
    for model, b in m["billable"].items():
        if not b["amount"]:
            continue
        lines.append(
            {
                "kind": kind,
                "name": f"{rules.MODELS[model]['name']} {rules.BILL_LINE_KINDS[kind]}",
                "amount": round(b["amount"], 2),
                "note": f"输入 {b['in'] / WAN:.1f} 万 / 输出 {b['out'] / WAN:.1f} 万 token",
                "model": model,
                "in": b["in"],
                "out": b["out"],
            }
        )
    qp.bill = lines
    qp.amount = round(sum(x["amount"] for x in lines), 2)
    qp.billed_at = at
    acc = qp.account
    if qp.amount <= 0:
        if qp.plan != "payg":
            log(db, "account", acc.id, SYSTEM, f"{int(qp.period[5:])} 月出账", "本月没有应收", at)
        return
    from .money import _settle_no  # 结算单编号和分润那边共用一套

    s = Settlement(
        no=_settle_no(db, qp.period),
        period=qp.period,
        direction="in",
        party=acc.name,
        source=f"套餐与 Token · {acc.no} {int(qp.period[5:])} 月账单",
        system_amount=qp.amount,
        created_at=at,
    )
    db.add(s)
    db.flush()
    qp.settlement_id = s.id
    detail = "；".join(f"{x['name']} ¥{x['amount']:g}" for x in lines)
    log(
        db,
        "account",
        acc.id,
        SYSTEM,
        f"{int(qp.period[5:])} 月出账",
        f"应收 ¥{qp.amount:g}（{detail}），结算单 {s.no}",
        at,
    )
    log(db, "settle", s.id, SYSTEM, "生成结算单", f"{acc.name} {qp.period} 月账单：{detail}；已推送给客户确认", at)


def _next_period(period: str) -> str:
    y, m = map(int, period.split("-"))
    return f"{y + (m == 12)}-{m % 12 + 1:02d}"


def tick(db: Session, now: datetime) -> int:
    """到点的调价生效；按月发额度；按用量补记 80% 提醒、用完；上个月的出账"""
    n = 0
    due = db.scalars(
        select(PriceChange)
        .where(PriceChange.status == "notice", PriceChange.effective_at <= now)
        .order_by(PriceChange.effective_at)
    )
    for c in due:
        _take_effect(db, c)
        n += 1
    prof = None
    for acc in db.scalars(select(Account).where(Account.created_at <= now).order_by(Account.id)):
        last = db.scalar(
            select(QuotaPeriod).where(QuotaPeriod.account_id == acc.id).order_by(QuotaPeriod.period.desc()).limit(1)
        )
        p = _next_period(last.period) if last else current_period(acc.created_at)
        while p <= current_period(now):
            _issue(db, acc, p, now)
            n += 1
            p = _next_period(p)
        for qp in db.scalars(
            select(QuotaPeriod)
            .where(QuotaPeriod.account_id == acc.id, QuotaPeriod.billed_at.is_(None))
            .order_by(QuotaPeriod.period)
        ):
            prof = prof or agent_profiles(db)
            _, end = period_range(qp.period)
            n += _follow(db, qp, min(now, end), prof)
            if end + timedelta(hours=1) <= now:
                _bill(db, qp, end + timedelta(hours=1), prof)
                n += 1
    return n


# ---------------- 额度上的操作 ----------------


def _need_plan(qp: QuotaPeriod, at: datetime) -> str:
    plan, _ = plan_at(qp, at)
    if plan == "payg":
        raise FlowError("开发者按量计费没有额度，不能加量或换套餐")
    return plan


def buy_pack(db: Session, acc: Account, wan: float, actor: str, at: datetime) -> None:
    qp = current(db, acc, at)
    _need_plan(qp, at)
    if wan not in rules.PACK_SIZES:
        raise FlowError(f"加量包只有 {'、'.join(f'{x:g}' for x in rules.PACK_SIZES)} 万 token 几档")
    amount = round(wan * rules.PACK_PRICE, 2)
    qp.packs = [*qp.packs, {"at": at.isoformat(), "wan": wan, "amount": amount}]
    _restore(db, qp, at, f"加量包 {wan:g} 万 token，¥{amount:g} 随月账单收，本月有效", actor)


def _restore(db: Session, qp: QuotaPeriod, at: datetime, note: str, actor: str, title: str = "") -> None:
    db.flush()
    m = meter(db, qp, at)
    before = qp.state
    qp.state, qp.logged_until = m["state"], at
    restored = before in ("overage", "degrade") and m["state"] not in ("overage", "degrade")
    log(db, "account", qp.account_id, actor, title or ("买加量包，额度恢复" if restored else "买加量包"), note, at)


def change_plan(db: Session, acc: Account, plan: str, actor: str, at: datetime) -> str:
    """升级立即生效（按本月剩余天数补差，本月额度换成新套餐的）；降级下个账期起生效"""
    if plan not in rules.PLAN_ORDER:
        raise FlowError("没有这个套餐")
    qp = current(db, acc, at)
    now_plan = _need_plan(qp, at)
    order = rules.PLAN_ORDER
    if plan == now_plan:
        if not acc.next_plan:
            raise FlowError("已经是这个套餐")
        log(db, "account", acc.id, actor, "取消降级预约", f"下月继续用{rules.PLANS[plan]['name']}", at)
        acc.next_plan = None
        return "cancel"
    if order.index(plan) < order.index(now_plan):
        acc.next_plan = plan
        log(
            db,
            "account",
            acc.id,
            actor,
            "预约降级",
            f"{rules.PLANS[now_plan]['name']} → {rules.PLANS[plan]['name']}，{_next_period(qp.period)} 起生效；本月照常",
            at,
        )
        return "later"
    _, end = period_range(qp.period)
    start, _ = period_range(qp.period)
    days = (end - start).days
    left = max(0.0, (end - at).total_seconds() / 86400)
    old = qp.upgrades[-1]["fee"] if qp.upgrades else qp.fee
    new = values_at(item(db, "plan", plan), at)
    amount = round(max(0.0, new["fee"] - old) * left / days, 2)
    note = f"本月剩 {left:.1f} 天，按 (¥{new['fee']:g} - ¥{old:g}) × {left:.1f}/{days} 补差 ¥{amount:g}；本月额度换成 {new['quota']:g} 万"
    qp.upgrades = [
        *qp.upgrades,
        {
            "at": at.isoformat(),
            "from": now_plan,
            "to": plan,
            "quota": new["quota"],
            "fee": new["fee"],
            "amount": amount,
            "note": note,
        },
    ]
    acc.plan, acc.next_plan = plan, None
    _restore(db, qp, at, note, actor, f"升级到{rules.PLANS[plan]['name']}")
    return "now"


def remind(db: Session, acc: Account, actor: str, at: datetime) -> None:
    qp = current(db, acc, at)
    if qp.state not in ("warn", "overage", "degrade"):
        raise FlowError("用量还没过 80%，不用提醒")
    log(db, "account", acc.id, actor, "再次提醒客户", "短信 + 物业后台站内信：建议买加量包或升级套餐", at)


# ---------------- 调价 ----------------


def worse(field: str, old: float, new: float) -> bool:
    """对客户不利的调整：涨价，或者减额度"""
    return new < old if field == "quota" else new > old


def notice_days(kind: str, up: bool) -> int:
    return rules.NOTICE_DAYS_UP[kind] if up else rules.NOTICE_DAYS_DOWN


def earliest(kind: str, up: bool, at: datetime) -> date:
    """最早能生效的日期：今天 + 公示天数；套餐还要落在某月 1 日"""
    d = cn_date(at) + timedelta(days=notice_days(kind, up))
    if kind == "plan" and d.day != 1:
        d = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
    return d


def _open_change(db: Session, it: PriceItem) -> PriceChange | None:
    return db.scalar(
        select(PriceChange).where(PriceChange.item_id == it.id, PriceChange.status.in_(rules.CHANGE_OPEN)).limit(1)
    )


def propose(
    db: Session, it: PriceItem, field: str, new: float, reason: str, planned_on: date, actor: str, at: datetime
) -> PriceChange:
    if field not in rules.PRICE_FIELDS[it.kind]:
        raise FlowError("这个价目没有这一项")
    if it.kind == "model" and field == "out" and rules.MODELS[it.code]["kind"] == "embed":
        raise FlowError("向量模型只收输入价")
    if _open_change(db, it):
        raise FlowError("这个价目已经有一张在走流程的调价单，先处理完或撤回")
    if not reason.strip():
        raise FlowError("写一下调价原因")
    if new <= 0:
        raise FlowError("价格要大于 0")
    if field == "quota" and new != int(new):
        raise FlowError("额度按整数万 token")
    old = values_at(it, at)[field]
    if abs(new - old) < 1e-9:
        raise FlowError("新价格和现在一样")
    if it.kind == "model":
        cost = rules.MODELS[it.code][f"{field}_cost"]
        if new < cost:
            raise FlowError(f"低于成本价 {cost:g} 元 / 百万 token，不能卖")
    up = worse(field, old, new)
    first = earliest(it.kind, up, at)
    if planned_on < first:
        why = f"{'涨价 / 减额度' if up else '降价 / 加额度'}要公示 {notice_days(it.kind, up)} 天"
        raise FlowError(f"{why}{'，套餐从某月 1 日起变' if it.kind == 'plan' else ''}，最早 {first:%Y-%m-%d} 生效")
    if it.kind == "plan" and planned_on.day != 1:
        raise FlowError("套餐价和额度只能从某月 1 日起变")
    ym = f"{(at + CN):%y%m}"
    n = db.scalar(select(func.count(PriceChange.id)).where(PriceChange.no.like(f"TJ-{ym}-%"))) or 0
    c = PriceChange(
        no=f"TJ-{ym}-{n + 1:02d}",
        item_id=it.id,
        field=field,
        old=old,
        new=new,
        reason=reason.strip(),
        planned_on=planned_on,
        proposer=actor,
        created_at=at,
    )
    c.item = it
    db.add(c)
    db.flush()
    label = rules.PRICE_FIELDS[it.kind][field]
    log(
        db,
        "price",
        c.id,
        actor,
        "提出调价",
        f"{it.name} {label} {old:g} → {new:g}，计划 {planned_on:%m-%d} 生效；{reason}",
        at,
    )
    return c


def _need(c: PriceChange, *status: str) -> None:
    if c.status not in status:
        allowed = "、".join(rules.CHANGE_STATUS[s] for s in status)
        raise FlowError(f"现在是「{rules.CHANGE_STATUS[c.status]}」，只有「{allowed}」才能这样操作")


def measure(db: Session, c: PriceChange, actor: str, at: datetime) -> dict:
    _need(c, "propose", "measured")
    c.impact = impact(db, c, at)
    c.status, c.measured_at = "measured", at
    log(db, "price", c.id, SYSTEM, "测算影响", c.impact["summary"], at)
    return c.impact


def submit(db: Session, c: PriceChange, actor: str, at: datetime) -> None:
    _need(c, "measured")
    c.status = "approve"
    log(db, "price", c.id, actor, "提交审批", "", at)


def decide(db: Session, c: PriceChange, ok: bool, note: str, actor: str, role: str, at: datetime) -> None:
    _need(c, "approve")
    if role not in rules.PRICE_APPROVER_ROLES:
        raise FlowError("调价审批要管理员来做")
    c.decided_by, c.decided_at, c.opinion = actor, at, note
    if not ok:
        if not note.strip():
            raise FlowError("驳回要写原因")
        c.status = "rejected"
        log(db, "price", c.id, actor, "审批驳回", note, at)
        return
    first = earliest(c.item.kind, worse(c.field, c.old, c.new), at)
    eff = max(c.planned_on, first)
    c.effective_at = cn_day_start(eff)
    c.status = "notice"
    later = f"（按审批时间重算公示期，从计划的 {c.planned_on:%m-%d} 推到 {eff:%m-%d}）" if eff > c.planned_on else ""
    who = rules.PRICE_KINDS[c.item.kind]
    log(db, "price", c.id, actor, "审批通过，开始公示", f"{eff:%Y-%m-%d} 起生效{later}；{note}".rstrip("；"), at)
    tell = {
        "service": "居民端价目页公示 + 已下单居民不受影响",
        "plan": "短信 + 物业后台通知在用客户",
        "model": "短信 + 合作方门户公告",
    }
    log(db, "price", c.id, SYSTEM, "发调价通知", f"{who}：{tell[c.item.kind]}", at)


def withdraw(db: Session, c: PriceChange, note: str, actor: str, at: datetime) -> None:
    _need(c, *rules.CHANGE_OPEN)
    c.status = "withdrawn"
    log(db, "price", c.id, actor, "撤回调价", note, at)


def _take_effect(db: Session, c: PriceChange) -> None:
    it = c.item
    vals = {**values_at(it, c.effective_at), c.field: c.new}
    db.add(PriceVersion(item_id=it.id, values=vals, effective_at=c.effective_at, change_id=c.id, note=c.reason[:120]))
    c.status = "live"
    db.flush()
    db.refresh(it)
    log(
        db,
        "price",
        c.id,
        SYSTEM,
        "新价格生效",
        f"{rules.PRICE_FIELDS[it.kind][c.field]} {c.old:g} → {c.new:g}",
        c.effective_at,
    )


# ---------------- 测算影响（按真实数据） ----------------


def _last_period(at: datetime) -> str:
    y, m = map(int, current_period(at).split("-"))
    return f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"


def impact(db: Session, c: PriceChange, at: datetime) -> dict:
    it = c.item
    diff = c.new - c.old
    if it.kind == "service":
        since = at - timedelta(days=rules.MEASURE_DAYS)
        orders = list(
            db.scalars(
                select(ServiceOrder).where(
                    ServiceOrder.service == it.code,
                    ServiceOrder.status == "closed",
                    ServiceOrder.closed_at >= since,
                    ServiceOrder.closed_at < at,
                )
            )
        )
        active = db.scalar(
            select(func.count(ServiceOrder.id)).where(
                ServiceOrder.service == it.code, ServiceOrder.status.in_(rules.ORDER_ACTIVE)
            )
        )
        prov = plat = 0.0
        for o in orders:
            r = qualify.rate_for(o.provider, current_period(o.closed_at)) if o.provider else None
            r = rules.SHARE_RATE_DEFAULT if r is None else r
            prov += diff * r
            plat += diff * (1 - r - rules.PROPERTY_RATE)
        out = {
            "orders": len(orders),
            "residents": len({(o.community_id, o.resident) for o in orders}),
            "resident_delta": round(diff * len(orders), 2),
            "provider_delta": round(prov, 2),
            "property_delta": round(diff * rules.PROPERTY_RATE * len(orders), 2),
            "platform_delta": round(plat, 2),
            "active": active,
        }
        out["summary"] = (
            f"近 30 天 {out['orders']} 单、{out['residents']} 位居民：居民月支出 {_signed(out['resident_delta'])}，"
            f"服务商 {_signed(out['provider_delta'])}，物业 {_signed(out['property_delta'])}，平台 {_signed(out['platform_delta'])}；"
            f"在途 {active} 单按原价"
        )
        return out
    last = _last_period(at)
    if it.kind == "plan":
        accs = list(db.scalars(select(Account).where(or_(Account.plan == it.code, Account.next_plan == it.code))))
        out = {"customers": len(accs), "names": [a.name for a in accs], "period": last}
        if c.field == "fee":
            out["monthly"] = round(diff * len(accs), 2)
            out["summary"] = (
                f"在用 {len(accs)} 个客户，月收入 {_signed(out['monthly'])}（正在用的本月不变，下个账期起按新价）"
            )
            return out
        before = after = 0
        delta = 0.0
        rows = []
        for a in accs:
            qp = db.scalar(select(QuotaPeriod).where(QuotaPeriod.account_id == a.id, QuotaPeriod.period == last))
            if not qp:
                continue
            _, end = period_range(last)
            m0 = meter(db, qp, end, quota_override=c.old)
            m1 = meter(db, qp, end, quota_override=c.new)
            before += m0["used"] > c.old * WAN
            after += m1["used"] > c.new * WAN
            delta += m1["over_amount"] - m0["over_amount"]
            rows.append(
                {"name": a.name, "used": round(m0["used"] / WAN, 1), "out_old": _out_day(m0), "out_new": _out_day(m1)}
            )
        out.update({"exceed_before": before, "exceed_after": after, "monthly": round(delta, 2), "usage": rows})
        days = "、".join(
            f"{r['name']} {r['out_old'] or '没用完'} → {r['out_new'] or '没用完'}"
            for r in rows
            if r["out_old"] != r["out_new"]
        )
        out["summary"] = (
            f"按 {last} 真实用量：用完额度的客户 {before} → {after} 个"
            + (f"；用完的日子 {days}" if days else "")
            + f"；超额收入 {_signed(out['monthly'])} / 月"
        )
        return out
    # 模型：上个账期的可计费 Token（物业超额部分 + 开发者按量）× 价差 × 客户类型系数
    side = c.field
    total = 0.0
    cust = 0
    billable = 0.0
    delta = 0.0
    names = []
    for qp in db.scalars(select(QuotaPeriod).where(QuotaPeriod.period == last)):
        _, end = period_range(last)
        m = meter(db, qp, end)
        days = usage_days(db, qp.account, *(cn_date(x) for x in (period_range(last)[0], end - timedelta(seconds=1))))
        total += sum(u.get(it.code, [0, 0])[0 if side == "in" else 1] for u in days.values())
        b = m["billable"].get(it.code)
        if not b or not b[side] or (qp.plan != "payg" and rules.PLANS[m["plan"]]["policy"] == "degrade"):
            continue
        cust += 1
        names.append(qp.account.name)
        billable += b[side]
        delta += b[side] * diff / 1e6 * rules.TOKEN_TIER[qp.account.kind]
    m = rules.MODELS[it.code]
    vals = {**values_at(it, at), side: c.new}
    out = {
        "period": last,
        "customers": cust,
        "names": names,
        "tokens": round(total),
        "billable": round(billable),
        "monthly": round(delta, 2),
        "margin_old": margin(it, values_at(it, at)),
        "margin_new": margin(it, vals),
        "cost": m[f"{side}_cost"],
    }
    warn = (
        f"；毛利率降到 {out['margin_new'] * 100:.0f}%，低于 {rules.MODEL_MARGIN_WARN * 100:.0f}% 预警线"
        if out["margin_new"] is not None and out["margin_new"] < rules.MODEL_MARGIN_WARN
        else ""
    )
    out["summary"] = (
        f"按 {last} 真实用量：{it.name}{'输入' if side == 'in' else '输出'} {total / WAN:,.0f} 万 token，"
        f"其中计费的 {billable / WAN:,.1f} 万（{cust} 个客户），月收入 {_signed(out['monthly'])}{warn}"
    )
    return out


def _out_day(m: dict) -> str | None:
    d = next((d for d, _, st in m["trans"] if st in ("overage", "degrade")), None)
    return f"{d:%m-%d}" if d else None


def _signed(v: float) -> str:
    return f"{'+' if v >= 0 else '-'}¥{abs(v):,.2f}".replace(".00", "")
