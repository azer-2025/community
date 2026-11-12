"""AI 店长 · 经营分析（docs/rules/shop.md「经营报告」「爆品与滞销」「补货建议」「排班建议」，D-216）。

数从两处来：居民在周边好店下的单（ShopOrder，不算已取消的），和商户导入、手工录的销售数据（ShopSalesPeriod）。
两处分开算、再加总；导入的一份文件只在统计期整段落在报告时间里时才算，好几天的汇总文件只进周报、月报。

- 经营报告 report()：日报、周报、月报，环比、同比，爆品前 5，按天的趋势，多门店时每家门店的数（B3-53、B5-49、B5-50）；
- 爆品与滞销 hot_slow()、补货建议 restock()、排班建议 staffing()（B4-46～B4-48）；
- 手工录入 manual()（B5-51）；
- 每天 8 点推日报：定时任务 shop.push_reports（A 的 services/jobs，停机错过了开机补跑），推到商户端「经营报告」，
  同时用 A 的消息通知给店长发一条短信（B3-55；短信服务商签约前只记录不发，docs/rules/notify.md）。
"""

import math
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.merchant import Merchant, MerchantStore, MerchantUser
from ..models.shop import (
    ShopHourlyOrders,
    ShopOrder,
    ShopOrderItem,
    ShopProduct,
    ShopReport,
    ShopSale,
    ShopSalesPeriod,
    ShopStock,
)
from ..rules.merchant import STATUS
from ..rules.shop import (
    MANUAL_DAYS_BACK,
    MANUAL_ITEMS_MAX,
    MANUAL_REVENUE_MAX,
    PUSH_HOUR,
    REPORT_KINDS,
    REPORT_TOP,
    RESTOCK_COVER_DAYS,
    RESTOCK_SALES_DAYS,
    RESTOCK_TARGET_DAYS,
    SLOW_RATIO,
    STAFF_CAPACITY,
    STAFF_WEEKS,
    STOCK_FRESH_DAYS,
    TREND_DAYS,
)
from ..timeutil import CN, cn_date, cn_today
from . import jobs, notify, shop


def _yuan(fen: int | float) -> str:
    return f"{fen / 100:,.2f}".rstrip("0").rstrip(".") + " 元"


def pct(now: float, before: float) -> int | None:
    """变化百分比；之前是 0 时没法比，返回 None。"""
    return round((now - before) / before * 100) if before else None


def _cn_hour(at: datetime) -> int:
    return at.replace(tzinfo=UTC).astimezone(CN).hour


# ---------- 一段时间的数 ----------


@dataclass
class Facts:
    """若干门店、一段时间（start～end，含两头）的数。shop_* 是周边好店，pos_* 是导入、手工录的。"""

    start: date
    end: date
    shop_revenue: int = 0
    shop_orders: int = 0
    pos_revenue: int = 0
    pos_orders: int = 0
    pos_counted_revenue: int = 0  # 写了笔数的那部分营业额，算客单价用
    pos_multi_day: int = 0  # 好几天汇总的文件份数：进总数，不进按天的趋势
    items: dict[str, list[int]] = field(default_factory=dict)  # 商品名 → [销量, 金额]
    by_product: dict[int, int] = field(default_factory=dict)  # 商品编号 → 销量（补货用）
    days: dict[date, list[int]] = field(default_factory=dict)  # 日期 → [营业额, 单数]

    @property
    def revenue(self) -> int:
        return self.shop_revenue + self.pos_revenue

    @property
    def orders(self) -> int:
        return self.shop_orders + self.pos_orders

    @property
    def avg(self) -> int:
        counted = self.shop_orders + self.pos_orders
        return round((self.shop_revenue + self.pos_counted_revenue) / counted) if counted else 0

    def add_item(self, product_id: int, name: str, qty: int, amount: int) -> None:
        v = self.items.setdefault(name, [0, 0])
        v[0] += qty
        v[1] += amount
        self.by_product[product_id] = self.by_product.get(product_id, 0) + qty

    def add_day(self, day: date, revenue: int, orders: int) -> None:
        v = self.days.setdefault(day, [0, 0])
        v[0] += revenue
        v[1] += orders

    def top(self, n: int = REPORT_TOP) -> list[dict]:
        ranked = sorted(self.items.items(), key=lambda kv: (-kv[1][0], -kv[1][1], kv[0]))[:n]
        return [{"name": k, "qty": v[0], "amount_fen": v[1]} for k, v in ranked if v[0] > 0]

    def summary(self) -> dict:
        return {
            "revenue_fen": self.revenue,
            "orders": self.orders,
            "avg_fen": self.avg,
            "shop": {"revenue_fen": self.shop_revenue, "orders": self.shop_orders},
            "pos": {"revenue_fen": self.pos_revenue, "orders": self.pos_orders},
        }


