"""算力利用率 + 闲时出租。

利用率不存，按平台真实的 AI 负载现算：
- 每个小区每天各智能体的对话轮数（DailyStat）× 每轮 Token（pricing.agent_profiles，从对话样本按字数估），
  开发者智能体每天的调用 Token（ListingDay）；按角色的小时分布（居民白天和晚饭后高峰、物业网格员上班时间）摊到 24 小时；
- 本地模型（Qwen 4B 问答、bge-m3 向量）落在本小区的边缘盒子；云端模型调用前后的检索重排 / 内容安全落机房 B 区；
  开发者智能体的本地模型调用落机房 A 区；折成等效 token ÷ 单卡每小时能处理多少 = 忙的卡数；
  机房同一区先压满前面的机器，边缘盒子满了溢出到机房 A 区；
- 再叠加出租任务实际占的卡、社区负载突增（外部事件，模拟）。
没有当天统计的日子，按最近 7 天有统计的同一小时平均算（预测也是这么算的）。

闲时出租（ComputeRental）：需求挂单 → 撮合（显卡型号一致、出价不低于底价、每晚夜里 22 点～8 点里有连续 N 小时、
给社区留够保底余量后空余卡数够）→ 锁定 → 按晚执行（社区实际负载超出可用就让路，让出的卡时不收费另补偿）→
验收（72 小时没验收自动通过；不通过免费补跑一晚）→ 月底按需求方出应收结算单。挂单 / 撮合 / 锁定时可取消。
需求方、社区负载突增是外部世界，靠「模拟」；执行进度按晚补到昨天（tick）。
"""

import random
from collections import defaultdict
from datetime import date, datetime, timedelta
from math import ceil

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import pricing, rules
from .fulfil import FlowError, current_period, log, period_range
from .models import ComputeNode, ComputeRental, ComputeSurge, DailyStat, Listing, ListingDay, Settlement
from .services import get_setting, set_setting
from .timeutil import CN, cn_date, cn_day_start, iso

SYSTEM = "系统"
WAN = 10000
H24 = range(24)
ACTIVE = ("match", "lock", "run")  # 占着节点的
SURGE_WORDS = [
    "停水通知发出后，夜里居民集中问什么时候来水",
    "暴雨预警，夜里集中问地下车库积水",
    "电梯故障，夜里报修和咨询集中",
]


def _shape(name: str) -> list[float]:
    w = rules.COMPUTE_HOUR_SHAPE[name]
    s = sum(w)
    return [x / s for x in w]


SHAPES = {k: _shape(k) for k in rules.COMPUTE_HOUR_SHAPE}


def capacity(n: ComputeNode) -> float:
    """单卡每小时能处理的等效 token"""
    return rules.COMPUTE_GPUS[n.gpu]["capacity"] * WAN


def floor_price(n: ComputeNode) -> float:
    return rules.COMPUTE_GPUS[n.gpu]["floor"]


def owner(n: ComputeNode) -> str:
    return rules.COMPUTE_EDGE_OWNER if n.kind == "edge" else rules.COMPUTE_PLATFORM_OWNER


def hour_of(t: datetime) -> int:
    return (t + CN).hour


def night_hours(night: date, start: int, hours: int) -> list[datetime]:
    """第 night 晚（那天早上结束）从 start 点（相对当天 0 点，可以是负的）起连续 hours 个小时的开始时刻"""
    base = cn_day_start(night)
    return [base + timedelta(hours=start + i) for i in range(hours)]


def span(start: int, hours: int) -> str:
    return f"{start % 24:02d}:00-{(start + hours) % 24:02d}:00"


def _d(s: str) -> date:
    return date.fromisoformat(s)


# ---------------- 负载 ----------------


class Ctx:
    """一次计算里的缓存：节点、每轮 Token、每天的社区负载、突增、出租占用"""

    def __init__(self, db: Session):
        self.db = db
        self.nodes = list(db.scalars(select(ComputeNode).order_by(ComputeNode.code)))
        self._prof: dict | None = None
        self._days: dict[date, dict | None] = {}
        self._fc: dict[date, dict] = {}
        self._stat_days: list[date] | None = None
        self._surges: list[ComputeSurge] | None = None

    @property
    def prof(self) -> dict:
        if self._prof is None:
            self._prof = pricing.agent_profiles(self.db)
        return self._prof

    def stat_days(self) -> list[date]:
        if self._stat_days is None:
            self._stat_days = sorted(self.db.scalars(select(DailyStat.day).distinct()))
        return self._stat_days

    def surge(self, node_id: int, t: datetime) -> float:
        if self._surges is None:
            self._surges = list(self.db.scalars(select(ComputeSurge)))
        return sum(
            s.cards
            for s in self._surges
            if s.node_id == node_id and s.start_at <= t < s.start_at + timedelta(hours=s.hours)
        )

    def forget_surges(self) -> None:
        self._surges = None


def _empty(ctx: Ctx) -> dict[int, list[dict[str, float]]]:
    return {n.id: [defaultdict(float) for _ in H24] for n in ctx.nodes}


