"""数据产品：只卖聚合后的统计结果。设计 → 合规审查 → 脱敏验证 → 上架 → 订阅。

上架要过的三道关都是真校验：
1. 合规审查：产品用到的每类数据都要有给这个产品的、生效中的数据授权（授权审计里审批），覆盖用到的字段；
   不能用直接标识（姓名、手机号、身份证号、门牌号）；法务写意见。
2. 脱敏验证：按产品的统计单元 × 分组维度，用平台真实数据（居民档案 / 服务工单 / 满意度问卷）分组算——
   最小一格 ≥ 20 人（单）；叠加一个攻击者常知道的背景信息（年龄段 / 品类 / 业务线）后每格仍 ≥ 5；验证结果 30 天内有效。
3. 上架：验证通过且没过期、授权仍然有效、定了价。上架后授权被回收的，系统自动下架。
订阅是合作方在门户下单（模拟）；每月底按订阅天数折算出账，生成应收结算单（和套餐、Token 月底出账同一套）。
订阅收入按分成规则「数据服务调用」的物业比例，按产品数据在各小区的记录占比分给各小区物业（进物业分润单）。
"""

import re
from calendar import monthrange
from collections import Counter
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import datagov, eco, rules
from .fulfil import FlowError, current_period, log, period_range
from .models import (
    DataBill,
    DataGrant,
    DataProduct,
    DataSub,
    ProfitBill,
    ProfitLine,
    Resident,
    ServiceOrder,
    Settlement,
    Survey,
)
from .timeutil import CN, cn_date

SYSTEM = "系统"
BUILDING = re.compile(r"(\d+)\s*(?:栋|幢|号楼)")


def _no(db: Session) -> str:
    n = db.scalar(select(func.count(DataProduct.id))) or 0
    return f"DP-{n + 1:03d}"


def _need(d: DataProduct, *status: str) -> None:
    if d.status not in status:
        raise FlowError(f"这个产品现在是「{rules.DP_STATUS[d.status]}」，不能这样操作")


def level(d: DataProduct) -> str:
    return rules.DP_LEVELS[d.unit]


def stage(d: DataProduct, subs: int) -> str:
    """流程条上的环节：上架且有在订的算「订阅」；下架停在下架前那一步"""
    if d.status == "off":
        return d.stopped_at or "listed"
    if d.status == "listed" and subs:
        return "subscribed"
    return d.status


# ---------------- 基础数据：按真实表分组 ----------------


def _age_band(birth: int | None, year: int) -> str | None:
    if birth is None:
        return None
    age = year - birth
    for lo, hi, name in rules.DP_AGE_BANDS:
        if lo <= age < hi:
            return name
    return None


def records(db: Session, d: DataProduct | None, base: str, at: datetime) -> list[dict]:
    """产品基础表到 at 为止的记录（只取分组要用的列）；d 带过滤条件"""
    year = (at + CN).year
    f = d.filters if d else {}
    out = []
    if base == "resident":
        for r in db.execute(
            select(Resident.community_id, Resident.house, Resident.birth_year).where(Resident.registered_at <= at)
        ):
            band = _age_band(r.birth_year, year)
            if f.get("min_age") and (r.birth_year is None or year - r.birth_year < f["min_age"]):
                continue
            m = BUILDING.search(r.house or "")
            out.append({"community": r.community_id, "building": m.group(1) if m else "?", "age_band": band})
    elif base == "order":
        for o in db.execute(
            select(
                ServiceOrder.community_id, ServiceOrder.address, ServiceOrder.category, ServiceOrder.created_at
            ).where(ServiceOrder.created_at <= at, ServiceOrder.status != "cancelled")
        ):
            if f.get("categories") and o.category not in f["categories"]:
                continue
            m = BUILDING.search(o.address or "")
            out.append(
                {
                    "community": o.community_id,
                    "building": m.group(1) if m else "?",
                    "category": o.category,
                    "month": f"{(o.created_at + CN):%Y-%m}",
                }
            )
    elif base == "survey":
        for s in db.execute(
            select(Survey.community_id, Survey.line, Survey.answered_at).where(
                Survey.answered_at.is_not(None), Survey.answered_at <= at
            )
        ):
            out.append(
                {
                    "community": s.community_id,
                    "building": "?",
                    "line": s.line or "nps",
                    "month": f"{(s.answered_at + CN):%Y-%m}",
                }
            )
    return out