def facts(db: Session, store_ids: list[int], start: date, end: date) -> Facts:
    """按表加总（SQL 里汇总，不把每一单读出来）：好店按天的单数和实收（券由商户出，D-219）、按商品的销量；收银按统计期。"""
    f = Facts(start, end)
    valid = (
        ShopOrder.store_id.in_(store_ids),
        ShopOrder.day >= start,
        ShopOrder.day <= end,
        ShopOrder.status != "cancelled",
    )
    for day, n, total in db.execute(
        select(ShopOrder.day, func.count(), func.sum(ShopOrder.total_fen - ShopOrder.discount_fen))
        .where(*valid)
        .group_by(ShopOrder.day)
    ):
        f.shop_orders += n
        f.shop_revenue += total
        f.add_day(day, total, n)
    for pid, name, qty, amount in db.execute(
        select(
            ShopOrderItem.product_id,
            ShopOrderItem.name,
            func.sum(ShopOrderItem.quantity),
            func.sum(ShopOrderItem.quantity * ShopOrderItem.price_fen),
        )
        .join(ShopOrder, ShopOrder.id == ShopOrderItem.order_id)
        .where(*valid)
        .group_by(ShopOrderItem.product_id, ShopOrderItem.name)
    ):
        f.add_item(pid, name, qty, amount)
    inside = (
        ShopSalesPeriod.store_id.in_(store_ids),
        ShopSalesPeriod.start_date >= start,
        ShopSalesPeriod.end_date <= end,
    )
    amounts = dict(
        db.execute(
            select(ShopSale.period_id, func.sum(ShopSale.amount_fen))
            .join(ShopSalesPeriod, ShopSalesPeriod.id == ShopSale.period_id)
            .where(*inside)
            .group_by(ShopSale.period_id)
        ).all()
    )
    for pid, p_start, p_end, revenue_fen, orders in db.execute(
        select(
            ShopSalesPeriod.id,
            ShopSalesPeriod.start_date,
            ShopSalesPeriod.end_date,
            ShopSalesPeriod.revenue_fen,
            ShopSalesPeriod.orders,
        ).where(*inside)
    ):
        revenue = revenue_fen if revenue_fen is not None else amounts.get(pid, 0)
        f.pos_revenue += revenue
        if orders is not None:
            f.pos_orders += orders
            f.pos_counted_revenue += revenue
        if p_start == p_end:
            f.add_day(p_start, revenue, orders or 0)
        else:
            f.pos_multi_day += 1
    for pid, name, qty, amount in db.execute(
        select(ShopSale.product_id, ShopProduct.name, func.sum(ShopSale.quantity), func.sum(ShopSale.amount_fen))
        .join(ShopSalesPeriod, ShopSalesPeriod.id == ShopSale.period_id)
        .join(ShopProduct, ShopProduct.id == ShopSale.product_id)
        .where(*inside)
        .group_by(ShopSale.product_id, ShopProduct.name)
    ):
        f.add_item(pid, name, qty, amount)
    return f


# ---------- 经营报告（日报、周报、月报） ----------


def period_of(kind: str, ref: date) -> tuple[date, date]:
    """ref 所在的那一天 / 那一周（周一到周日）/ 那个月。"""
    if kind == "day":
        return ref, ref
    if kind == "week":
        start = ref - timedelta(days=ref.weekday())
        return start, start + timedelta(days=6)
    if kind == "month":
        start = ref.replace(day=1)
        nxt = (start + timedelta(days=32)).replace(day=1)
        return start, nxt - timedelta(days=1)
    raise HTTPException(400, "报告只有日报、周报、月报")


