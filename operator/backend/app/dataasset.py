"""数据资产入表（财政部《企业数据资源相关会计处理暂行规定》）：资源盘点 → 确权 → 合规评估 → 成本计量 → 入表 → 后续计量。

- 规模按平台真实记录数算（服务工单、对话轮数、知识库、评价、居民档案、评测题）；外部数据用登记的规模。
- 成本按实际归集，不按评估价：存储按数据库与对象存储月费 × 占用比例 × 持有月数；算力按清洗 + 向量化的 Token × 模型成本价；
  标注按抽检复核、评测复核、投诉判责的真实件数 × 单价；人工按工时单、外购按发票手工归集。口径在 rules.py。
- 确权：只代管、没有持有权 / 使用权的不能入表；合规评估要写意见，对外出售的要挂一个已过合规审查的数据产品。
- 入表：自用记无形资产、对外出售记存货；入账金额 = 入表那一刻归集的成本合计（冻结）。
- 后续计量由 tick 每月底自动做：无形资产 5 年直线摊销（入表当月开始）；存货随挂钩数据产品的订阅出账结转成本
  （每个订阅月结转 1/36），产品下架的剩余账面全额计提减值。
"""

from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import rules
from .fulfil import FlowError, current_period, log, period_range
from .models import (
    Complaint,
    Conversation,
    DailyStat,
    DataAsset,
    DataAssetMove,
    DataBill,
    DataProduct,
    DataSub,
    EvalRun,
    KbDoc,
    QaSample,
    Resident,
    Revisit,
    ServiceOrder,
    Survey,
    Ticket,
)
from .timeutil import CN, cn_date

SYSTEM = "系统"


def _no(db: Session) -> str:
    n = db.scalar(select(func.count(DataAsset.id))) or 0
    return f"DA-{n + 1:03d}"


def _need(a: DataAsset, *status: str) -> None:
    if a.status not in status:
        raise FlowError(f"这项数据资源现在是「{rules.DA_STATUS[a.status]}」，不能这样操作")


# ---------------- 规模 ----------------


def volume(db: Session, base: str, at: datetime, ext: int = 0) -> tuple[int, date | None]:
    """到 at 为止的记录数、最早一条的日期（北京时间）"""
    if base == "orders":
        n = (db.scalar(select(func.count(ServiceOrder.id)).where(ServiceOrder.created_at <= at)) or 0) + (
            db.scalar(select(func.count(Ticket.id)).where(Ticket.created_at <= at)) or 0
        )
        first = db.scalar(select(func.min(ServiceOrder.created_at)))
        return n, cn_date(first) if first else None
    if base == "conversations":
        n = db.scalar(select(func.sum(DailyStat.turns)).where(DailyStat.day <= cn_date(at))) or 0
        return n, db.scalar(select(func.min(DailyStat.day)))
    if base == "kb":
        n = (db.scalar(select(func.count(KbDoc.id))) or 0) + (db.scalar(select(func.count(QaSample.id))) or 0)
        first = db.scalar(select(func.min(KbDoc.updated_at)))
        return n, cn_date(first) if first else None
    if base == "surveys":
        n = (db.scalar(select(func.count(Survey.id)).where(Survey.answered_at <= at)) or 0) + (
            db.scalar(select(func.count(Revisit.id)).where(Revisit.created_at <= at)) or 0
        )
        first = db.scalar(select(func.min(Survey.answered_at)))
        return n, cn_date(first) if first else None
    if base == "residents":
        n = db.scalar(select(func.count(Resident.id)).where(Resident.registered_at <= at)) or 0
        first = db.scalar(select(func.min(Resident.registered_at)))
        return n, cn_date(first) if first else None
    if base == "evals":
        runs = list(db.scalars(select(EvalRun).where(EvalRun.created_at <= at)))
        first = min((r.created_at for r in runs), default=None)
        return sum(len(r.items) for r in runs), cn_date(first) if first else None
    return ext, None


def _bytes(db: Session, a: DataAsset, at: datetime) -> float:
    n, _ = volume(db, a.base, at, a.ext_volume)
    return n * rules.DA_BYTES[a.base]


def _platform_bytes(db: Session, at: datetime) -> float:
    """平台全部数据的占用：各类真实数据 + 登记过的外部数据"""
    total = sum(volume(db, b, at)[0] * rules.DA_BYTES[b] for b in rules.DA_BASES if b != "external")
    ext = db.scalars(select(DataAsset.ext_volume).where(DataAsset.base == "external"))
    return total + sum(ext) * rules.DA_BYTES["external"]