def base_count(db: Session, base: str, at: datetime) -> int:
    return len(records(db, None, base, at))


def _key(r: dict, unit: str, dims: list[str]) -> tuple | None:
    k = ()
    if unit == "community":
        k = (r["community"],)
    elif unit == "building":
        k = (r["community"], r["building"])
    for dim in dims:
        if r.get(dim) is None:
            return None
        k += (r[dim],)
    return k


def cells(rows: list[dict], unit: str, dims: list[str]) -> Counter:
    c: Counter = Counter()
    for r in rows:
        k = _key(r, unit, dims)
        if k is not None:
            c[k] += 1
    return c


def community_share(db: Session, d: DataProduct, at: datetime) -> dict[int, float]:
    """产品数据在各小区的记录占比（分给各小区物业用）"""
    c = Counter(r["community"] for r in records(db, d, d.base, at))
    total = sum(c.values())
    return {k: v / total for k, v in c.items()} if total else {}


# ---------------- 设计、合规审查 ----------------


def _check_def(base: str, unit: str, dims: list[str], sources: dict, cycle: str, price: float) -> None:
    if base not in rules.DP_BASES:
        raise FlowError("基础数据不对")
    if unit not in rules.DP_UNITS:
        raise FlowError("统计单元不对")
    bad = [x for x in dims if x not in rules.DP_BASES[base]["dims"]]
    if bad:
        raise FlowError(f"「{rules.DP_BASES[base]['name']}」不能按这些维度分组：{'、'.join(bad)}")
    for ds, fields in sources.items():
        if ds not in rules.DATASETS or not fields or any(f not in rules.DATASETS[ds]["fields"] for f in fields):
            raise FlowError("用到的数据或字段不对")
    if cycle not in rules.DP_CYCLES:
        raise FlowError("计费周期不对")
    if price < 0:
        raise FlowError("价格不能是负数")


def create(
    db: Session,
    *,
    name: str,
    desc: str,
    base: str,
    unit: str,
    dims: list[str],
    filters: dict,
    sources: dict,
    form: str,
    cycle: str,
    price: float,
    actor: str,
    at: datetime,
) -> DataProduct:
    if not name.strip():
        raise FlowError("填产品名称")
    _check_def(base, unit, dims, sources, cycle, price)
    d = DataProduct(
        no=_no(db),
        name=name.strip(),
        desc=desc.strip(),
        base=base,
        unit=unit,
        dims=dims,
        filters=filters,
        sources=sources,
        form=form.strip(),
        cycle=cycle,
        price=price,
        status="design",
        created_by=actor,
        created_at=at,
    )
    db.add(d)
    db.flush()
    log(db, "dprod", d.id, actor, "立项设计", d.desc, at)
    return d


def edit(db: Session, d: DataProduct, unit: str, dims: list[str], price: float, actor: str, at: datetime) -> None:
    """改统计口径 / 价格：设计、脱敏验证没过时可以改（比如把楼栋放大到小区），改了要重跑脱敏验证"""
    _need(d, "design", "desens")
    _check_def(d.base, unit, dims, d.sources, d.cycle, price)
    names = rules.DP_BASES[d.base]["dims"]

    def text(u: str, ds: list[str], p: float) -> str:
        return f"{rules.DP_UNITS[u]}{' × ' + '、'.join(names[x] for x in ds) if ds else ''} ¥{p:g}"

    before = text(d.unit, d.dims, d.price)
    d.unit, d.dims, d.price = unit, dims, price
    d.checks, d.verified_at = {}, None
    after = text(unit, dims, price)
    log(db, "dprod", d.id, actor, "调整统计口径", f"{before} → {after}；要重新跑脱敏验证", at)