def _demand(ctx: Ctx, day: date) -> dict[tuple, list[float]] | None:
    """这一天各去向（本小区边缘盒子 / 机房某区）× 负载类型，每小时的等效 token；没有统计返回 None"""
    db = ctx.db
    rows = list(db.scalars(select(DailyStat).where(DailyStat.day == day)))
    if not rows:
        return None
    dem: dict[tuple, list[float]] = defaultdict(lambda: [0.0] * 24)

    def add(target: tuple, wl: str, tokens: float, shape: list[float]) -> None:
        v = dem[(target, wl)]
        for h in H24:
            v[h] += tokens * rules.COMPUTE_EQ[wl] * shape[h]

    for r in rows:
        p = ctx.prof.get(r.agent_id)
        if not p or not r.turns:
            continue
        sh = SHAPES[rules.COMPUTE_ROLE_SHAPE.get(r.role, "resident")]
        tokens = r.turns * (p["in"] + p["out"])
        wl = rules.COMPUTE_LOCAL_MODELS.get(p["model"])
        if wl:
            add(("edge", r.community_id), wl, tokens, sh)
        else:
            add(("zone", rules.COMPUTE_ZONE_OF["guard"]), "guard", tokens, sh)
        if p["embed"]:
            add(("edge", r.community_id), "embed", r.turns * p["embed"], sh)
    dev = db.execute(
        select(ListingDay.in_tokens, ListingDay.out_tokens, Listing.model)
        .join(Listing, Listing.id == ListingDay.listing_id)
        .where(ListingDay.day == day)
    )
    for i, o, model in dev:
        if model in rules.COMPUTE_LOCAL_MODELS:
            add(("zone", rules.COMPUTE_ZONE_OF["dev"]), "dev", i + o, SHAPES["developer"])
        else:
            add(("zone", rules.COMPUTE_ZONE_OF["guard"]), "guard", i + o, SHAPES["developer"])
    return dem


def _place(ctx: Ctx, dem: dict[tuple, list[float]]) -> dict[int, list[dict[str, float]]]:
    """等效 token 落到节点上：边缘盒子按本小区，满了溢出到机房；机房同一区先压满前面的机器（每台到 75%），再往满里压"""
    out = _empty(ctx)
    edges = {n.community_id: n for n in ctx.nodes if n.kind == "edge"}
    zones: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(lambda: [0.0] * 24))
    for (target, wl), v in dem.items():
        n = edges.get(target[1]) if target[0] == "edge" else None
        if target[0] == "edge" and not n:
            z = zones[rules.COMPUTE_ZONE_OF["overflow"]][wl]
            for h in H24:
                z[h] += v[h]
            continue
        if target[0] == "zone":
            z = zones[target[1]][wl]
            for h in H24:
                z[h] += v[h]
            continue
        for h in H24:
            out[n.id][h][wl] += v[h] / capacity(n)
    for n in edges.values():  # 边缘盒子满载溢出
        for h in H24:
            cell = out[n.id][h]
            total = sum(cell.values())
            if total <= n.cards:
                continue
            k = n.cards / total
            for wl in list(cell):
                over = cell[wl] * (1 - k)
                cell[wl] -= over
                zones[rules.COMPUTE_ZONE_OF["overflow"]][wl][h] += over * capacity(n)
    for zone, wls in zones.items():
        servers = [n for n in ctx.nodes if n.kind == "gpu" and n.zone == zone]
        for h in H24:
            total = sum(v[h] for v in wls.values())
            if not total or not servers:
                continue
            left = total
            take = {n.id: 0.0 for n in servers}
            for cap in (rules.COMPUTE_FILL_CAP, 1.0):
                for n in servers:
                    room = n.cards * cap * capacity(n) - take[n.id]
                    t = min(left, max(0.0, room))
                    take[n.id] += t
                    left -= t
            for n in servers:
                if not take[n.id]:
                    continue
                for wl, v in wls.items():
                    out[n.id][h][wl] += take[n.id] * v[h] / total / capacity(n)
    return out


def base_load(ctx: Ctx, day: date) -> dict[int, list[dict[str, float]]] | None:
    """这一天按真实统计算的社区负载（节点 → 24 小时 → 负载类型 → 忙的卡数）；没有统计返回 None"""
    if day not in ctx._days:
        dem = _demand(ctx, day)
        ctx._days[day] = _place(ctx, dem) if dem is not None else None
    return ctx._days[day]


def forecast_load(ctx: Ctx, before: date) -> dict[int, list[dict[str, float]]]:
    """before 之前最近 7 天（有统计的）同一小时的平均"""
    if before not in ctx._fc:
        days = [d for d in ctx.stat_days() if d < before][-rules.COMPUTE_FORECAST_DAYS :]
        out = _empty(ctx)
        for d in days:
            load = base_load(ctx, d)
            for nid, hours in load.items():
                for h in H24:
                    for wl, v in hours[h].items():
                        out[nid][h][wl] += v / len(days)
        ctx._fc[before] = out
    return ctx._fc[before]