def latest_ref(kind: str, today: date) -> date:
    """默认看哪一份：昨天、上周、上个月（都已经过完）。"""
    if kind == "day":
        return today - timedelta(days=1)
    if kind == "week":
        return today - timedelta(days=7)
    return today.replace(day=1) - timedelta(days=1)


def label_of(kind: str, start: date, end: date) -> str:
    if kind == "day":
        return f"{start.month}月{start.day}日"
    if kind == "week":
        tail = f"{end.month}月{end.day}日" if end.month != start.month else f"{end.day}日"
        return f"{start.month}月{start.day}日–{tail}"
    return f"{start.year}年{start.month}月"


def _compare(label: str, now: Facts, before: Facts) -> dict:
    return {
        "label": label,
        "revenue_pct": pct(now.revenue, before.revenue),
        "orders_pct": pct(now.orders, before.orders),
        "avg_pct": pct(now.avg, before.avg),
        "before": before.summary(),
    }


def _comparisons(db: Session, store_ids: list[int], kind: str, start: date, end: date, now: Facts) -> list[dict]:
    """日报：比前一天（环比）、比上周同一天（同比）；周报比上一周；月报比上个月。"""
    if kind == "day":
        prev = facts(db, store_ids, start - timedelta(days=1), start - timedelta(days=1))
        last_week = facts(db, store_ids, start - timedelta(days=7), start - timedelta(days=7))
        return [_compare("比前一天", now, prev), _compare("比上周同一天", now, last_week)]
    if kind == "week":
        return [_compare("比上一周", now, facts(db, store_ids, start - timedelta(days=7), end - timedelta(days=7)))]
    p_start, p_end = period_of("month", start - timedelta(days=1))
    return [_compare("比上个月", now, facts(db, store_ids, p_start, p_end))]


def _trend(db: Session, store_ids: list[int], kind: str, start: date, end: date, now: Facts) -> list[dict]:
    """按天的营业额和单数：日报看到这天为止最近 14 天，周报、月报看这段时间里每一天。"""
    if kind == "day":
        start = end - timedelta(days=TREND_DAYS - 1)
        now = facts(db, store_ids, start, end)
    out, d = [], start
    while d <= end:
        revenue, orders = now.days.get(d, [0, 0])
        out.append({"day": d.isoformat(), "revenue_fen": revenue, "orders": orders})
        d += timedelta(days=1)
    return out


def report(db: Session, stores: list[MerchantStore], kind: str, ref: date | None = None) -> dict:
    """一份经营报告。stores 是这个账号能看的门店（店员只有自己那家）。"""
    if kind not in REPORT_KINDS:
        raise HTTPException(400, "报告只有日报、周报、月报")
    today = cn_today()
    start, end = period_of(kind, ref or latest_ref(kind, today))
    if start > today:
        raise HTTPException(400, "还没到这一天")
    store_ids = [s.id for s in stores]
    now = facts(db, store_ids, start, end)
    comparisons = _comparisons(db, store_ids, kind, start, end, now)
    per_store = []
    if len(stores) > 1:
        for s in stores:
            one = facts(db, [s.id], start, end)
            per_store.append({"id": s.id, "name": s.name, **one.summary()})
    notes = []
    if end >= today:
        notes.append("这段时间还没过完，数会继续变")
    if now.pos_multi_day:
        notes.append(f"有 {now.pos_multi_day} 份导入的文件是好几天的汇总，算进了总数，没有分到每一天")
    data = {
        "kind": kind,
        "kind_name": REPORT_KINDS[kind],
        "start": start.isoformat(),
        "end": end.isoformat(),
        "label": label_of(kind, start, end),
        **now.summary(),
        "compare": comparisons,
        "top": now.top(),
        "trend": _trend(db, store_ids, kind, start, end, now),
        "stores": per_store,
        "notes": notes,
    }
    data["advice"] = advice(db, stores, data)
    return data


