"""授权审计：数据授权 申请 → 审批 → 生效 → 定期复审 → 到期回收；访问日志与异常访问。

- 申请时按规则查：字段要在数据目录里；敏感个人信息要居民单独同意或法定职责；第三方智能体只能用上架时申请过的数据、
  不能拿直接标识和敏感信息；数据产品不能取直接标识；只有运营人员、其他机构、数据产品能申请导出；同一使用方同一类数据
  只能有一条在走。审批、复审续期只有管理员能做。有效期：平台内部 12 个月、第三方 6 个月。
- 到期前 15 天自动发起复审；到期没续期的自动回收（tick，按到期那一刻补记）。
- 访问日志是使用方那边发生的，按天模拟补到昨天（量按真实数据算：自营智能体按当天对话数、第三方按调用数、
  服务商按当天的服务单、数据产品每晚按基础表全量算一遍）；异常按规则从日志现算：超范围读取、超频、非工作时间批量导出、
  没有导出权限却导出、授权不在生效期（已拦截）。超范围、夜间批量导出、无权导出一发生，系统当场暂停授权。
"""

import random
from collections import defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import qualify, rules
from .fulfil import FlowError, log
from .models import (
    Agent,
    DailyStat,
    DataAccess,
    DataGrant,
    DataProduct,
    Listing,
    ListingDay,
    Provider,
    ServiceOrder,
    User,
)
from .services import get_setting, set_setting
from .timeutil import CN, cn_date, cn_day_start

SYSTEM = "系统"
SIM_KEY = "md_access_until"
USABLE = ("active", "review")
OPEN = ("apply", "approve", "active", "review", "paused")


def _no(db: Session, at: datetime) -> str:
    ym = (at + CN).strftime("%y%m")
    n = db.scalar(select(func.count(DataGrant.id)).where(DataGrant.no.like(f"AU-{ym}-%"))) or 0
    return f"AU-{ym}-{n + 1:03d}"


def add_months(d: date, n: int) -> date:
    y, m = divmod(d.month - 1 + n, 12)
    y, m = d.year + y, m + 1
    last = (date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)).day
    return date(y, m, min(d.day, last))


def months_for(kind: str) -> int:
    return rules.GRANT_MONTHS["third" if kind in rules.GRANT_THIRD else "inside"]


def _need(g: DataGrant, *status: str) -> None:
    if g.status not in status:
        raise FlowError(f"这条授权现在是「{rules.GRANT_STATUS[g.status]}」，不能这样操作")


# ---------------- 使用方 ----------------


def grantee_name(db: Session, kind: str, gid: int | None, name: str = "") -> str:
    """使用方存在、处在能用数据的阶段，返回名字；其他机构直接用填的名字"""
    if kind == "agent":
        a = db.get(Agent, gid or 0)
        if not a or a.status == "archived":
            raise FlowError("没有这个自营智能体（或已归档）")
        return a.name
    if kind == "listing":
        x = db.get(Listing, gid or 0)
        if not x or x.status not in ("review", "gray", "live"):
            raise FlowError("第三方智能体要在审核、灰度或已上架")
        return x.name
    if kind == "provider":
        p = db.get(Provider, gid or 0)
        if not p or not qualify.onboarded(p):
            raise FlowError("服务商要已入驻到能接单的阶段")
        return p.name
    if kind == "product":
        d = db.get(DataProduct, gid or 0)
        if not d:
            raise FlowError("没有这个数据产品")
        return d.name
    if kind == "staff":
        u = db.get(User, gid or 0)
        if not u or not u.active:
            raise FlowError("没有这个运营账号")
        return u.name
    if kind == "partner":
        if not name.strip():
            raise FlowError("填机构名称")
        return name.strip()
    raise FlowError("使用方类型不对")