def day_load(ctx: Ctx, day: date) -> dict[int, list[dict[str, float]]]:
    """这一天的社区负载：有统计用统计，没有的按之前 7 天平均"""
    return base_load(ctx, day) or forecast_load(ctx, day)


def busy_at(ctx: Ctx, n: ComputeNode, t: datetime) -> float:
    """某个小时社区实际占了几张卡（含突增）"""
    return sum(day_load(ctx, cn_date(t))[n.id][hour_of(t)].values()) + ctx.surge(n.id, t)


def reserve(n: ComputeNode, busy: float) -> int:
    """出租前给社区留几张卡：max(最少卡数, 预测负载 × 1.3 向上取整)"""
    return max(rules.COMPUTE_RESERVE_MIN[n.kind], ceil(busy * (1 + rules.COMPUTE_RESERVE_HEADROOM) - 1e-9))


def rentable_by_hour(ctx: Ctx, n: ComputeNode, before: date) -> dict[int, int]:
    """夜里每个小时（相对当天 0 点）按预测留够余量后最多能租几张卡"""
    fc = forecast_load(ctx, before)[n.id]
    return {
        k: max(0, n.cards - reserve(n, sum(fc[k % 24].values())))
        for k in range(rules.COMPUTE_NIGHT_FROM, rules.COMPUTE_NIGHT_TO)
    }


def idle_window(ctx: Ctx, n: ComputeNode, before: date) -> dict | None:
    """闲时窗口：夜里能租的最长连续时段，和这段时间里都能租的卡数"""
    free = rentable_by_hour(ctx, n, before)
    best: tuple[int, int] | None = None
    k = rules.COMPUTE_NIGHT_FROM
    while k < rules.COMPUTE_NIGHT_TO:
        if free[k] < 1:
            k += 1
            continue
        j = k
        while j < rules.COMPUTE_NIGHT_TO and free[j] >= 1:
            j += 1
        if not best or j - k > best[1] - best[0]:
            best = (k, j)
        k = j
    if not best:
        return None
    s, e = best
    return {"start": s, "hours": e - s, "text": span(s, e - s), "cards": min(free[x] for x in range(s, e))}


# ---------------- 出租占用 ----------------


def _rentals_on(ctx: Ctx, node_id: int) -> list[ComputeRental]:
    return list(
        ctx.db.scalars(select(ComputeRental).where(ComputeRental.node_id == node_id, ComputeRental.status != "cancel"))
    )


def _planned(ctx: Ctx, node_id: int, exclude: int | None = None) -> dict[datetime, int]:
    """撮合 / 锁定 / 执行中、还没跑的那几晚要占的卡"""
    occ: dict[datetime, int] = defaultdict(int)
    for r in _rentals_on(ctx, node_id):
        if r.id == exclude or r.status not in ACTIVE:
            continue
        done = {x["night"] for x in r.runs}
        for night in r.nights:
            if night not in done:
                for t in night_hours(_d(night), r.window_start, r.hours):
                    occ[t] += r.cards
    return occ


def _ran(ctx: Ctx, node_id: int) -> dict[datetime, int]:
    """已经跑过的每个小时实际占了几张卡"""
    occ: dict[datetime, int] = defaultdict(int)
    for r in _rentals_on(ctx, node_id):
        for x in r.runs:
            t0 = datetime.fromisoformat(x["start"].removesuffix("Z"))
            for i, g in enumerate(x["got"]):
                occ[t0 + timedelta(hours=i)] += g
    return occ


def rented_day(ctx: Ctx, node_id: int, day: date) -> list[float]:
    out = [0.0] * 24
    for t, g in _ran(ctx, node_id).items():
        if cn_date(t) == day:
            out[hour_of(t)] += g
    return out


# ---------------- 撮合 ----------------


def plan(ctx: Ctx, r: ComputeRental, n: ComputeNode, now: datetime, nights: list[str] | None = None) -> dict:
    """这单能不能放到这个节点、每晚几点开始（取空余最多的时段）、为什么不行"""
    nights = nights or r.nights
    why = []
    if n.gpu != r.gpu:
        why.append(f"显卡是 {n.gpu}")
    if not n.rentable:
        why.append("没挂闲时出租")
    if r.price < floor_price(n):
        why.append(f"出价 ¥{r.price:g} 低于底价 ¥{floor_price(n):g}")
    if r.cards > n.cards - rules.COMPUTE_RESERVE_MIN[n.kind]:
        why.append(f"整机 {n.cards} 卡，留够保底后不够 {r.cards} 卡")
    fc = forecast_load(ctx, cn_date(now))[n.id]
    occ = _planned(ctx, n.id, exclude=r.id)
    best: tuple[int, int, float] | None = (
        None  # 开始时刻、最紧那个小时还空几卡、窗口里社区预测负载合计（越低越不容易让路）
    )
    most = 0
    for s in range(rules.COMPUTE_NIGHT_FROM, rules.COMPUTE_NIGHT_TO - r.hours + 1):
        ts = [t for night in nights for t in night_hours(_d(night), s, r.hours)]
        if ts[0] <= now:
            continue
        m = min(n.cards - reserve(n, sum(fc[hour_of(t)].values())) - occ.get(t, 0) for t in ts)
        risk = sum(sum(fc[hour_of(t)].values()) for t in ts) / len(nights)
        most = max(most, m)
        if m >= r.cards and (not best or (m, -risk) > (best[1], -best[2])):
            best = (s, m, risk)
    if not best:
        why.append(f"夜里凑不出每晚连续 {r.hours} 小时 × {r.cards} 卡（最多空 {max(most, 0)} 卡）")
    return {
        "node_id": n.id,
        "ok": not why,
        "why": why,
        "start": best[0] if best else None,
        "window": span(best[0], r.hours) if best else None,
        "spare": best[1] - r.cards if best else None,
        "risk": round(best[2], 2) if best else None,
    }