def direct_fields(d: DataProduct) -> list[str]:
    return [
        rules.DATASETS[ds]["fields"][f] for ds, fs in d.sources.items() for f in fs if f in rules.DATASETS[ds]["direct"]
    ]


def grant_block(db: Session, d: DataProduct) -> list[str]:
    """每类数据都要有给这个产品的、生效中的授权，覆盖用到的字段"""
    miss = []
    for ds, fields in d.sources.items():
        g = datagov.active_grant(db, "product", d.id, ds)
        name = rules.DATASETS[ds]["name"]
        if not g:
            pend = db.scalar(
                select(DataGrant.no).where(
                    DataGrant.grantee_kind == "product",
                    DataGrant.grantee_id == d.id,
                    DataGrant.dataset == ds,
                    DataGrant.status.in_(("apply", "approve", "paused")),
                )
            )
            miss.append(f"「{name}」没有生效中的数据授权" + (f"（{pend} 还在走流程 / 暂停中）" if pend else ""))
            continue
        lack = [rules.DATASETS[ds]["fields"][f] for f in fields if f not in g.fields]
        if lack:
            miss.append(f"「{name}」授权 {g.no} 没覆盖 {'、'.join(lack)}")
    return miss


def submit(db: Session, d: DataProduct, actor: str, at: datetime) -> None:
    _need(d, "design")
    if not d.sources:
        raise FlowError("写清楚用到哪些数据")
    if rules.DP_BASES[d.base]["dataset"] not in d.sources:
        raise FlowError(f"按「{rules.DP_BASES[d.base]['name']}」统计，用到的数据里要有它")
    if d.price <= 0:
        raise FlowError("定一个价格")
    d.status, d.opinion = "compliance", ""
    log(db, "dprod", d.id, actor, "提交合规审查", "", at)


def request_grants(db: Session, d: DataProduct, actor: str, at: datetime) -> list[DataGrant]:
    """给产品没有授权的数据提授权申请（材料齐全直接转审批），到授权审计里审批"""
    _need(d, "design", "compliance", "desens", "listed")
    made = []
    for ds, fields in d.sources.items():
        open_ = db.scalar(
            select(DataGrant.id).where(
                DataGrant.grantee_kind == "product",
                DataGrant.grantee_id == d.id,
                DataGrant.dataset == ds,
                DataGrant.status.in_(datagov.OPEN),
            )
        )
        if open_:
            continue
        g = datagov.apply(
            db,
            kind="product",
            grantee_id=d.id,
            dataset=ds,
            fields=fields,
            purpose=f"数据产品「{d.name}」{rules.DP_UNITS[d.unit]}聚合统计，只出聚合结果",
            basis="consent",
            daily_limit=max(1000, base_count(db, d.base, at) * 2),
            export=False,
            actor=actor,
            at=at,
        )
        datagov.submit(db, g, actor, at)
        made.append(g)
    if not made:
        raise FlowError("用到的数据都已经有授权（或在走流程）")
    log(db, "dprod", d.id, actor, "申请数据授权", "、".join(g.no for g in made) + "，到授权审计审批", at)
    return made


def legal(db: Session, d: DataProduct, ok: bool, note: str, actor: str, at: datetime) -> None:
    """法务审查：通过要授权齐全、不用直接标识；不通过退回设计"""
    _need(d, "compliance")
    if not note.strip():
        raise FlowError("写一下法务意见")
    if not ok:
        d.status, d.opinion = "design", note.strip()
        log(db, "dprod", d.id, actor, "合规审查不通过，退回修改", note.strip(), at)
        return
    miss = grant_block(db, d)
    direct = direct_fields(d)
    if direct:
        miss.append(f"用到了直接标识：{'、'.join(direct)}")
    if miss:
        raise FlowError("合规审查还不能通过：" + "；".join(miss))
    d.status, d.legal_note, d.opinion = "desens", note.strip(), ""
    log(db, "dprod", d.id, actor, "合规审查通过", note.strip(), at)


# ---------------- 脱敏验证、上架 ----------------