def grantee_options(db: Session) -> dict[str, list[dict]]:
    return {
        "agent": [{"id": a.id, "name": a.name} for a in db.scalars(select(Agent).where(Agent.status != "archived"))],
        "listing": [
            {"id": x.id, "name": x.name, "perms": x.perms}
            for x in db.scalars(select(Listing).where(Listing.status.in_(("review", "gray", "live"))))
        ],
        "provider": [{"id": p.id, "name": p.name} for p in db.scalars(select(Provider)) if qualify.onboarded(p)],
        "product": [{"id": d.id, "name": d.name} for d in db.scalars(select(DataProduct))],
        "staff": [{"id": u.id, "name": u.name} for u in db.scalars(select(User).where(User.active))],
    }


# ---------------- 规则 ----------------


def check(db: Session, g: DataGrant) -> list[str]:
    """授权能不能批：返回不合规的地方（空 = 可以）"""
    miss = []
    ds = rules.DATASETS.get(g.dataset)
    if not ds:
        return ["没有这类数据"]
    bad = [f for f in g.fields if f not in ds["fields"]]
    if not g.fields or bad:
        miss.append("选要用的字段" if not g.fields else f"「{ds['name']}」里没有这些字段：{'、'.join(bad)}")
    if len(g.purpose.strip()) < 6:
        miss.append("用途写清楚（至少 6 个字）")
    if g.basis not in rules.GRANT_BASIS:
        miss.append("选授权依据")
    names = ds["fields"]
    sens = [names[f] for f in g.fields if f in ds["sensitive"]]
    direct = [names[f] for f in g.fields if f in ds["direct"]]
    if sens and g.basis not in rules.GRANT_SENSITIVE_BASIS:
        miss.append(f"{'、'.join(sens)} 是敏感个人信息，要居民单独同意或法定职责，合同约定不够")
    if g.grantee_kind == "listing":
        x = db.get(Listing, g.grantee_id or 0)
        allowed = {rules.PERM_DATASET[p] for p in (x.perms if x else []) if p in rules.PERM_DATASET}
        if g.dataset not in allowed:
            miss.append(f"这个第三方智能体上架时没有申请「{ds['name']}」的权限，超出范围")
        if sens or direct:
            miss.append(f"第三方智能体不能拿直接标识和敏感信息：{'、'.join(dict.fromkeys(direct + sens))}")
    if g.grantee_kind == "product" and direct:
        miss.append(f"数据产品只出聚合结果，不能取直接标识：{'、'.join(direct)}")
    if g.export and g.grantee_kind not in rules.GRANT_EXPORT_KINDS:
        miss.append(f"{rules.GRANTEE_KINDS[g.grantee_kind]}不能申请导出，只能按次查询 / 调用")
    if g.daily_limit < 1:
        miss.append("每日上限至少 1 条")
    dup = db.scalar(
        select(DataGrant.no).where(
            DataGrant.id != g.id,
            DataGrant.grantee_kind == g.grantee_kind,
            DataGrant.grantee_id == g.grantee_id if g.grantee_id else DataGrant.grantee == g.grantee,
            DataGrant.dataset == g.dataset,
            DataGrant.status.in_(OPEN),
        )
    )
    if dup:
        miss.append(f"这个使用方的「{ds['name']}」已经有一条授权 {dup}，在原授权上复审或回收后再申请")
    return miss


# ---------------- 流转 ----------------


def apply(
    db: Session,
    *,
    kind: str,
    grantee_id: int | None,
    name: str = "",
    dataset: str,
    fields: list[str],
    purpose: str,
    basis: str,
    daily_limit: int,
    export: bool,
    actor: str,
    at: datetime,
    sim: dict | None = None,
) -> DataGrant:
    who = grantee_name(db, kind, grantee_id, name)
    if dataset not in rules.DATASETS:
        raise FlowError("没有这类数据")
    g = DataGrant(
        no=_no(db, at),
        grantee_kind=kind,
        grantee_id=grantee_id if kind != "partner" else None,
        grantee=who,
        dataset=dataset,
        fields=list(dict.fromkeys(fields)),
        purpose=purpose.strip(),
        basis=basis,
        daily_limit=daily_limit,
        export=export,
        status="apply",
        applicant=actor,
        sim=sim or {},
        created_at=at,
    )
    db.add(g)
    db.flush()
    names = "、".join(rules.DATASETS[dataset]["fields"].get(f, f) for f in g.fields)
    log(db, "grant", g.id, actor, "提交授权申请", f"{rules.DATASETS[dataset]['name']}：{names}；用途：{g.purpose}", at)
    return g


