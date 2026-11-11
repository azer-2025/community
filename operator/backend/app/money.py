"""分润与结算：按已完成订单算分润单，对方确认后生成应付结算单，三方对账、审批、收付款、开票。

规则口径在 rules.py；流转不合规抛 FlowError（接口转 400）。
"""

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import compute, dataprod, device, eco, growth, qualify, rules
from .fulfil import FlowError, current_period, log, period_range
from .models import (
    Community,
    Complaint,
    Developer,
    OrderSplit,
    ProfitBill,
    ProfitLine,
    Provider,
    ServiceOrder,
    Settlement,
    SlaResult,
)


def _bill_no(db: Session, period: str) -> str:
    n = db.scalar(select(func.count(ProfitBill.id)).where(ProfitBill.period == period)) or 0
    return f"FR-{period.replace('-', '')}-{n + 1:03d}"


def _settle_no(db: Session, period: str) -> str:
    n = db.scalar(select(func.count(Settlement.id)).where(Settlement.period == period)) or 0
    return f"JS-{period.replace('-', '')}-{n + 1:03d}"


def _closed_orders(db: Session, period: str, **where) -> list[ServiceOrder]:
    start, end = period_range(period)
    stmt = select(ServiceOrder).where(
        ServiceOrder.status == "closed", ServiceOrder.closed_at >= start, ServiceOrder.closed_at < end
    )
    for k, v in where.items():
        stmt = stmt.where(getattr(ServiceOrder, k) == v)
    return list(db.scalars(stmt))


def _fees(db: Session, period: str, **where) -> list[OrderSplit]:
    """居民端接单后取消扣下的误工费（分润记录里的 cancel_fee，D-216）：服务商、物业按同样的比例分"""
    stmt = select(OrderSplit).where(OrderSplit.kind == "cancel_fee", OrderSplit.period == period)
    for k, v in where.items():
        stmt = stmt.where(getattr(OrderSplit, k) == v)
    return list(db.scalars(stmt))


def _release(db: Session, bill: ProfitBill) -> None:
    """重算前先把这张单占用的扣罚、赔付放回去，重算时再按最新结果扣。"""
    for r in db.scalars(select(SlaResult).where(SlaResult.bill_id == bill.id)):
        r.bill_id = None
    for c in db.scalars(select(Complaint).where(Complaint.bill_id == bill.id)):
        c.bill_id = None
    bill.lines.clear()
    db.flush()


def _fill_provider(db: Session, bill: ProfitBill, p: Provider, period: str) -> None:
    orders = _closed_orders(db, period, provider_id=p.id)
    gross = round(sum(o.amount for o in orders), 2)
    rate = qualify.rate_for(p, period)
    bill.orders, bill.gross, bill.rate = len(orders), gross, rate
    bill.rule = f"{p.category} · 服务商得 {rate * 100:g}%（{period} 生效的签约比例）"
    bill.lines.append(
        ProfitLine(kind="share", amount=round(gross * rate, 2), note=f"{len(orders)} 单完成订单流水 ¥{gross:g}")
    )
    fees = _fees(db, period, provider_id=p.id)
    if fees:
        amount = round(sum(f.provider_amount for f in fees), 2)
        bill.lines.append(ProfitLine(kind="cancel_fee", amount=amount, note=f"{len(fees)} 单接单后取消的误工费"))
    # 已确认、还没扣过的 SLA 扣罚（本期及以前）
    for r in db.scalars(
        select(SlaResult).where(
            SlaResult.provider_id == p.id,
            SlaResult.status == "confirmed",
            SlaResult.bill_id.is_(None),
            SlaResult.penalty > 0,
            SlaResult.period <= period,
        )
    ):
        r.bill_id = bill.id
        bill.lines.append(ProfitLine(kind="sla", amount=-r.penalty, ref=f"SLA {r.period}", note=f"{r.grade} 级扣罚"))
    # 已判服务商责任、还没扣过的赔付（判责时间在本期结束前）
    _, end = period_range(period)
    for c in db.scalars(
        select(Complaint).where(
            Complaint.provider_id == p.id,
            Complaint.liability == "provider",
            Complaint.compensation > 0,
            Complaint.bill_id.is_(None),
            Complaint.judged_at < end,
        )
    ):
        c.bill_id = bill.id
        bill.lines.append(
            ProfitLine(kind="compensation", amount=-c.compensation, ref=f"投诉 #{c.id}", note=c.order.service)
        )