def verify(db: Session, d: DataProduct, actor: str, at: datetime) -> dict:
    """按统计口径用真实数据分组：最小格、叠加背景信息后的最小格、直接标识"""
    _need(d, "desens", "listed")
    rows = records(db, d, d.base, at)
    c = cells(rows, d.unit, d.dims)
    k_min = min(c.values()) if c else 0
    k_cell = min(c, key=c.get) if c else None
    extra = rules.DP_REID_DIM[d.base]
    reid_dims = d.dims if extra in d.dims else [*d.dims, extra]
    c2 = cells(rows, d.unit, reid_dims)
    r_min = min(c2.values()) if c2 else 0
    direct = direct_fields(d)
    out = {
        "direct": {"ok": not direct, "fields": direct},
        "k": {
            "ok": bool(c) and k_min >= rules.DP_K_MIN,
            "min": k_min,
            "cell": _cell_name(db, d, k_cell),
            "cells": len(c),
            "records": sum(c.values()),
            "bar": rules.DP_K_MIN,
        },
        "reid": {
            "ok": bool(c2) and r_min >= rules.DP_REID_K,
            "min": r_min,
            "dim": rules.DP_BASES[d.base]["dims"].get(extra, extra),
            "bar": rules.DP_REID_K,
        },
        "at": at.isoformat(),
    }
    out["ok"] = out["direct"]["ok"] and out["k"]["ok"] and out["reid"]["ok"]
    d.checks, d.verified_at = out, at
    note = (
        f"{len(c)} 格、{sum(c.values())} 条；最小一格 {k_min}（线 {rules.DP_K_MIN}）；"
        f"叠加{out['reid']['dim']}后最小 {r_min}（线 {rules.DP_REID_K}）；{'通过' if out['ok'] else '不通过'}"
    )
    log(db, "dprod", d.id, actor, "跑脱敏验证", note, at)
    return out


def _cell_name(db: Session, d: DataProduct, k: tuple | None) -> str:
    if k is None:
        return ""
    from .models import Community

    parts = list(k)
    out = []
    if d.unit in ("community", "building"):
        c = db.get(Community, parts.pop(0))
        out.append(c.name if c else "?")
    if d.unit == "building":
        out.append(f"{parts.pop(0)} 栋")
    out += [str(p) for p in parts]
    return " · ".join(out) or "全区"


def list_block(db: Session, d: DataProduct, at: datetime) -> list[str]:
    miss = []
    if not d.checks:
        miss.append("还没跑脱敏验证")
    elif not d.checks.get("ok"):
        miss.append("脱敏验证没通过（放大统计单元或减少分组维度后重跑）")
    elif d.verified_at and d.verified_at + timedelta(days=rules.DP_VERIFY_DAYS) < at:
        miss.append(f"脱敏验证超过 {rules.DP_VERIFY_DAYS} 天，重跑一次")
    miss += grant_block(db, d)
    if d.price <= 0:
        miss.append("还没定价")
    return miss


def list_(db: Session, d: DataProduct, actor: str, at: datetime) -> None:
    _need(d, "desens")
    miss = list_block(db, d, at)
    if miss:
        raise FlowError("还不能上架：" + "；".join(miss))
    d.status, d.listed_at = "listed", at
    log(
        db,
        "dprod",
        d.id,
        actor,
        "三道关都过了，上架到合作方门户",
        f"{rules.DP_LEVEL_NAMES[level(d)]} · ¥{d.price:g}",
        at,
    )


def active_subs(db: Session, d: DataProduct) -> list[DataSub]:
    return list(db.scalars(select(DataSub).where(DataSub.product_id == d.id, DataSub.status == "active")))


def subscribe(db: Session, d: DataProduct, who: str, kind: str, start: date, actor: str, at: datetime) -> DataSub:
    """合作方在门户下单订阅（模拟）"""
    _need(d, "listed")
    if not who.strip() or kind not in rules.DP_SUBSCRIBER_KINDS:
        raise FlowError("填订阅方和类型")
    if start < cn_date(at):
        raise FlowError("订阅从今天或以后开始")
    if any(s.subscriber == who.strip() for s in active_subs(db, d)):
        raise FlowError(f"{who} 已经在订这个产品")
    s = DataSub(product_id=d.id, subscriber=who.strip(), kind=kind, start_on=start, status="active", created_at=at)
    if d.cycle == "once":
        s.end_on = start  # 一次性报告：交付即结束
        s.status = "ended"
        s.end_reason = "一次性交付"
    db.add(s)
    db.flush()
    log(db, "dprod", d.id, actor, f"{s.subscriber} 订阅", f"{rules.DP_SUBSCRIBER_KINDS[kind]}，{start} 起", at)
    return s