def amend(
    db: Session,
    g: DataGrant,
    *,
    fields: list[str],
    purpose: str,
    basis: str,
    daily_limit: int,
    export: bool,
    actor: str,
    at: datetime,
) -> None:
    """待补材料时按核对意见修改申请（使用方和数据类型不能改，要换就重新申请）"""
    _need(g, "apply")
    before = check(db, g)
    g.fields, g.purpose, g.basis = list(dict.fromkeys(fields)), purpose.strip(), basis
    g.daily_limit, g.export = daily_limit, export
    names = "、".join(rules.DATASETS[g.dataset]["fields"].get(f, f) for f in g.fields)
    tail = f"；原来的问题：{'；'.join(before)}" if before else ""
    log(db, "grant", g.id, actor, "修改申请", f"字段：{names}；用途：{g.purpose}{tail}", at)


def submit(db: Session, g: DataGrant, actor: str, at: datetime) -> None:
    """材料齐全才转审批"""
    _need(g, "apply")
    miss = check(db, g)
    if miss:
        raise FlowError("；".join(miss))
    g.status = "approve"
    log(db, "grant", g.id, actor, "材料齐全，转审批", "", at)


def decide(db: Session, g: DataGrant, ok: bool, note: str, actor: str, role: str, at: datetime) -> None:
    """审批；待补材料的申请按规则补不齐（比如第三方要身份证号）管理员也可以直接驳回"""
    _need(g, "approve", *(() if ok else ("apply",)))
    if role not in rules.GRANT_APPROVER_ROLES:
        raise FlowError("数据授权只有管理员（合规负责人）能审批")
    if not ok:
        if not note.strip():
            raise FlowError("写一下驳回原因")
        g.status, g.reason, g.approver, g.closed_at = "rejected", note.strip(), actor, at
        log(db, "grant", g.id, actor, "驳回申请", note.strip(), at)
        return
    miss = check(db, g)
    if miss:
        raise FlowError("；".join(miss))
    g.valid_from = cn_date(at)
    g.valid_to = add_months(g.valid_from, months_for(g.grantee_kind)) - timedelta(days=1)
    g.status, g.approver, g.approved_at = "active", actor, at
    basis = rules.GRANT_BASIS[g.basis]
    log(
        db,
        "grant",
        g.id,
        actor,
        "审批通过，授权生效",
        f"依据：{basis}；有效期至 {g.valid_to}{'；' + note if note else ''}",
        at,
    )


def start_review(db: Session, g: DataGrant, actor: str, at: datetime, note: str = "") -> None:
    _need(g, "active")
    g.status = "review"
    log(db, "grant", g.id, actor, "发起复审", note or "使用方需说明近期用途和访问量", at)


def renew(db: Session, g: DataGrant, note: str, actor: str, role: str, at: datetime) -> None:
    """复审通过：到期前 15 天内的（到期复审）从原到期日起续一个有效期；有效期中途的复审只恢复生效"""
    _need(g, "review")
    if role not in rules.GRANT_APPROVER_ROLES:
        raise FlowError("复审续期只有管理员（合规负责人）能做")
    miss = [m for m in check(db, g) if "已经有一条授权" not in m]
    if miss:
        raise FlowError("按现在的规则这条授权不合规，不能续期：" + "；".join(miss))
    since = cn_day_start(cn_date(at) - timedelta(days=30))
    bad = [r for r in judge(db, rows_of(db, g.id, since)) if r["anomalies"]]
    if bad and not note.strip():
        raise FlowError(f"近 30 天有 {len(bad)} 次异常访问，写一下复审意见再续期")
    g.status, g.approver = "active", actor
    if cn_date(at) < g.valid_to - timedelta(days=rules.GRANT_REVIEW_DAYS):
        # 有效期中途的复审（整改后、或运营主动发起）：通过就恢复生效，不延长有效期
        log(db, "grant", g.id, actor, "复审通过，恢复生效", f"有效期仍到 {g.valid_to}{'；' + note if note else ''}", at)
        return
    g.valid_to = add_months(max(g.valid_to, cn_date(at)), months_for(g.grantee_kind))
    log(db, "grant", g.id, actor, "复审通过，续期", f"有效期至 {g.valid_to}{'；' + note if note else ''}", at)