def _fill_property(db: Session, bill: ProfitBill, c: Community, period: str) -> None:
    orders = _closed_orders(db, period, community_id=c.id)
    gross = round(sum(o.amount for o in orders), 2)
    bill.orders, bill.gross, bill.rate = len(orders), gross, rules.PROPERTY_RATE
    bill.rule = f"小区内服务流水 · 物业得 {rules.PROPERTY_RATE * 100:g}%"
    bill.lines.append(
        ProfitLine(
            kind="share",
            amount=round(gross * rules.PROPERTY_RATE, 2),
            note=f"{c.name} {len(orders)} 单流水 ¥{gross:g}",
        )
    )
    fees = _fees(db, period, community_id=c.id)
    if fees:
        amount = round(sum(f.property_amount for f in fees), 2)
        bill.lines.append(ProfitLine(kind="cancel_fee", amount=amount, note=f"{len(fees)} 单接单后取消的误工费"))
    _agent_lines(db, bill, c, period)
    _channel_lines(db, bill, ("property", bill.party), period)
    for amount, ref, note in dataprod.property_lines(db, c.id, period):  # 数据产品订阅收入的物业分成
        bill.lines.append(ProfitLine(kind="data", amount=amount, ref=ref, note=note))


def _channel_lines(db: Session, bill: ProfitBill, payee: tuple[str, str], period: str) -> None:
    """推广渠道的两份收入：拉新奖励（有效拉新且 30 天内首单，每人 ¥8），智能体收入里渠道那份（按带来的有效居民占比分）"""
    got = growth.rewards(db, period).get(payee, [])
    if got:
        codes = "、".join(sorted({r.channel.code for r in got}))
        bill.lines.append(
            ProfitLine(
                kind="reward",
                amount=len(got) * rules.CHANNEL_REWARD,
                ref=codes[:40],
                note=f"{len(got)} 位新居民首单 × ¥{rules.CHANNEL_REWARD}（7 天内实名、30 天内首单）",
            )
        )
    for x, c, amount, note in _agent_channel(db, period).get(payee, []):
        bill.lines.append(ProfitLine(kind="agent_chan", amount=amount, ref=x.no, note=f"{c.name} · {note}"))


def _agent_channel(db: Session, period: str) -> dict[tuple[str, str], list]:
    """各小区付费智能体收入 × 规则里的渠道比例，按小区有效居民的来源渠道占比分给各收款方（自然注册、平台自有渠道那份归平台）"""
    out: dict[tuple[str, str], list] = {}
    for c in db.scalars(select(Community).order_by(Community.id)):
        by, total = growth.channel_residents(db, c.id)
        if not total or not by:
            continue
        for x, rev in eco.community_revenue(db, c.id, period):
            cls = eco.revenue_class(x)
            r = eco.rule_for(db, cls, period) if cls else None
            if not r or not r.channel:
                continue
            pool = rev * r.channel / 100
            for payee, n in by.items():
                amount = round(pool * n / total, 2)
                if amount:
                    note = f"{x.name} 收入 ¥{rev:g} × 渠道 {r.channel}% × 带来的居民 {n}/{total}"
                    out.setdefault(payee, []).append((x, c, amount, note))
    return out


def _fill_channel(db: Session, bill: ProfitBill, period: str) -> None:
    """网格站、合作服务商这些推广渠道（物业的进物业分润单）"""
    keys = {k for k in growth.rewards(db, period) if k[1] == bill.party and k[0] != "property"}
    keys |= {k for k in _agent_channel(db, period) if k[1] == bill.party and k[0] != "property"}
    for k in sorted(keys):
        _channel_lines(db, bill, k, period)
    bill.orders = sum(1 for ln in bill.lines if ln.kind == "reward")
    bill.gross = round(sum(ln.amount for ln in bill.lines), 2)
    bill.rate = 1
    bill.rule = f"拉新首单每人 ¥{rules.CHANNEL_REWARD} + 智能体收入渠道分成"