def end_sub(db: Session, s: DataSub, reason: str, actor: str, at: datetime) -> None:
    if s.status != "active":
        raise FlowError("这个订阅已经结束")
    s.status, s.end_on, s.end_reason = "ended", max(cn_date(at), s.start_on), reason.strip() or "退订"
    log(db, "dprod", s.product_id, actor, f"{s.subscriber} 退订", f"{s.end_on} 止，当月按天折算", at)


def off(db: Session, d: DataProduct, reason: str, actor: str, at: datetime) -> None:
    """下架：订阅方立即不能再取数，订阅到今天为止，当月按天折算"""
    _need(d, "listed")
    if not reason.strip():
        raise FlowError("写一下下架原因")
    subs = active_subs(db, d)
    d.stopped_at = "subscribed" if subs else "listed"
    for s in subs:
        s.status, s.end_on, s.end_reason = "ended", max(cn_date(at), s.start_on), "产品下架"
    d.status, d.opinion, d.off_at = "off", reason.strip(), at
    log(db, "dprod", d.id, actor, "下架", f"{reason.strip()}；订阅到今天为止，本月按天折算", at)


def reopen(db: Session, d: DataProduct, actor: str, at: datetime) -> None:
    _need(d, "off")
    d.status, d.stopped_at, d.checks, d.verified_at, d.off_at = "compliance", "", {}, None, None
    log(db, "dprod", d.id, actor, "整改后重新提交合规审查", "", at)


# ---------------- 月底出账、授权失效自动下架 ----------------


def _month_days(period: str) -> int:
    y, m = map(int, period.split("-"))
    return monthrange(y, m)[1]


def bill_amount(d: DataProduct, s: DataSub, period: str) -> tuple[int, float, float]:
    """某个订阅某个月：订了几天、折合几个订阅月、金额"""
    start, end = period_range(period)
    a, b = cn_date(start), cn_date(end) - timedelta(days=1)
    lo, hi = max(a, s.start_on), min(b, s.end_on or b)
    if hi < lo:
        return 0, 0.0, 0.0
    days = (hi - lo).days + 1
    if d.cycle == "once":
        return (1, 1.0, d.price) if a <= s.start_on <= b else (0, 0.0, 0.0)
    units = days / _month_days(period)
    per = d.price if d.cycle == "month" else d.price / 3
    return days, units, round(per * units, 2)


def _bill(db: Session, s: DataSub, period: str, at: datetime) -> DataBill | None:
    from .money import _settle_no  # 结算单编号和分润、套餐出账共用一套

    d = s.product
    days, units, amount = bill_amount(d, s, period)
    b = DataBill(sub_id=s.id, period=period, days=days, units=round(units, 4), amount=amount, created_at=at)
    db.add(b)
    db.flush()
    if amount <= 0:
        return b
    m = int(period[5:])
    st = Settlement(
        no=_settle_no(db, period),
        period=period,
        direction="in",
        party=s.subscriber,
        source=f"数据产品 · {d.name} · {m} 月订阅",
        system_amount=amount,
        created_at=at,
    )
    db.add(st)
    db.flush()
    b.settlement_id = st.id
    how = (
        "一次性"
        if d.cycle == "once"
        else f"{days} 天 / {_month_days(period)} 天 × {rules.DP_CYCLES[d.cycle]} ¥{d.price:g}"
    )
    log(db, "dprod", d.id, SYSTEM, f"{m} 月出账", f"{s.subscriber}：{how} = ¥{amount:g}，结算单 {st.no}", at)
    log(
        db,
        "settle",
        st.id,
        SYSTEM,
        "生成结算单",
        f"{s.subscriber} 订阅「{d.name}」{period} 月账单 ¥{amount:g}；已推送给对方确认",
        at,
    )
    return b