def pause(db: Session, g: DataGrant, reason: str, actor: str, at: datetime) -> None:
    _need(g, "active", "review")
    if not reason.strip():
        raise FlowError("写一下暂停原因")
    g.status, g.reason, g.paused_at = "paused", reason.strip(), at
    log(db, "grant", g.id, actor, "暂停授权", reason.strip(), at)


def resume(db: Session, g: DataGrant, note: str, actor: str, at: datetime) -> None:
    """整改完成转复审（复审通过才恢复生效）"""
    _need(g, "paused")
    if not note.strip():
        raise FlowError("写一下整改情况")
    g.status, g.reason = "review", ""
    log(db, "grant", g.id, actor, "整改完成，转复审", note.strip(), at)


def revoke(db: Session, g: DataGrant, reason: str, actor: str, at: datetime) -> None:
    _need(g, "active", "review", "paused")
    if not reason.strip():
        raise FlowError("写一下回收原因")
    g.status, g.reason, g.closed_at = "revoked", reason.strip(), at
    log(db, "grant", g.id, actor, "回收授权", reason.strip(), at)


def active_grant(db: Session, kind: str, gid: int, dataset: str) -> DataGrant | None:
    return db.scalar(
        select(DataGrant).where(
            DataGrant.grantee_kind == kind,
            DataGrant.grantee_id == gid,
            DataGrant.dataset == dataset,
            DataGrant.status.in_(USABLE),
        )
    )


def tick(db: Session, now: datetime) -> int:
    """到期前 15 天自动发起复审；到期（有效期最后一天过完）没续期的自动回收。按那一刻补记"""
    n = 0
    for g in db.scalars(select(DataGrant).where(DataGrant.status == "active").order_by(DataGrant.id)):
        t = cn_day_start(g.valid_to - timedelta(days=rules.GRANT_REVIEW_DAYS))
        if t <= now:
            g.status = "review"
            log(db, "grant", g.id, SYSTEM, f"到期前 {rules.GRANT_REVIEW_DAYS} 天自动发起复审", f"{g.valid_to} 到期", t)
            n += 1
    for g in db.scalars(select(DataGrant).where(DataGrant.status.in_(("review", "paused"))).order_by(DataGrant.id)):
        t = cn_day_start(g.valid_to + timedelta(days=1))
        if t <= now:
            g.status, g.reason, g.closed_at = "revoked", "到期未续期，权限已回收", t
            log(db, "grant", g.id, SYSTEM, "到期回收", f"{g.valid_to} 到期，没有复审续期", t)
            n += 1
    return n


# ---------------- 异常判定（按日志现算） ----------------


def rows_of(db: Session, grant_id: int | None, since: datetime, until: datetime | None = None) -> list[DataAccess]:
    stmt = select(DataAccess).where(DataAccess.at >= since)
    if until:
        stmt = stmt.where(DataAccess.at < until)
    if grant_id:
        stmt = stmt.where(DataAccess.grant_id == grant_id)
    return list(db.scalars(stmt.order_by(DataAccess.at, DataAccess.id)))