def candidates(db: Session, r: ComputeRental, now: datetime, ctx: Ctx | None = None) -> list[dict]:
    """同型号显卡的节点能不能接、为什么；能接的按留出的余量从多到少、窗口里社区负载从低到高、底价从低到高排"""
    ctx = ctx or Ctx(db)
    out = []
    for n in ctx.nodes:
        if n.gpu != r.gpu:
            continue
        p = plan(ctx, r, n, now)
        out.append({**p, "node": n.name, "code": n.code, "kind": n.kind, "floor": floor_price(n), "cards": n.cards})
    return sorted(out, key=lambda x: (not x["ok"], -(x["spare"] or 0), x["risk"] or 0, x["floor"]))


def _need(r: ComputeRental, *status: str) -> None:
    if r.status not in status:
        raise FlowError(f"这单现在是「{rules.RENTAL_STATUS[r.status]}」，不能这样操作")


def _no(db: Session, at: datetime) -> str:
    day = (at + CN).strftime("%y%m%d")
    n = db.scalar(select(func.count(ComputeRental.id)).where(ComputeRental.no.like(f"XZ-{day}-%"))) or 0
    return f"XZ-{day}-{n + 1:02d}"


def first_start(r: ComputeRental) -> datetime:
    """首晚开始：撮合后按窗口，没撮合按夜里最早的 22 点"""
    s = r.window_start if r.window_start is not None else rules.COMPUTE_NIGHT_FROM
    return night_hours(_d(r.nights[0]), s, 1)[0]


def planned_card_hours(r: ComputeRental) -> int:
    return r.cards * r.hours * (len(r.nights) - len(r.rework_nights))


def create(
    db: Session,
    *,
    tenant: str,
    tenant_kind: str,
    task: str,
    kind: str,
    gpu: str,
    cards: int,
    hours: int,
    nights: int,
    price: float,
    start_date: date,
    actor: str,
    at: datetime,
) -> ComputeRental:
    """需求挂单（需求方在合作方门户挂，或运营代录）"""
    if not tenant.strip() or not task.strip():
        raise FlowError("写需求方和任务说明")
    if tenant_kind not in rules.COMPUTE_TENANT_KINDS:
        raise FlowError("需求方类型不对")
    if kind not in rules.COMPUTE_TASK_KINDS:
        raise FlowError("任务类型不对")
    if gpu not in rules.COMPUTE_GPUS:
        raise FlowError("平台没有这种显卡")
    sizes = [n.cards - rules.COMPUTE_RESERVE_MIN[n.kind] for n in db.scalars(select(ComputeNode)) if n.gpu == gpu]
    if not 1 <= cards <= max(sizes, default=0):
        raise FlowError(f"{gpu} 单台最多能租 {max(sizes, default=0)} 卡（不跨机器拼）")
    night_len = rules.COMPUTE_NIGHT_TO - rules.COMPUTE_NIGHT_FROM
    if not 1 <= hours <= night_len:
        raise FlowError(f"闲时出租只在夜里 22 点到 8 点，每晚最多 {night_len} 小时")
    if not 1 <= nights <= rules.COMPUTE_MAX_NIGHTS:
        raise FlowError(f"一单最多连续 {rules.COMPUTE_MAX_NIGHTS} 晚")
    if price <= 0:
        raise FlowError("填出价")
    today = cn_date(at)
    if not today + timedelta(days=1) <= start_date <= today + timedelta(days=rules.COMPUTE_MAX_AHEAD_DAYS):
        raise FlowError(f"开始日期最早明天（今晚 22 点起跑的那一晚），最晚 {rules.COMPUTE_MAX_AHEAD_DAYS} 天内")
    r = ComputeRental(
        no=_no(db, at),
        tenant=tenant.strip(),
        tenant_kind=tenant_kind,
        task=task.strip(),
        kind=kind,
        gpu=gpu,
        cards=cards,
        hours=hours,
        price=round(price, 2),
        start_date=start_date,
        nights=[(start_date + timedelta(days=i)).isoformat() for i in range(nights)],
        created_at=at,
    )
    db.add(r)
    db.flush()
    note = (
        f"{gpu} × {cards} 卡，每晚 {hours} 小时 × {nights} 晚（{planned_card_hours(r)} 卡时），"
        f"出价 ¥{r.price:g}/卡时，{start_date:%m-%d} 早上结束的那晚开始"
    )
    log(db, "rental", r.id, actor, "需求挂单", note, at)
    return r