def advice(db: Session, stores: list[MerchantStore], data: dict) -> list[str]:
    """AI 店长的几句建议：按数套规则写，没有调模型，每句都能在报告里找到依据。"""
    lines: list[str] = []
    if not data["orders"] and not data["revenue_fen"]:
        return [
            "这段时间没有周边好店的订单，也没导入销售数据。导入收银系统的报表或在「销售数据」里手工录一下，报告才算得准。"
        ]
    if data["top"]:
        t = data["top"][0]
        when = {"day": "明天", "week": "下周", "month": "下个月"}[data["kind"]]
        lines.append(f"{t['name']}卖得最好（{t['qty']} 份），{when}照这个量多备一些。")
    first = data["compare"][0]
    if first["revenue_pct"] is not None and first["revenue_pct"] <= -20:
        lines.append(f"营业额{first['label']}少了 {-first['revenue_pct']}%，看看是不是缺货、天气或者营业时间有变化。")
    elif first["revenue_pct"] is not None and first["revenue_pct"] >= 20:
        lines.append(f"营业额{first['label']}多了 {first['revenue_pct']}%，把这几天做对的事记下来接着做。")
    store_ids = [s.id for s in stores]
    low = [x for r in restock(db, stores) for x in r["items"] if x["need"]]
    if low:
        x = low[0]
        left = "估计已经卖完了" if x["left"] == 0 else f"估计只够卖 {x['cover_days']} 天了"
        more = f"，还有 {len(low) - 1} 样也该补了" if len(low) > 1 else ""
        lines.append(f"{x['name']}{left}，建议补 {x['suggest']} 件{more}。")
    slow = hot_slow(db, store_ids)["slow"]
    if slow:
        names = "、".join(x["name"] for x in slow[:2])
        lines.append(f"{names}这一周卖得少，可以做个搭配或者用 AI 营销发条朋友圈。")
    return lines


def report_text(shop_name: str, data: dict) -> str:
    """推送和对话里用的一段话。"""
    head = f"【{shop_name} · {data['label']}{data['kind_name']}】"
    if not data["orders"] and not data["revenue_fen"]:
        return "\n".join([head, *data["advice"]])
    vs = [
        f"{c['label']}{'多' if c['revenue_pct'] >= 0 else '少'} {abs(c['revenue_pct'])}%"
        for c in data["compare"]
        if c["revenue_pct"] is not None
    ]
    lines = [
        head,
        f"营业额 {_yuan(data['revenue_fen'])}" + (f"（{'，'.join(vs)}）" if vs else ""),
        f"{data['orders']} 单，客单价 {_yuan(data['avg_fen'])}",
    ]
    if data["shop"]["orders"] and data["pos"]["revenue_fen"]:
        lines.append(
            f"其中周边好店 {data['shop']['orders']} 单 {_yuan(data['shop']['revenue_fen'])}，"
            f"收银 {_yuan(data['pos']['revenue_fen'])}"
        )
    if data["top"]:
        lines.append("卖得最好：" + "、".join(f"{t['name']} {t['qty']} 份" for t in data["top"]))
    if data["stores"]:
        lines.append("各门店：" + "；".join(f"{s['name']} {_yuan(s['revenue_fen'])}" for s in data["stores"]))
    lines += [f"建议：{a}" for a in data["advice"][:2]]
    return "\n".join(lines)


# ---------- 爆品与滞销（按周） ----------


def _active_names(db: Session, store_ids: list[int]) -> list[str]:
    names = db.scalars(
        select(ShopProduct.name).where(ShopProduct.store_id.in_(store_ids), ShopProduct.active).order_by(ShopProduct.id)
    )
    return list(dict.fromkeys(names))


def hot_slow(db: Session, store_ids: list[int], end: date | None = None) -> dict:
    """最近 7 天（到昨天）和再往前 7 天比：爆品是本周销量前 5，滞销是在售商品里本周销量低于平均的 0.3 倍。"""
    end = end or cn_today() - timedelta(days=1)
    start = end - timedelta(days=6)
    week = facts(db, store_ids, start, end)
    prev = facts(db, store_ids, start - timedelta(days=7), end - timedelta(days=7))
    names = _active_names(db, store_ids)
    qty = {n: week.items.get(n, [0, 0])[0] for n in names}
    avg = sum(qty.values()) / len(qty) if qty else 0
    hot = [
        {
            **t,
            "prev_qty": prev.items.get(t["name"], [0, 0])[0],
            "change_pct": pct(t["qty"], prev.items.get(t["name"], [0])[0]),
        }
        for t in week.top()
    ]
    slow = sorted(
        (
            {"name": n, "qty": q, "prev_qty": prev.items.get(n, [0, 0])[0]}
            for n, q in qty.items()
            if q < avg * SLOW_RATIO or q == 0
        ),
        key=lambda x: (x["qty"], x["name"]),
    )
    return {"start": start.isoformat(), "end": end.isoformat(), "avg_qty": round(avg, 1), "hot": hot, "slow": slow}