def anomalies_of(a: DataAccess, g: DataGrant, day_used: int) -> list[str]:
    """一条访问的异常（day_used = 当天这条之前已读的条数）"""
    if a.denied:
        return ["denied"]
    out = []
    if set(a.fields) - set(g.fields):
        out.append("scope")
    if a.action == "export":
        if not g.export:
            out.append("export")
        hour = (a.at + CN).hour
        if not rules.WORK_HOURS[0] <= hour < rules.WORK_HOURS[1] and a.count >= rules.NIGHT_EXPORT_MIN:
            out.append("night")
    if day_used + a.count > g.daily_limit:
        out.append("rate")
    return out


def judge(db: Session, rows: list[DataAccess]) -> list[dict]:
    """给一批日志判异常。超频要看当天累计：同一授权同一天按时间累加。rows 要按时间排、且含当天更早的记录才准"""
    used: dict[tuple[int, date], int] = defaultdict(int)
    out = []
    grants: dict[int, DataGrant] = {}
    for a in rows:
        g = grants.get(a.grant_id) or db.get(DataGrant, a.grant_id)
        grants[a.grant_id] = g
        key = (a.grant_id, cn_date(a.at))
        kinds = anomalies_of(a, g, used[key])
        if not a.denied:
            used[key] += a.count
        out.append({"row": a, "grant": g, "anomalies": kinds})
    return out


def access_since(db: Session, since: datetime, grant_id: int | None = None) -> list[dict]:
    """since 起的日志带异常判定（从 since 当天 0 点算起，超频累计才准）"""
    start = cn_day_start(cn_date(since))
    return [r for r in judge(db, rows_of(db, grant_id, start)) if r["row"].at >= since]


def summary(db: Session, now: datetime, days: int = 30) -> dict:
    rows = access_since(db, now - timedelta(days=days))
    gs = list(db.scalars(select(DataGrant)))
    return {
        "active": sum(g.status == "active" for g in gs),
        "todo": sum(g.status in ("approve", "review") for g in gs),
        "paused": sum(g.status == "paused" for g in gs),
        "calls": sum(r["row"].count for r in rows if not r["row"].denied),
        "abnormal": sum(bool(r["anomalies"]) for r in rows),
        "by_kind": {k: sum(k in r["anomalies"] for r in rows) for k in rules.ANOMALIES},
    }


# ---------------- 模拟：使用方每天的访问 ----------------