def _agent_lines(db: Session, bill: ProfitBill, c: Community, period: str) -> None:
    """小区里第三方付费智能体的收入，物业按当期分成规则分一份"""
    for x, rev in eco.community_revenue(db, c.id, period):
        cls = eco.revenue_class(x)
        r = eco.rule_for(db, cls, period) if cls else None
        if not r or not r.property:
            continue
        bill.lines.append(
            ProfitLine(
                kind="agent",
                amount=round(rev * r.property / 100, 2),
                ref=x.no,
                note=f"{x.name} 本小区收入 ¥{rev:g} × {r.property}%（{rules.REVENUE_CLASSES[cls]} v{r.version}）",
            )
        )


def _fill_developer(db: Session, bill: ProfitBill, d: Developer, period: str) -> None:
    """开发者：付费智能体当月收入 × 当期分成规则的开发者比例；阶梯按这类收入当月合计算"""
    rev = eco.dev_revenue(db, d.id, period)
    by_cls: dict[str, float] = {}
    for e in rev.values():
        cls = eco.revenue_class(e["listing"])
        by_cls[cls] = by_cls.get(cls, 0) + e["total"]
    gross = 0.0
    used = []
    for e in rev.values():
        x = e["listing"]
        cls = eco.revenue_class(x)
        r = eco.rule_for(db, cls, period)
        if not r:
            continue
        part = eco.split(r, e["total"], by_cls[cls])
        gross += e["total"]
        used.append(f"{rules.REVENUE_CLASSES[cls]} v{r.version} 开发者 {r.dev}%")
        tier = r.tier_plus and by_cls[cls] > r.tier_over
        bill.lines.append(
            ProfitLine(
                kind="share",
                amount=part["dev"],
                ref=x.no,
                note=f"{x.name} {e['paid']} 笔收入 ¥{e['total']:g} × {r.dev}%"
                + (f"，含阶梯加成（当月超 ¥{r.tier_over:g}）" if tier else ""),
            )
        )
    bill.orders = sum(e["paid"] for e in rev.values())
    bill.gross = round(gross, 2)
    bill.rate = round(sum(ln.amount for ln in bill.lines) / gross, 4) if gross else 0
    bill.rule = "；".join(dict.fromkeys(used)) or "当月没有付费收入"


# 资产方分润的收入来源：每个来源一个函数 (db, 资产方代号, 账期) -> [(收入基数, 分润行)]，各出各的行
# （行按投放项目分，ref = 项目编号，资产方对接页按它汇总到项目）。要加一类来源，写一个同样签名的函数加进来；
# 按 SN 给收入的来源直接用 device.income_lines 归到项目、乘协议比例。


def _rental_lines(db: Session, owner: str, period: str) -> list[tuple[float, ProfitLine]]:
    """边缘盒子闲时出租：这期验收通过的出租单收入（按设备 SN）× 投放协议的资产方比例"""
    income = compute.rental_income_by_device(db, period)
    return device.income_lines(db, owner, period, income, "edge_rent", "边缘盒子闲时出租")


ASSET_SOURCES = [device.fee_lines, _rental_lines]


def _fill_asset(db: Session, bill: ProfitBill, owner: str, period: str) -> None:
    """资产方：按各收入来源分行算，合计就是这期应分"""
    gross = 0.0
    for source in ASSET_SOURCES:
        for base, line in source(db, owner, period):
            gross += base
            bill.lines.append(line)
    bill.orders = len(bill.lines)
    bill.gross = round(gross, 2)
    bill.rate = round(sum(ln.amount for ln in bill.lines) / gross, 4) if gross else 0
    kinds = "、".join(dict.fromkeys(rules.LINE_KINDS.get(ln.kind, ln.kind) for ln in bill.lines))
    bill.rule = f"按投放协议比例分成：{kinds or '当月没有收入'}（设备服务费按{rules.ASSET_FEE_BASIS}计）"