# ---------- 补货建议 ----------


def restock(db: Session, stores: list[MerchantStore], today: date | None = None) -> list[dict]:
    """每家门店：有库存数据的商品，估计还剩多少、够卖几天、要不要补、补多少。"""
    today = today or cn_today()
    out = []
    for store in stores:
        latest: dict[int, ShopStock] = {}
        stocks = db.scalars(
            select(ShopStock)
            .join(ShopProduct, ShopProduct.id == ShopStock.product_id)
            .where(
                ShopProduct.store_id == store.id,
                ShopProduct.active,
                ShopStock.on_date >= today - timedelta(days=STOCK_FRESH_DAYS),
            )
            .order_by(ShopStock.on_date)
        )
        for s in stocks:
            latest[s.product_id] = s  # 按日期排的，留下最近一次
        if not latest:
            out.append({"store_id": store.id, "store": store.name, "has_stock": False, "items": []})
            continue
        recent = facts(db, [store.id], today - timedelta(days=RESTOCK_SALES_DAYS), today - timedelta(days=1))
        after: dict[date, Facts] = {}  # 盘点日期 → 那天以后卖掉的（多数商品是同一天盘点的，只查一次）
        items = []
        for pid, s in latest.items():
            if s.on_date not in after:
                after[s.on_date] = facts(db, [store.id], s.on_date + timedelta(days=1), today)
            since = after[s.on_date].by_product.get(pid, 0)
            left = max(0, s.quantity - since)
            daily = recent.by_product.get(pid, 0) / RESTOCK_SALES_DAYS
            cover = round(left / daily, 1) if daily else None
            need = daily > 0 and left < daily * RESTOCK_COVER_DAYS
            items.append(
                {
                    "product_id": pid,
                    "name": db.get(ShopProduct, pid).name,
                    "stock": s.quantity,
                    "on_date": s.on_date.isoformat(),
                    "sold_since": since,
                    "left": left,
                    "daily": round(daily, 1),
                    "cover_days": cover,
                    "need": need,
                    "suggest": math.ceil(daily * RESTOCK_TARGET_DAYS - left) if need else 0,
                }
            )
        items.sort(key=lambda x: (not x["need"], x["cover_days"] if x["cover_days"] is not None else 1e9, x["name"]))
        out.append({"store_id": store.id, "store": store.name, "has_stock": True, "items": items})
    return out


# ---------- 排班建议 ----------


def _open_hours(store: MerchantStore) -> list[int] | None:
    m = shop.HOURS.search(store.hours or "")
    if not m:
        return None
    start, end = int(m[1]), int(m[3]) + (1 if int(m[4]) else 0)
    return list(range(start, end)) if start < end else [*range(start, 24), *range(0, end)]