def match(db: Session, r: ComputeRental, node_id: int, actor: str, at: datetime, ctx: Ctx | None = None) -> None:
    """撮合到某个节点（系统自动或运营手动）；已撮合还没锁定的可以改撮合到别的节点"""
    _need(r, "list", "match")
    ctx = ctx or Ctx(db)
    n = next((x for x in ctx.nodes if x.id == node_id), None)
    if not n:
        raise FlowError("没有这个节点")
    p = plan(ctx, r, n, at)
    if not p["ok"]:
        raise FlowError(f"不能撮合到 {n.name}：{'；'.join(p['why'])}")
    again = r.status == "match"
    r.node_id, r.window_start, r.status, r.matched_at = n.id, p["start"], "match", at
    r.node = n
    how = "系统按显卡型号、出价、闲时窗口和空余卡数自动撮合" if actor == SYSTEM else "运营手动撮合"
    note = (
        f"{how}：每晚 {p['window']}，共 {len(r.nights)} 晚，预计 {planned_card_hours(r)} 卡时 "
        f"¥{planned_card_hours(r) * r.price:g}；{rules.COMPUTE_MATCH_HOLD_HOURS} 小时内锁定"
    )
    log(db, "rental", r.id, actor, f"{'改撮合' if again else '撮合'}到「{n.name}」", note, at)


def auto_match(db: Session, r: ComputeRental, at: datetime, ctx: Ctx | None = None) -> bool:
    ctx = ctx or Ctx(db)
    r.match_tried_at = at
    cs = candidates(db, r, at, ctx)
    ok = [c for c in cs if c["ok"]]
    if ok:
        match(db, r, ok[0]["node_id"], SYSTEM, at, ctx)
        return True
    why = "；".join(f"{c['node']}：{c['why'][0]}" for c in cs[:3]) or f"平台没有 {r.gpu}"
    log(db, "rental", r.id, SYSTEM, "自动撮合没找到合适节点", f"{why}。等运营手动撮合或需求方改出价 / 时长", at)
    return False


def lock(db: Session, r: ComputeRental, actor: str, at: datetime, ctx: Ctx | None = None) -> None:
    """需求方确认后锁定资源：再按最新的预测核一遍窗口还排得下"""
    _need(r, "match")
    if first_start(r) <= at:
        raise FlowError("首晚已经开始了，不能再锁定")
    ctx = ctx or Ctx(db)
    occ = _planned(ctx, r.node_id, exclude=r.id)
    fc = forecast_load(ctx, cn_date(at))[r.node_id]
    n = r.node
    for night in r.nights:
        for t in night_hours(_d(night), r.window_start, r.hours):
            if n.cards - reserve(n, sum(fc[hour_of(t)].values())) - occ.get(t, 0) < r.cards:
                raise FlowError(
                    f"{n.name} 在 {night[5:]} 那晚 {hour_of(t):02d}:00 已经排不下了，请改撮合到别的节点或取消"
                )
    r.status, r.locked_at = "lock", at
    note = f"首晚 {first_start(r) + CN:%m-%d %H:%M} 开始；闲时窗口里这 {r.cards} 张卡只跑这单，社区负载突增时让路"
    log(db, "rental", r.id, actor, "锁定资源", note, at)


def cancel(db: Session, r: ComputeRental, reason: str, actor: str, at: datetime) -> None:
    _need(r, *rules.RENTAL_CANCELABLE)
    if not reason.strip():
        raise FlowError("写一下取消原因")
    if r.status == "lock" and first_start(r) <= at:
        raise FlowError("已经开始执行了，不能取消")
    r.status, r.cancelled_at, r.cancel_reason = "cancel", at, reason.strip()[:200]
    log(db, "rental", r.id, actor, "订单取消", f"{reason.strip()}；不收费，占的卡已释放", at)