# ---------------- 成本归集 ----------------


def _labels(db: Session, base: str, at: datetime) -> tuple[int, int, str]:
    """标注件数、单价、说明"""
    if base == "conversations":
        n = db.scalar(select(func.count(Conversation.id)).where(Conversation.reviewed_at <= at)) or 0
        return n, rules.DA_LABEL_PRICE["review"], "抽检复核"
    if base == "evals":
        n = sum(
            sum(1 for it in r.items if it.get("by"))
            for r in db.scalars(select(EvalRun).where(EvalRun.created_at <= at))
        )
        return n, rules.DA_LABEL_PRICE["eval"], "评测题人工复核"
    if base == "orders":
        n = db.scalar(select(func.count(Complaint.id)).where(Complaint.judged_at <= at)) or 0
        return n, rules.DA_LABEL_PRICE["judge"], "投诉判责"
    return 0, 0, ""


def cost_lines(db: Session, a: DataAsset, at: datetime) -> list[dict]:
    """到 at 为止能归集到这项数据的成本"""
    out = []
    n, first = volume(db, a.base, at, a.ext_volume)
    start = first or cn_date(a.created_at)
    months = max(1.0, ((cn_date(at) - start).days + 1) / 30)
    total = _platform_bytes(db, at)
    share = _bytes(db, a, at) / total if total else 0
    out.append(
        {
            "kind": "storage",
            "amount": round(rules.DA_STORAGE_MONTHLY * months * share, 2),
            "note": f"存储月费 ¥{rules.DA_STORAGE_MONTHLY} × {months:.1f} 个月 × 占用 {share * 100:.1f}%",
        }
    )
    chars = n * rules.DA_BYTES[a.base] / 3
    tokens = chars * rules.TOKEN_PER_CHAR
    clean, embed = (rules.MODELS[rules.DA_PROCESS_MODEL[k]] for k in ("clean", "embed"))
    per = clean["in_cost"] + clean["out_cost"] * 0.3 + embed["in_cost"]
    out.append(
        {
            "kind": "compute",
            "amount": round(tokens / 1e6 * per, 2),
            "note": f"{n:,} 条 ≈ {tokens / 1e4:,.0f} 万 token，清洗（{clean['name']}）+ 向量化（{embed['name']}）各一遍",
        }
    )
    k, price, what = _labels(db, a.base, at)
    if k:
        out.append({"kind": "label", "amount": round(k * price, 2), "note": f"{what} {k} 件 × ¥{price}"})
    for x in a.manual:
        if datetime.fromisoformat(x["at"]) <= at:
            out.append({"kind": x["kind"], "amount": x["amount"], "note": x["note"]})
    return out


def total(lines: list[dict]) -> float:
    return round(sum(x["amount"] for x in lines), 2)


# ---------------- 流转 ----------------


def create(
    db: Session,
    *,
    name: str,
    desc: str,
    base: str,
    ext_volume: int,
    purpose: str,
    product_id: int | None,
    actor: str,
    at: datetime,
) -> DataAsset:
    if not name.strip():
        raise FlowError("填数据资源名称")
    if base not in rules.DA_BASES:
        raise FlowError("数据来源不对")
    if purpose not in rules.DA_PURPOSES:
        raise FlowError("选持有目的")
    if base == "external" and ext_volume <= 0:
        raise FlowError("外部数据要登记规模（条数）")
    if product_id and not db.get(DataProduct, product_id):
        raise FlowError("没有这个数据产品")
    a = DataAsset(
        no=_no(db),
        name=name.strip(),
        desc=desc.strip(),
        base=base,
        ext_volume=ext_volume if base == "external" else 0,
        purpose=purpose,
        product_id=product_id,
        status="inventory",
        created_by=actor,
        created_at=at,
    )
    db.add(a)
    db.flush()
    n, _ = volume(db, base, at, a.ext_volume)
    log(db, "asset", a.id, actor, "列入数据资源目录", f"{rules.DA_BASES[base]} · {n:,} 条", at)
    return a