def staffing(db: Session, store: MerchantStore, today: date | None = None) -> dict:
    """最近 4 周每小时平均几单，工作日、周末分开；按经营类别的接待能力算每个时段要几个人。"""
    today = today or cn_today()
    first = today - timedelta(weeks=STAFF_WEEKS)
    counts: dict[tuple[bool, int], float] = defaultdict(float)
    days_with_data: set[date] = set()
    for row in db.scalars(
        select(ShopHourlyOrders).where(
            ShopHourlyOrders.store_id == store.id, ShopHourlyOrders.on_date >= first, ShopHourlyOrders.on_date < today
        )
    ):
        counts[(row.on_date.weekday() >= 5, row.hour)] += row.orders
        days_with_data.add(row.on_date)
    for day, created_at in db.execute(
        select(ShopOrder.day, ShopOrder.created_at).where(
            ShopOrder.store_id == store.id,
            ShopOrder.day >= first,
            ShopOrder.day < today,
            ShopOrder.status != "cancelled",
        )
    ):
        counts[(day.weekday() >= 5, _cn_hour(created_at))] += 1
        days_with_data.add(day)
    capacity = STAFF_CAPACITY.get(store.merchant.category, STAFF_CAPACITY["其他"])
    result = {
        "store_id": store.id,
        "store": store.name,
        "hours": store.hours,
        "capacity": capacity,
        "weeks": STAFF_WEEKS,
        "days_with_data": len(days_with_data),
        "weekday": [],
        "weekend": [],
    }
    if not days_with_data:
        return result
    all_days = [first + timedelta(days=i) for i in range((today - first).days)]
    for weekend in (False, True):
        n_days = sum(1 for d in all_days if (d.weekday() >= 5) == weekend)
        hours = _open_hours(store) or sorted({h for (w, h) in counts if w == weekend})
        segments: list[dict] = []
        busiest = max(hours, key=lambda h: (counts.get((weekend, h), 0), -h))
        result["busiest_weekend" if weekend else "busiest_weekday"] = {
            "hour": f"{busiest:02d}:00",
            "orders": round(counts.get((weekend, busiest), 0) / n_days, 1),
        }
        for h in hours:
            avg = counts.get((weekend, h), 0) / n_days
            staff = max(1, math.ceil(avg / capacity))
            if segments and segments[-1]["staff"] == staff and segments[-1]["end_hour"] == h:
                seg = segments[-1]
                seg["end_hour"] = (h + 1) % 24
                seg["peak"] = max(seg["peak"], round(avg, 1))
            else:
                segments.append({"start_hour": h, "end_hour": (h + 1) % 24, "staff": staff, "peak": round(avg, 1)})
        for seg in segments:
            seg["start"], seg["end"] = f"{seg.pop('start_hour'):02d}:00", f"{seg.pop('end_hour'):02d}:00"
        result["weekend" if weekend else "weekday"] = segments
    return result


def staffing_text(s: dict) -> str:
    if not s["days_with_data"]:
        return f"{s['store']}最近 {s['weeks']} 周没有订单数据，排不了班。导入带下单时间的订单明细后再看。"
    parts = []
    for key, name in (("weekday", "工作日"), ("weekend", "周末")):
        segs = "；".join(f"{x['start']}–{x['end']} {x['staff']} 人" for x in s[key])
        busy = s[f"busiest_{key}"]
        parts.append(f"{name}：{segs}（最忙 {busy['hour']} 那个钟头，平均 {busy['orders']} 单）")
    return f"{s['store']}（每人每小时约接待 {s['capacity']} 单）\n" + "\n".join(parts)


# ---------- 手工录入（B5-51） ----------


@dataclass
class ManualItem:
    name: str
    quantity: int
    amount_fen: int
    stock: int | None = None


def manual(
    db: Session,
    store: MerchantStore,
    user_id: int,
    day: date,
    revenue_fen: int,
    orders: int,
    items: list[ManualItem],
) -> ShopSalesPeriod:
    """没有收银系统的商户按天录：营业额、笔数，卖了哪些可以不填。同一天再录一次覆盖上次的。"""
    today = cn_today()
    if day > today:
        raise HTTPException(400, "不能录还没到的日子")
    if day < today - timedelta(days=MANUAL_DAYS_BACK):
        raise HTTPException(400, f"最多补录 {MANUAL_DAYS_BACK} 天以前的")
    if not 0 <= revenue_fen <= MANUAL_REVENUE_MAX * 100:
        raise HTTPException(400, f"营业额要在 0～{MANUAL_REVENUE_MAX} 元之间")
    if orders < 0:
        raise HTTPException(400, "笔数不能是负数")
    if len(items) > MANUAL_ITEMS_MAX:
        raise HTTPException(400, f"一天最多录 {MANUAL_ITEMS_MAX} 种商品")
    names = [x.name.strip() for x in items]
    if any(not n for n in names):
        raise HTTPException(400, "商品名称不能空着")
    if len(set(names)) != len(names):
        raise HTTPException(400, "同一种商品录了两遍，合成一行再保存")
    if any(x.quantity < 0 or x.amount_fen < 0 or (x.stock is not None and x.stock < 0) for x in items):
        raise HTTPException(400, "销量、金额、库存不能是负数")
    lines = [
        shop.Line(
            line=i,
            name=n[:80],
            code="",
            category="",
            quantity=x.quantity,
            amount_fen=x.amount_fen,
            price_fen=None,
            stock=x.stock,
            day=day,
        )
        for i, (n, x) in enumerate(zip(names, items, strict=True), 1)
    ]
    period = shop.Period(day, day, lines)
    period.replaces = db.scalar(
        select(ShopSalesPeriod).where(
            ShopSalesPeriod.store_id == store.id,
            ShopSalesPeriod.start_date == day,
            ShopSalesPeriod.end_date == day,
            ShopSalesPeriod.source == "manual",
        )
    )
    created = shop.apply(db, store, "manual", [period], user_id)[0]
    created.revenue_fen, created.orders = revenue_fen, orders
    db.flush()
    return created