def _total(bill: ProfitBill) -> None:
    bill.amount = round(sum(line.amount for line in bill.lines), 2)


def generate_bills(db: Session, period: str, actor: str, at: datetime, kinds: tuple[str, ...] = ()) -> dict:
    """生成 / 重算某月分润单。账期没结束不能算；已发给对方确认的单子锁定，不再改，
    之后才确认的扣罚、赔付会进下一期。kinds 只算这几类（空 = 全部）。"""
    if period >= current_period(at):
        raise FlowError(f"{period} 还没结束，下个月 1 日后才能算分润")
    made = redone = locked = 0

    def upsert(kind: str, party: str, fill, **ids) -> None:
        nonlocal made, redone, locked
        if kinds and kind not in kinds:
            return
        bill = db.scalar(
            select(ProfitBill).where(ProfitBill.period == period, ProfitBill.kind == kind, ProfitBill.party == party)
        )
        if bill and bill.status not in ("calc", "dispute"):
            locked += 1
            return
        new = bill is None
        if bill:
            _release(db, bill)
            redone += 1
        else:
            bill = ProfitBill(no=_bill_no(db, period), period=period, kind=kind, party=party, **ids)
            db.add(bill)
            db.flush()
            made += 1
        fill(bill)
        _total(bill)
        bill.computed_at = at
        if not bill.lines or not any(ln.amount for ln in bill.lines):
            bill.lines.clear()
            db.flush()
            db.delete(bill)  # 当月没有流水也没有扣罚，不出单
            if new:
                made -= 1
            else:
                redone -= 1
            return
        log(db, "bill", bill.id, actor, "系统按规则计算", f"{bill.rule}；应分 ¥{bill.amount:g}", at)

    for p in db.scalars(select(Provider).order_by(Provider.id)):
        if qualify.rate_for(p, period) is None:
            continue  # 这个账期还没签约的（入驻中）没有分润
        upsert("provider", p.name, lambda b, p=p: _fill_provider(db, b, p, period), provider_id=p.id)
    for c in db.scalars(select(Community).order_by(Community.id)):
        upsert("property", f"{c.name}物业", lambda b, c=c: _fill_property(db, b, c, period), community_id=c.id)
    for d in db.scalars(select(Developer).where(Developer.stage == "ready").order_by(Developer.id)):
        upsert("developer", d.name, lambda b, d=d: _fill_developer(db, b, d, period), developer_id=d.id)
    payees = {k for k in growth.rewards(db, period) if k[0] != "property"}
    payees |= {k for k in _agent_channel(db, period) if k[0] != "property"}
    for party in sorted({p for _, p in payees}):
        upsert("channel", party, lambda b: _fill_channel(db, b, period))
    for code, o in rules.ASSET_OWNERS.items():
        upsert("asset", o["name"], lambda b, code=code: _fill_asset(db, b, code, period))
    return {"made": made, "redone": redone, "locked": locked}


def _need(obj, names: dict, *status: str) -> None:
    if obj.status not in status:
        allowed = "、".join(names[s] for s in status)
        raise FlowError(f"现在是「{names[obj.status]}」，只有「{allowed}」才能这样操作")


def send_bill(db: Session, b: ProfitBill, actor: str, at: datetime) -> None:
    _need(b, rules.BILL_STATUS, "calc")
    if b.amount <= 0:
        raise FlowError("应分金额不大于 0（扣罚超过分成），先核实再发")
    if b.kind == "developer" and b.developer_id and db.get(Developer, b.developer_id).frozen:
        raise FlowError("开发者账号已冻结，分润暂停发出，解冻后再发")
    if b.kind == "asset":
        gap = device.api_gap(db, device.owner_of(b.party), b.period)
        if gap:
            names = "、".join(f"{p.no} {p.name}" for p in gap)
            raise FlowError(f"{names} 接口推送中断，缺的数据还没补推，对不了账；资产方补推后再发")
    b.status = "confirm"
    b.dispute = ""
    log(db, "bill", b.id, actor, "发给对方确认", "已推送到合作方门户", at)