def _volume(db: Session, g: DataGrant, day: date, rnd: random.Random) -> tuple[int, str, list[datetime]]:
    """那一天的读取量、操作、发生时刻（按真实数据量）"""
    base = cn_day_start(day)
    rate = g.sim.get("rate", 0.3)
    work = lambda k: sorted(base + timedelta(minutes=rnd.randint(8 * 60, 21 * 60 - 1)) for _ in range(k))  # noqa: E731
    if g.grantee_kind == "agent":
        n = db.scalar(
            select(func.sum(DailyStat.conversations)).where(DailyStat.day == day, DailyStat.agent_id == g.grantee_id)
        )
        v = round((n or 0) * rate)
        return v, "api", work(min(6, v // 40 + 1)) if v else []
    if g.grantee_kind == "listing":
        n = db.scalar(
            select(func.sum(ListingDay.calls)).where(ListingDay.day == day, ListingDay.listing_id == g.grantee_id)
        )
        v = round((n or 0) * rate)
        return v, "api", work(min(6, v // 40 + 1)) if v else []
    if g.grantee_kind == "provider":
        n = db.scalar(
            select(func.count(ServiceOrder.id)).where(
                ServiceOrder.provider_id == g.grantee_id,
                ServiceOrder.created_at >= base,
                ServiceOrder.created_at < base + timedelta(days=1),
            )
        )
        return n or 0, "query", work(n or 0)
    if g.grantee_kind == "product":
        from .dataprod import base_count  # 数据产品每晚按基础表算一遍

        d = db.get(DataProduct, g.grantee_id)
        if not d or d.status not in ("desens", "listed"):
            return 0, "batch", []
        return base_count(db, d.base, base), "batch", [base + timedelta(hours=2, minutes=rnd.randint(0, 40))]
    mean = g.sim.get("daily", 10)
    v = max(0, round(rnd.gauss(mean, mean * 0.3)))
    return v, "query" if g.grantee_kind == "staff" else "api", work(min(4, v // 10 + 1)) if v else []


def simulate_day(db: Session, day: date) -> None:
    """一天里各使用方的访问；严重异常当场暂停授权，之后的访问被拦截"""
    day_start = cn_day_start(day)
    for g in db.scalars(select(DataGrant).where(DataGrant.created_at < day_start).order_by(DataGrant.id)):
        rnd = random.Random(f"access-{g.no}-{day}")
        usable = g.status in USABLE
        if not usable:
            recently = g.status == "paused" or (
                g.status == "revoked" and g.closed_at and g.closed_at > day_start - timedelta(days=7)
            )
            if recently and g.approved_at and g.grantee_kind != "product" and rnd.random() < g.sim.get("retry", 0.4):
                t = day_start + timedelta(minutes=rnd.randint(8 * 60, 21 * 60))
                db.add(DataAccess(grant_id=g.id, at=t, action="api", count=1, fields=g.fields, denied=True))
            continue
        if not g.approved_at or g.approved_at >= day_start + timedelta(days=1):
            continue  # 还没批下来
        on = lambda k, g=g, rnd=rnd: rnd.random() < g.sim.get(k, 0) or day.isoformat() in g.sim.get(f"{k}_on", [])  # noqa: E731
        vol, action, times = _volume(db, g, day, rnd)
        if on("burst"):
            vol = max(vol, g.daily_limit) + rnd.randint(g.daily_limit // 2 + 1, g.daily_limit + 2)
            times = times or [day_start + timedelta(hours=14, minutes=rnd.randint(0, 59))]
        rows = []
        if vol and times:
            per, rest = divmod(vol, len(times))
            for i, t in enumerate(times):
                c = per + (1 if i < rest else 0)
                if c:
                    rows.append([t, action, c, list(g.fields)])
        if rows and on("scope"):
            extra = [f for f in rules.DATASETS[g.dataset]["fields"] if f not in g.fields]
            if extra:
                rows[rnd.randrange(len(rows))][3] = list(g.fields) + [rnd.choice(extra)]
        if on("night"):
            t = day_start + timedelta(hours=rnd.choice([0, 1, 2, 3, 23]), minutes=rnd.randint(0, 59))
            rows.append([t, "export", rnd.randint(300, 3200), list(g.fields)])
        rows = sorted((r for r in rows if r[0] >= g.approved_at), key=lambda r: r[0])
        used = 0
        for t, act, c, fields in rows:
            a = DataAccess(grant_id=g.id, at=t, action=act, count=c, fields=fields, denied=g.status not in USABLE)
            db.add(a)
            kinds = anomalies_of(a, g, used)
            if not a.denied:
                used += c
            severe = [k for k in kinds if k in rules.ANOMALY_PAUSE]
            if severe and g.status in USABLE:
                what = "、".join(rules.ANOMALIES[k] for k in severe)
                g.status, g.paused_at = "paused", t
                g.reason = f"{(t + CN):%m-%d %H:%M} {rules.LOG_ACTIONS[act]} {c:,} 条：{what}"
                log(db, "grant", g.id, SYSTEM, "发现异常访问，自动暂停授权", g.reason, t)
    db.flush()


def sim_tick(db: Session, now: datetime) -> int:
    """访问日志补模拟到昨天：每天先处理到期回收，再生成当天的访问"""
    yesterday = cn_date(now) - timedelta(days=1)
    cur = get_setting(db, SIM_KEY)
    n = 0
    if cur:
        day = date.fromisoformat(cur) + timedelta(days=1)
        while day <= yesterday:
            tick(db, cn_day_start(day))
            simulate_day(db, day)
            day += timedelta(days=1)
            n += 1
    if cur != yesterday.isoformat():
        set_setting(db, SIM_KEY, yesterday.isoformat())
    return n


def start_sim(db: Session, day: date) -> None:
    set_setting(db, SIM_KEY, day.isoformat())