def stocks_of(db: Session, period: ShopSalesPeriod) -> list[ShopStock]:
    """这次录入、导入一起记下的库存。"""
    return list(db.scalars(select(ShopStock).where(ShopStock.period_id == period.id)))


# ---------- 推送（B3-55） ----------


def due_reports(today: date) -> list[tuple[str, date]]:
    """今天 8 点要推哪几份：每天推昨天的日报，周一加上周的周报，1 号加上个月的月报。"""
    due = [("day", today - timedelta(days=1))]
    if today.weekday() == 0:
        due.append(("week", today - timedelta(days=7)))
    if today.day == 1:
        due.append(("month", today - timedelta(days=1)))
    return due


def push_merchant(db: Session, merchant: Merchant, today: date) -> list[ShopReport]:
    """给一个商户生成今天该推的报告；已经推过的跳过。"""
    created = []
    for kind, ref in due_reports(today):
        start, end = period_of(kind, ref)
        exists = db.scalar(
            select(ShopReport.id).where(
                ShopReport.merchant_id == merchant.id, ShopReport.kind == kind, ShopReport.start_date == start
            )
        )
        if exists:
            continue
        data = report(db, merchant.stores, kind, ref)
        r = ShopReport(
            merchant_id=merchant.id,
            kind=kind,
            start_date=start,
            end_date=end,
            text=report_text(merchant.name, data),
            data=data,
        )
        db.add(r)
        created.append(r)
        for owner in db.scalars(
            select(MerchantUser).where(
                MerchantUser.merchant_id == merchant.id, MerchantUser.role == "owner", MerchantUser.active
            )
        ):
            notify.send(
                db,
                biz="shop",
                title=f"{data['label']}{data['kind_name']}",
                body=sms_text(merchant.name, data),
                phone=owner.phone,
                channels=("sms",),
            )
    db.flush()
    return created


def sms_text(name: str, data: dict) -> str:
    """推送时发给店长的短信：一句话说营业额、单数和比上一期，细的去商户端看。"""
    first = data["compare"][0]
    pct = first["revenue_pct"]
    if pct is None:
        trend = ""
    elif pct == 0:
        trend = f"，{first['label']}持平"
    else:
        trend = f"，{first['label']}{'多' if pct > 0 else '少'} {abs(pct)}%"
    head = f"{name}{data['label']}{data['kind_name']}"
    return f"{head}：营业额 {_yuan(data['revenue_fen'])}，{data['orders']} 单{trend}。详细的在商户端「经营报告」。"


def push_due(now: datetime | None = None) -> bool:
    now = (now or datetime.now(CN)).astimezone(CN)
    return now.hour >= PUSH_HOUR


def push_reports(db: Session, today: date | None = None) -> int:
    """给所有已通过审核的商户推今天该推的报告，返回推了几份。不 commit，跟调用方（定时任务）一起提交。"""
    today = today or cn_today()
    count = 0
    for m in db.scalars(select(Merchant).order_by(Merchant.id)):
        if STATUS[m.status][2]:
            count += len(push_merchant(db, m, today))
    return count


@jobs.daily("shop.push_reports", f"{PUSH_HOUR:02d}:00")
def push_job(db: Session, now: datetime) -> int:
    """每天 8 点给店长推经营日报（周一加周报、1 号加月报）并发短信（B3-55）。"""
    return push_reports(db, cn_date(now))