def accept(
    db: Session, r: ComputeRental, ok: bool, note: str, actor: str, at: datetime, ctx: Ctx | None = None
) -> None:
    """需求方验收：通过 → 待月底出账；不通过 → 免费补跑一晚（同一节点同一时段，排最近一晚能排下的）"""
    _need(r, "accept")
    if ok:
        r.status, r.accepted_at = "billing", at
        detail = f"{r.card_hours:g} 卡时 × ¥{r.price:g}" + (f" - 让路补偿 ¥{r.comp:.2f}" if r.comp else "")
        log(
            db,
            "rental",
            r.id,
            actor,
            "验收通过",
            f"应收 ¥{r.amount:g}（{detail}），{int(current_period(at)[5:])} 月底出账",
            at,
        )
        return
    if not note.strip():
        raise FlowError("写一下需求方哪里不满意")
    if len(r.rework_nights) >= rules.COMPUTE_MAX_REWORK:
        raise FlowError(f"已经免费补跑过 {rules.COMPUTE_MAX_REWORK} 晚，再有异议请线下协商")
    ctx = ctx or Ctx(db)
    n = r.node
    occ = _planned(ctx, n.id, exclude=r.id)
    fc = forecast_load(ctx, cn_date(at))[n.id]
    for k in range(1, 8):
        night = cn_date(at) + timedelta(days=k)
        ts = night_hours(night, r.window_start, r.hours)
        if ts[0] > at and all(
            n.cards - reserve(n, sum(fc[hour_of(t)].values())) - occ.get(t, 0) >= r.cards for t in ts
        ):
            r.nights = [*r.nights, night.isoformat()]
            r.rework_nights = [*r.rework_nights, night.isoformat()]
            r.status, r.finished_at = "run", None
            log(db, "rental", r.id, actor, "验收不通过", note.strip(), at)
            log(
                db,
                "rental",
                r.id,
                SYSTEM,
                "安排免费补跑一晚",
                f"{night:%m-%d} 那晚 {span(r.window_start, r.hours)}，补跑的卡时不收费",
                at,
            )
            return
    raise FlowError(f"{n.name} 近 7 晚排不出补跑窗口，请和需求方线下协商")


# ---------------- 节点 ----------------


def set_rentable(db: Session, n: ComputeNode, on: bool, note: str, actor: str, at: datetime) -> None:
    if n.rentable == on:
        raise FlowError("已经挂出了" if on else "本来就没挂")
    if not on:
        busy = db.scalar(
            select(func.count(ComputeRental.id)).where(ComputeRental.node_id == n.id, ComputeRental.status.in_(ACTIVE))
        )
        if busy:
            raise FlowError(f"这台还有 {busy} 单出租在撮合 / 执行中，跑完才能撤下")
    n.rentable = on
    log(db, "cnode", n.id, actor, "挂出闲时出租" if on else "撤下闲时出租", note, at)


def add_surge(
    db: Session, n: ComputeNode, start_at: datetime, hours: int, cards: float, note: str, actor: str, at: datetime
) -> ComputeSurge:
    """社区负载突增（外部事件，模拟）：执行那晚的出租任务时，社区实际负载超出可用就让路"""
    if not 1 <= hours <= 6:
        raise FlowError("突增持续 1～6 小时")
    if not 0 < cards <= n.cards:
        raise FlowError(f"多占的卡数在 0～{n.cards} 之间")
    s = ComputeSurge(node_id=n.id, start_at=start_at, hours=hours, cards=cards, note=note[:100], created_at=at)
    db.add(s)
    db.flush()
    what = f"{start_at + CN:%m-%d %H:%M} 起 {hours} 小时，社区负载多占 {cards:g} 卡：{note}"
    log(db, "cnode", n.id, actor, "社区负载突增", what, at)
    return s


def next_night(at: datetime) -> date:
    """接下来的那一晚（还没到早上 8 点算今天早上结束的这晚）"""
    d = cn_date(at)
    return d if hour_of(at) < rules.COMPUTE_NIGHT_TO else d + timedelta(days=1)


# ---------------- 到点自动处理 ----------------


def sim_tick(db: Session, now: datetime) -> int:
    """模拟：每个边缘盒子每晚约 5% 社区负载突增，按晚补到昨天（游标存在 Setting）"""
    yesterday = cn_date(now) - timedelta(days=1)
    cur = get_setting(db, "compute_surge_until")
    n = 0
    if cur:
        edges = list(db.scalars(select(ComputeNode).where(ComputeNode.kind == "edge").order_by(ComputeNode.code)))
        night = _d(cur) + timedelta(days=1)
        while night <= yesterday:
            for node in edges:
                rnd = random.Random(f"surge-{node.code}-{night}")
                if rnd.random() >= rules.COMPUTE_SURGE_PROB:
                    continue
                start = night_hours(night, rnd.randint(rules.COMPUTE_NIGHT_FROM, 1), 1)[0]
                add_surge(
                    db,
                    node,
                    start,
                    rnd.randint(1, 3),
                    round(rnd.uniform(1.5, 2.8), 1),
                    rnd.choice(SURGE_WORDS),
                    "社区（模拟）",
                    start,
                )
                n += 1
            night += timedelta(days=1)
    if cur != yesterday.isoformat():
        set_setting(db, "compute_surge_until", yesterday.isoformat())
    return n