def partner_confirm(db: Session, b: ProfitBill, at: datetime) -> Settlement:
    """对方确认无误 → 生成应付结算单，金额以确认时为准。"""
    _need(b, rules.BILL_STATUS, "confirm")
    b.status = "settling"
    s = Settlement(
        no=_settle_no(db, b.period),
        period=b.period,
        direction="out",
        party=b.party,
        source=f"分润单 {b.no}",
        bill_id=b.id,
        system_amount=b.amount,
        party_amount=b.amount,
        created_at=at,
    )
    db.add(s)
    db.flush()
    log(db, "bill", b.id, f"{b.party}（模拟）", "对方确认无误", f"已生成结算单 {s.no}", at)
    log(db, "settle", s.id, "系统", "生成结算单", f"来自分润单 {b.no}，对方已确认 ¥{b.amount:g}", at)
    return s


def partner_dispute(db: Session, b: ProfitBill, reason: str, at: datetime) -> None:
    _need(b, rules.BILL_STATUS, "confirm")
    if not reason.strip():
        raise FlowError("异议要写原因")
    b.status = "dispute"
    b.dispute = reason
    log(db, "bill", b.id, f"{b.party}（模拟）", "对方提出异议", reason, at)


def recalc_bill(db: Session, b: ProfitBill, note: str, actor: str, at: datetime) -> None:
    """处理异议：核实后按最新数据重算这一张，回到待发起确认。"""
    _need(b, rules.BILL_STATUS, "dispute", "calc")
    if b.source != "orders":
        raise FlowError("导入的分润单不能在这里重算，要回来源模块核对")
    if b.status == "dispute" and not note.strip():
        raise FlowError("写一下核实结果")
    before = b.amount
    _release(db, b)
    if b.kind == "provider":
        _fill_provider(db, b, db.get(Provider, b.provider_id), b.period)
    elif b.kind == "developer":
        _fill_developer(db, b, db.get(Developer, b.developer_id), b.period)
    elif b.kind == "channel":
        _fill_channel(db, b, b.period)
    elif b.kind == "asset":
        _fill_asset(db, b, device.owner_of(b.party), b.period)
    else:
        _fill_property(db, b, db.get(Community, b.community_id), b.period)
    _total(b)
    b.status = "calc"
    b.computed_at = at
    log(db, "bill", b.id, actor, "核实并重算", f"{note}；¥{before:g} → ¥{b.amount:g}".lstrip("；"), at)


# ---------------- 结算单 ----------------


def amounts_match(s: Settlement) -> bool:
    known = [a for a in (s.system_amount, s.party_amount, s.channel_amount) if a is not None]
    return all(abs(a - s.system_amount) < 0.005 for a in known)


def start_recon(db: Session, s: Settlement, actor: str, at: datetime) -> None:
    _need(s, rules.SETTLE_STATUS, "draft")
    s.status = "recon"
    log(db, "settle", s.id, actor, "开始对账", "拉取平台账、对方确认金额、支付渠道流水", at)


def reconcile(db: Session, s: Settlement, actor: str, at: datetime) -> bool:
    """三方比对：一致进审批，不一致进差异处理。"""
    _need(s, rules.SETTLE_STATUS, "recon")
    if s.direction == "in" and s.channel_amount is None:
        raise FlowError("还没拿到支付渠道到账流水，不能对账")
    if amounts_match(s):
        s.status = "approve"
        log(db, "settle", s.id, actor, "三方金额一致", f"¥{s.system_amount:g}，提交审批", at)
        return True
    s.status = "diff"
    log(db, "settle", s.id, actor, "三方金额对不上", s.diff_note or "需要核实", at)
    return False


BASIS = {"system": "平台账", "party": "对方确认", "channel": "支付渠道"}