def submit_rights(db: Session, a: DataAsset, owner: str, note: str, actor: str, at: datetime) -> None:
    """提交确权材料：权属类型 + 依据"""
    _need(a, "inventory")
    if owner not in rules.DA_OWNERS:
        raise FlowError("选权属类型")
    if not note.strip():
        raise FlowError("写一下权属依据（协议、授权条款等）")
    a.owner, a.owner_note, a.status = owner, note.strip(), "rights"
    log(db, "asset", a.id, actor, "提交确权材料", f"{rules.DA_OWNERS[owner]}：{note.strip()}", at)


def confirm_rights(db: Session, a: DataAsset, actor: str, at: datetime) -> None:
    """权属确认：平台要有持有权、使用权或经营权；只代管的不能入表"""
    _need(a, "rights")
    if a.owner not in rules.DA_OWNER_OK:
        raise FlowError(f"不满足确权条件：{rules.DA_OWNERS[a.owner]}，平台没有持有权或使用权，不能入表")
    a.status = "compliance"
    log(db, "asset", a.id, actor, "权属确认", rules.DA_OWNERS[a.owner], at)


def back_rights(db: Session, a: DataAsset, note: str, actor: str, at: datetime) -> None:
    """确权不通过：退回盘点，补材料"""
    _need(a, "rights")
    if not note.strip():
        raise FlowError("写一下退回原因")
    a.status = "inventory"
    log(db, "asset", a.id, actor, "确权不通过，退回补材料", note.strip(), at)


def pass_compliance(db: Session, a: DataAsset, note: str, actor: str, at: datetime) -> None:
    _need(a, "compliance")
    if not note.strip():
        raise FlowError("写一下合规评估意见")
    if a.purpose == "sale":
        d = a.product
        if not d:
            raise FlowError("对外出售的数据要挂一个数据产品")
        if d.status in ("design", "compliance"):
            raise FlowError(f"挂钩的数据产品「{d.name}」还没过合规审查")
    a.status, a.compliance_note = "cost", note.strip()
    log(db, "asset", a.id, actor, "合规评估通过", note.strip(), at)


def add_cost(
    db: Session, a: DataAsset, kind: str, hours: float, amount: float, ref: str, note: str, actor: str, at: datetime
) -> None:
    """手工归集：工时单（小时 × 单价）、外购 / 采集发票（金额）"""
    _need(a, "compliance", "cost")
    if kind == "labor":
        if hours <= 0:
            raise FlowError("填工时（小时）")
        amount = round(hours * rules.DA_LABOR_RATE, 2)
        text = f"工时单 {ref or '-'}：{hours:g} 小时 × ¥{rules.DA_LABOR_RATE}{'，' + note if note else ''}"
    elif kind == "purchase":
        if amount <= 0 or not ref.strip():
            raise FlowError("填发票号和金额")
        text = f"发票 {ref}{'：' + note if note else ''}"
    else:
        raise FlowError("手工只能归集人工、外购 / 采集")
    a.manual = [*a.manual, {"kind": kind, "amount": amount, "note": text, "at": at.isoformat(), "by": actor}]
    log(db, "asset", a.id, actor, f"归集{rules.DA_COST_KINDS[kind]}成本", f"¥{amount:g}（{text}）", at)


def book_block(db: Session, a: DataAsset, at: datetime) -> list[str]:
    miss = []
    if total(cost_lines(db, a, at)) <= 0:
        miss.append("还没归集到成本")
    if not any(x["kind"] == "labor" for x in a.manual):
        miss.append("人工成本要按工时单归集（至少一张）")
    if a.purpose == "sale" and (not a.product or a.product.status != "listed"):
        miss.append("对外出售的要挂钩的数据产品已上架（能卖出去才能记存货）")
    return miss


def book(db: Session, a: DataAsset, actor: str, at: datetime) -> None:
    """入表：按此刻归集的成本入账，冻结成本构成"""
    _need(a, "cost")
    miss = book_block(db, a, at)
    if miss:
        raise FlowError("还不能入表：" + "；".join(miss))
    lines = cost_lines(db, a, at)
    a.cost_lines, a.book_amount = lines, total(lines)
    a.account, a.booked_at, a.status = rules.DA_ACCOUNTS[a.purpose], at, "booked"
    db.add(DataAssetMove(asset_id=a.id, period=current_period(at), kind="book", amount=a.book_amount, note="", at=at))
    log(db, "asset", a.id, actor, "成本归集完成，入表", f"{a.account} · 数据资源 ¥{a.book_amount:,.2f}", at)


# ---------------- 后续计量 ----------------