def _run_night(ctx: Ctx, r: ComputeRental, night: str, used: dict[datetime, int]) -> None:
    """跑一晚：每个小时按社区实际负载（含突增）算还能给几张卡，不够就让路"""
    db, n = ctx.db, r.node
    ts = night_hours(_d(night), r.window_start, r.hours)
    got = []
    peak = (0.0, None)
    for t in ts:
        busy = busy_at(ctx, n, t)
        avail = n.cards - max(rules.COMPUTE_RESERVE_MIN[n.kind], ceil(busy - 1e-9)) - used.get(t, 0)
        g = max(0, min(r.cards, avail))
        got.append(g)
        used[t] = used.get(t, 0) + g
        if g < r.cards and peak[1] is None:
            peak = (busy, t)
    rework = night in r.rework_nights
    k = r.nights.index(night) + 1
    r.runs = [*r.runs, {"night": night, "start": iso(ts[0]), "got": got, "rework": rework}]
    delivered = sum(got)
    lost = r.cards * len(ts) - delivered
    end = ts[-1] + timedelta(hours=1)
    title = f"第 {k} 晚跑完" + ("（免费补跑）" if rework else "")
    log(db, "rental", r.id, SYSTEM, title, f"{span(r.window_start, r.hours)} 实际 {delivered} 卡时", end)
    if not rework:
        r.card_hours += delivered
        r.lost += lost
        r.comp = round(r.comp + lost * r.price * rules.COMPUTE_PREEMPT_COMP, 2)
        r.amount = round(r.card_hours * r.price - r.comp, 2)
    if lost:
        comp = f"，另补偿 ¥{lost * r.price * rules.COMPUTE_PREEMPT_COMP:.2f}" if not rework else ""
        note = f"{peak[1] + CN:%H:%M} 起社区负载升到 {peak[0]:.1f} 卡，出租让出 {lost} 卡时；让出的部分不收费{comp}"
        log(db, "rental", r.id, SYSTEM, "社区负载突增，出租让路", note, peak[1])


def _bill(db: Session, period: str, tenant: str, rows: list[ComputeRental], at: datetime) -> None:
    """月底出账：这个需求方上个月验收通过的出租单合成一张应收结算单"""
    from .money import _settle_no  # 结算单编号和分润那边共用一套

    amount = round(sum(r.amount for r in rows), 2)
    nos = "；".join(f"{r.no} ¥{r.amount:g}" for r in rows)
    m = int(period[5:])
    if amount <= 0:
        for r in rows:
            r.status = "settled"
            log(db, "rental", r.id, SYSTEM, f"{m} 月出账", "让路后没有应收", at)
        return
    s = Settlement(
        no=_settle_no(db, period),
        period=period,
        direction="in",
        party=tenant,
        source=f"闲时出租 · GPU 卡时 · {m} 月 {len(rows)} 单",
        system_amount=amount,
        created_at=at,
    )
    db.add(s)
    db.flush()
    for r in rows:
        r.status, r.settlement_id = "settled", s.id
        log(db, "rental", r.id, SYSTEM, f"{m} 月出账", f"计入应收结算单 {s.no}（{tenant} 合计 ¥{amount:g}）", at)
    log(db, "settle", s.id, SYSTEM, "生成结算单", f"{tenant} {period} 闲时出租：{nos}；已推送给需求方确认", at)


def tick(db: Session, now: datetime) -> int:
    """自动撮合、撮合超时释放、没锁定的到点取消、到点开跑、按晚补跑到昨天、执行完转验收、72 小时自动验收、月底出账"""
    n = 0
    ctx = Ctx(db)
    rows = list(
        db.scalars(
            select(ComputeRental)
            .where(ComputeRental.status.in_(("list", "match", "lock", "run", "accept")))
            .order_by(ComputeRental.created_at, ComputeRental.id)
        )
    )
    for r in rows:
        if r.status == "match" and r.matched_at + timedelta(hours=rules.COMPUTE_MATCH_HOLD_HOURS) <= now:
            at = r.matched_at + timedelta(hours=rules.COMPUTE_MATCH_HOLD_HOURS)
            if first_start(r) > at:
                log(
                    db,
                    "rental",
                    r.id,
                    SYSTEM,
                    "撮合超时释放",
                    f"{rules.COMPUTE_MATCH_HOLD_HOURS} 小时没锁定，回到待撮合",
                    at,
                )
                r.status, r.node_id, r.node, r.window_start, r.match_tried_at = "list", None, None, None, at
                n += 1
        if r.status in ("list", "match") and first_start(r) <= now:
            r.status, r.cancelled_at = "cancel", first_start(r)
            r.cancel_reason = "首晚开始前没锁定资源，自动取消"
            log(db, "rental", r.id, SYSTEM, "订单取消", r.cancel_reason, r.cancelled_at)
            n += 1
        if (
            r.status == "list"
            and not r.match_tried_at
            and r.created_at + timedelta(minutes=rules.COMPUTE_AUTO_MATCH_MIN) <= now
        ):
            auto_match(db, r, r.created_at + timedelta(minutes=rules.COMPUTE_AUTO_MATCH_MIN), ctx)
            n += 1
        if r.status == "lock" and first_start(r) <= now:
            r.status, r.started_at = "run", first_start(r)
            log(db, "rental", r.id, SYSTEM, "开始执行", f"{r.node.name} · {r.cards} 卡", r.started_at)
            n += 1
    # 按晚执行到昨天：同一晚先锁定的先拿卡
    yesterday = cn_date(now) - timedelta(days=1)
    todo = [
        (night, r.locked_at, r.id, r)
        for r in rows
        if r.status == "run"
        for night in r.nights
        if _d(night) <= yesterday and night not in {x["night"] for x in r.runs}
    ]
    used: dict[int, dict[datetime, int]] = {}
    for night, _, _, r in sorted(todo, key=lambda x: x[:3]):
        if r.node_id not in used:
            used[r.node_id] = _ran(ctx, r.node_id)
        _run_night(ctx, r, night, used[r.node_id])
        n += 1
    for r in rows:
        if r.status == "run" and len(r.runs) == len(r.nights):
            last = r.runs[-1]
            r.status = "accept"
            r.finished_at = datetime.fromisoformat(last["start"].removesuffix("Z")) + timedelta(hours=r.hours)
            note = f"共 {len(r.runs)} 晚，计费 {r.card_hours:g} 卡时" + (f"，让路 {r.lost:g} 卡时" if r.lost else "")
            log(db, "rental", r.id, SYSTEM, "执行完成，等需求方验收", note, r.finished_at)
            n += 1
        if r.status == "accept" and r.finished_at + timedelta(hours=rules.COMPUTE_ACCEPT_HOURS) <= now:
            at = r.finished_at + timedelta(hours=rules.COMPUTE_ACCEPT_HOURS)
            log(db, "rental", r.id, SYSTEM, f"{rules.COMPUTE_ACCEPT_HOURS} 小时没验收，自动通过", "", at)
            accept(db, r, True, "", SYSTEM, at)
            n += 1
    # 月底出账：验收通过的按验收那个月归账期，账期结束后 1 小时出
    start, _ = period_range(current_period(now))
    due: dict[tuple[str, str], list[ComputeRental]] = defaultdict(list)
    for r in db.scalars(
        select(ComputeRental)
        .where(ComputeRental.status == "billing", ComputeRental.accepted_at < start)
        .order_by(ComputeRental.accepted_at)
    ):
        due[(current_period(r.accepted_at), r.tenant)].append(r)
    for (period, tenant), rs in sorted(due.items()):
        _, end = period_range(period)
        if end + timedelta(hours=1) <= now:
            _bill(db, period, tenant, rs, end + timedelta(hours=1))
            n += 1
    return n