def _next(period: str) -> str:
    y, m = map(int, period.split("-"))
    return f"{y + (m == 12)}-{m % 12 + 1:02d}"


def tick(db: Session, now: datetime) -> int:
    """授权被回收的上架产品自动下架；上个月（及以前没出过的）订阅月底出账"""
    n = 0
    for d in db.scalars(select(DataProduct).where(DataProduct.status == "listed").order_by(DataProduct.id)):
        gone = [
            g
            for ds in d.sources
            for g in db.scalars(
                select(DataGrant)
                .where(
                    DataGrant.grantee_kind == "product",
                    DataGrant.grantee_id == d.id,
                    DataGrant.dataset == ds,
                    DataGrant.status == "revoked",
                    DataGrant.closed_at <= now,
                )
                .order_by(DataGrant.closed_at.desc())
                .limit(1)
            )
            if not datagov.active_grant(db, "product", d.id, ds)
        ]
        if gone:
            t = max(g.closed_at for g in gone)
            off(db, d, f"数据授权 {'、'.join(g.no for g in gone)} 已回收，系统自动下架", SYSTEM, t)
            n += 1
    cur = current_period(now)
    for s in db.scalars(select(DataSub).order_by(DataSub.id)):
        done = set(db.scalars(select(DataBill.period).where(DataBill.sub_id == s.id)))
        p = f"{s.start_on:%Y-%m}"
        while p < cur:
            _, end = period_range(p)
            if p not in done and end + timedelta(hours=1) <= now:
                _bill(db, s, p, end + timedelta(hours=1))
                n += 1
            if s.end_on and p >= f"{s.end_on:%Y-%m}":
                break
            p = _next(p)
    return n


def revenue(db: Session, period: str) -> dict[int, float]:
    """某账期各产品的订阅收入（出了账的）"""
    out: dict[int, float] = {}
    for b, pid in db.execute(
        select(DataBill, DataSub.product_id)
        .join(DataSub, DataSub.id == DataBill.sub_id)
        .where(DataBill.period == period)
    ):
        out[pid] = out.get(pid, 0) + b.amount
    return out


def property_lines(db: Session, community_id: int, period: str) -> list[tuple[float, str, str]]:
    """物业分润单里的数据产品分成：产品某月订阅收入 × 那个月分成规则「数据服务调用」的物业比例 × 本小区数据占比。
    每个产品每个月只分一次（行的 ref 记「产品编号 月份」）；那个月的分润单已经发给物业（锁定）时还没分到的，进下一期。"""
    done = set(
        db.scalars(
            select(ProfitLine.ref)
            .join(ProfitBill, ProfitBill.id == ProfitLine.bill_id)
            .where(ProfitBill.kind == "property", ProfitBill.community_id == community_id, ProfitLine.kind == "data")
        )
    )
    rows = db.execute(
        select(DataBill.period, DataSub.product_id, func.sum(DataBill.amount))
        .join(DataSub, DataSub.id == DataBill.sub_id)
        .where(DataBill.period <= period)
        .group_by(DataBill.period, DataSub.product_id)
        .order_by(DataBill.period, DataSub.product_id)
    )
    out = []
    for q, pid, rev in rows:
        d = db.get(DataProduct, pid)
        ref = f"{d.no} {q}"
        r = eco.rule_for(db, rules.DP_REVENUE_CLASS, q)
        if not rev or ref in done or not r or not r.property:
            continue
        _, end = period_range(q)
        share = community_share(db, d, end).get(community_id, 0)
        amount = round(rev * r.property / 100 * share, 2)
        if amount:
            late = f"（{int(q[5:])} 月的，补记）" if q < period else ""
            note = f"{d.name}{late} 收入 ¥{rev:g} × {r.property}% × 本小区数据占 {share * 100:.1f}%（数据服务 v{r.version}）"
            out.append((amount, ref, note))
    return out