def moves(db: Session, a: DataAsset) -> list[DataAssetMove]:
    return list(
        db.scalars(
            select(DataAssetMove).where(DataAssetMove.asset_id == a.id).order_by(DataAssetMove.at, DataAssetMove.id)
        )
    )


def net(db: Session, a: DataAsset) -> float:
    """账面净值 = 入账金额 - 累计摊销 / 结转 / 减值"""
    if not a.booked_at:
        return 0.0
    out = sum(m.amount for m in moves(db, a) if m.kind != "book")
    return round(a.book_amount - out, 2)


def _next(period: str) -> str:
    y, m = map(int, period.split("-"))
    return f"{y + (m == 12)}-{m % 12 + 1:02d}"


def _measure(db: Session, a: DataAsset, period: str, at: datetime) -> None:
    left = net(db, a)
    if a.account == rules.DA_ACCOUNTS["self"]:
        n = sum(1 for m in moves(db, a) if m.kind == "amortize") + 1
        amt = round(min(a.book_amount / rules.DA_LIFE_MONTHS, left), 2)
        note = f"第 {n} 个月，{rules.DA_LIFE_MONTHS} 个月直线摊销"
        db.add(DataAssetMove(asset_id=a.id, period=period, kind="amortize", amount=amt, note=note, at=at))
        log(db, "asset", a.id, SYSTEM, f"{int(period[5:])} 月摊销", f"¥{amt:,.2f}，{note}", at)
        return
    d = a.product
    units = db.scalar(
        select(func.sum(DataBill.units))
        .join(DataSub, DataSub.id == DataBill.sub_id)
        .where(DataSub.product_id == a.product_id, DataBill.period == period)
    )
    units = units or 0
    amt = round(min(a.book_amount / rules.DA_SALE_UNITS * units, left), 2)
    note = f"「{d.name}」本月出账 {units:.2f} 个订阅月 × 成本 1/{rules.DA_SALE_UNITS}" if units else "本月没有订阅出账"
    db.add(DataAssetMove(asset_id=a.id, period=period, kind="carry", amount=amt, note=note, at=at))
    log(db, "asset", a.id, SYSTEM, f"{int(period[5:])} 月结转成本", f"¥{amt:,.2f}，{note}", at)
    _, end = period_range(period)
    if d.status == "off" and d.off_at and d.off_at < end and left - amt > 0:
        rest = round(left - amt, 2)
        why = f"「{d.name}」已下架，卖不出去，剩余账面全额计提减值"
        db.add(DataAssetMove(asset_id=a.id, period=period, kind="impair", amount=rest, note=why, at=at))
        log(db, "asset", a.id, SYSTEM, "期末减值测试：计提减值", f"¥{rest:,.2f}，{why}", at)


def tick(db: Session, now: datetime) -> int:
    """每月底（下月 1 日 2 点，在订阅出账之后）对已入表的做后续计量；很久没打开会逐月补"""
    n = 0
    cur = current_period(now)
    for a in db.scalars(select(DataAsset).where(DataAsset.status.in_(("booked", "later"))).order_by(DataAsset.id)):
        done = {(m.period, m.kind) for m in moves(db, a)}
        p = current_period(a.booked_at)
        kind = "amortize" if a.account == rules.DA_ACCOUNTS["self"] else "carry"
        while p < cur:
            _, end = period_range(p)
            at = end + timedelta(hours=2)
            if at > now:
                break
            if (p, kind) not in done and net(db, a) > 0:
                _measure(db, a, p, at)
                db.flush()
                if a.status == "booked":
                    a.status = "later"
                n += 1
            p = _next(p)
    return n


def stats(db: Session) -> dict:
    rows = list(db.scalars(select(DataAsset)))
    booked = [a for a in rows if a.status in ("booked", "later")]
    by = {acc: 0.0 for acc in set(rules.DA_ACCOUNTS.values())}
    for a in booked:
        by[a.account] = by.get(a.account, 0) + net(db, a)
    return {
        "total": len(rows),
        "booked": len(booked),
        "book": round(sum(a.book_amount for a in booked), 2),
        "net": {k: round(v, 2) for k, v in by.items()},
        "net_total": round(sum(by.values()), 2),
    }


def scale_text(n: int) -> str:
    return f"{n / 10000:.1f} 万" if n >= 10000 else f"{n:,}"


def months_held(a: DataAsset, now: datetime) -> int:
    t = (now + CN).date()
    b = (a.booked_at + CN).date() if a.booked_at else t
    return (t.year - b.year) * 12 + t.month - b.month