# ---------------- 给其他模块用 ----------------


def rental_income_by_device(db: Session, period: str) -> dict[str, float]:
    """边缘盒子出租收入，按设备 SN 汇总，给设备模块出资产方分润单用。

    - period：账期 "YYYY-MM"（北京时间自然月）。按出租单「验收通过」的时间归账期（和应收结算单同一口径），
      含已出账和还没出账的（待出账）；取消的、还没验收的不算。
    - 金额：这单的应收 = 计费卡时 × 出价 - 抢占补偿（社区负载突增让路的卡时本来就不收费）；免费补跑不另计。
      是需求方付的钱，还没扣资产方的分成比例，分成比例由设备模块按协议算。
    - 只含边缘盒子（device_sn 非空）；机房 GPU 是平台自有，不在里面。没有出租收入的设备不出现在结果里。
    返回 {设备 SN: 收入（元，保留 2 位）}。
    """
    start, end = period_range(period)
    out: dict[str, float] = defaultdict(float)
    rows = db.execute(
        select(ComputeNode.device_sn, ComputeRental.amount)
        .join(ComputeNode, ComputeNode.id == ComputeRental.node_id)
        .where(
            ComputeRental.status.in_(("billing", "settled")),
            ComputeRental.accepted_at >= start,
            ComputeRental.accepted_at < end,
            ComputeNode.device_sn != "",
        )
    )
    for sn, amount in rows:
        out[sn] += amount
    return {k: round(v, 2) for k, v in out.items()}


# ---------------- 统计 ----------------


def node_hours(ctx: Ctx, n: ComputeNode, day: date) -> list[dict[str, float]]:
    """某节点某天每小时：各类负载占几张卡（突增算进本地小模型问答）+ 出租实际占的卡"""
    load = day_load(ctx, day)[n.id]
    rent = rented_day(ctx, n.id, day)
    out = []
    for h in H24:
        cell = dict(load[h])
        s = ctx.surge(n.id, cn_day_start(day) + timedelta(hours=h))
        if s:
            cell["chat"] = cell.get("chat", 0) + s
        if rent[h]:
            cell["rental"] = rent[h]
        out.append(cell)
    return out


def util_stats(n: ComputeNode, hours: list[dict[str, float]]) -> dict:
    util = [min(1.0, sum(c.values()) / n.cards) for c in hours]
    peak_h = max(H24, key=lambda h: util[h])
    return {
        "avg": round(sum(util) / 24, 4),
        "peak": round(util[peak_h], 4),
        "peak_hour": peak_h,
        "idle_hours": sum(u < rules.COMPUTE_IDLE_UTIL for u in util),
        "idle_card_hours": round(sum(n.cards * (1 - u) for u in util), 1),
        "util": [round(u, 4) for u in util],
    }


def community_avg(ctx: Ctx, n: ComputeNode, before: date) -> float:
    """近 7 天社区负载（不含出租）的日均利用率"""
    fc = forecast_load(ctx, before)[n.id]
    return round(sum(min(1.0, sum(c.values()) / n.cards) for c in fc) / 24, 4)