def resolve_diff(db: Session, s: Settlement, basis: str, note: str, actor: str, at: datetime) -> None:
    """处理差异：选以哪一方为准，三方拉平；平台账变了的，回写到对应分润单（加一行对账调整）。"""
    _need(s, rules.SETTLE_STATUS, "diff")
    if basis not in BASIS:
        raise FlowError("选以哪一方为准")
    value = {"system": s.system_amount, "party": s.party_amount, "channel": s.channel_amount}[basis]
    if value is None:
        raise FlowError("选的这一方没有金额")
    if not note.strip():
        raise FlowError("写清楚以哪方为准、为什么")
    delta = round(value - s.system_amount, 2)
    s.system_amount = value
    if s.party_amount is not None:
        s.party_amount = value
    if s.channel_amount is not None:
        s.channel_amount = value
    if delta and s.bill:
        s.bill.lines.append(ProfitLine(kind="adjust", amount=delta, ref=s.no, note=note[:200]))
        _total(s.bill)
        log(db, "bill", s.bill.id, actor, "对账调整", f"{'+' if delta > 0 else ''}{delta:g}：{note}", at)
    s.status = "approve"
    s.diff_note = note
    log(db, "settle", s.id, actor, "差异已处理", f"以{BASIS[basis]}为准：{note}", at)


def approve(db: Session, s: Settlement, ok: bool, note: str, actor: str, role: str, at: datetime) -> None:
    _need(s, rules.SETTLE_STATUS, "approve")
    if role not in rules.APPROVER_ROLES:
        raise FlowError("结算审批要财务负责人（管理员）来做")
    if not amounts_match(s):
        raise FlowError("三方金额不一致，不能审批")
    if ok:
        s.status = "pay"
        log(db, "settle", s.id, actor, "审批通过", note, at)
    else:
        if not note.strip():
            raise FlowError("退回要写原因")
        s.status = "recon"
        log(db, "settle", s.id, actor, "审批退回，重新对账", note, at)


def pay(db: Session, s: Settlement, amount: float, ref: str, actor: str, at: datetime) -> None:
    """应付：按审批金额付款，记银行回单；应收：确认到账。金额必须和审批一致。付完回写分润单「已到账」。"""
    _need(s, rules.SETTLE_STATUS, "pay")
    if abs(amount - s.system_amount) >= 0.005:
        raise FlowError(f"金额要和审批的 ¥{s.system_amount:g} 一致，不一致要退回重新对账")
    if not ref.strip():
        raise FlowError("填银行回单号 / 支付流水号")
    s.channel_amount = amount
    s.pay_ref = ref
    s.status = "invoice"
    log(db, "settle", s.id, actor, "已付款" if s.direction == "out" else "确认到账", f"¥{amount:g}，回单 {ref}", at)
    if s.bill:
        s.bill.status = "paid"
        log(db, "bill", s.bill.id, "系统", "已打款到对方账户", f"结算单 {s.no}，回单 {ref}", at)


def invoice(db: Session, s: Settlement, no: str, actor: str, at: datetime) -> None:
    _need(s, rules.SETTLE_STATUS, "invoice")
    if not no.strip():
        raise FlowError("填发票号")
    s.invoice_no = no
    s.status = "done"
    log(db, "settle", s.id, actor, "开票归档" if s.direction == "in" else "收到发票，归档", f"发票号 {no}", at)


def customer_confirm(db: Session, s: Settlement, amount: float, at: datetime) -> None:
    """（模拟客户）应收账单：客户在门户确认金额"""
    if s.direction != "in" or s.status not in ("draft", "recon") or s.party_amount is not None:
        raise FlowError("只有还没确认的应收单能模拟客户确认")
    s.party_amount = amount
    log(db, "settle", s.id, f"{s.party}（模拟）", "客户确认账单", f"¥{amount:g}", at)


def channel_arrive(db: Session, s: Settlement, amount: float, at: datetime) -> None:
    """（模拟支付渠道）应收账单：客户付款，渠道到账流水"""
    if s.direction != "in" or s.status not in ("draft", "recon") or s.channel_amount is not None:
        raise FlowError("只有还没到账的应收单能模拟到账")
    s.channel_amount = amount
    log(db, "settle", s.id, "支付渠道（模拟）", "到账", f"¥{amount:g}，对公转账", at)
