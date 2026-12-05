"""生活助手（B，docs/life.md、docs/rules/life.md）。

- 服务商录入校验、编号、状态变更（B2-49）：居民端的服务列表、下单改由运营端提供（D-115，`routers/life.py` 转调），
  不再读这里的价目。
- 居民下单与付款（B3-40，D-230）：在运营端下一张「待付款」的单，中台建一张支付单（业务类型 life）；钱收到了
  （`@payments.on_paid("life")`）再告诉运营端，运营端才派单。
- 同步与退款（B4-33）：取消规则、应退多少由运营端算；中台按运营端给的应退金额原路退款，再回报运营端。
  居民打开订单、做操作时同步一次，定时任务 `life.sync` 每分钟把还没结束的单都同步一遍（服务商在服务商端接单、
  上门、完工，或运营端自动取消的，居民这边几十秒内能收到站内信）。
"""

from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import OPERATOR_COMMUNITY
from ..models.elders import Elder
from ..models.houses import Resident
from ..models.life import LifeOrder, LifePrice, LifeProvider
from ..models.payments import PayOrder
from ..rules.life import CODE_PREFIX, ITEMS, LISTED, NEEDS_WORKER, NOTICES, PAY_BIZ, REFUND_NOTICE, STATUS, SYNC_MINUTES
from ..timeutil import cn_today, utcnow
from . import jobs, notify, operator, payments
from .operator import OperatorClient


def next_code(db: Session) -> str:
    last = db.scalar(select(func.max(LifeProvider.code)))
    return f"{CODE_PREFIX}{(int(last[1:]) if last else 0) + 1:03d}"


def check_prices(categories: list[str], prices: list[LifePrice]) -> None:
    """价目只能录所选大类里的项目；计价方式按项目自动带出（docs/rules/life.md「服务目录」）。"""
    for p in prices:
        if p.item not in ITEMS:
            raise HTTPException(400, f"没有「{p.item}」这个服务项目")
        category, pricing = ITEMS[p.item]
        if category not in categories:
            raise HTTPException(400, f"「{p.item}」属于{category}，先勾选这个服务大类")
        p.category, p.pricing = category, pricing
        if p.tier and pricing != "按次":
            raise HTTPException(400, f"「{p.item}」是{pricing}，不用填档位")


def listing_problem(provider: LifeProvider) -> str | None:
    """改成「合作中」之前要满足的条件；满足返回 None。"""
    if not provider.prices:
        return "还没有价目，至少录一行才能上架"
    need = [c for c in NEEDS_WORKER if c in provider.categories]
    if need and not any(w.active for w in provider.workers):
        return f"做{'、'.join(need)}的要先登记至少 1 名服务人员"
    return None


def change_status(provider: LifeProvider, to: str) -> str:
    """按 docs/rules/life.md「服务商状态」改状态，返回原来的状态。"""
    before = provider.status
    if to not in STATUS[before][1]:
        raise HTTPException(400, f"服务商现在是「{before}」，不能改成「{to}」")
    if to == LISTED and (problem := listing_problem(provider)):
        raise HTTPException(400, problem)
    provider.status = to
    return before


# ---------------- 居民下单、付款、同步、退款（D-230） ----------------


def _mask(phone: str) -> str:
    return f"{phone[:3]}****{phone[-4:]}" if len(phone) >= 7 else ""


def resident_info(db: Session, me: Resident) -> dict:
    """带给运营端的居民身份（D-212）：居民编号、称呼、打码的手机号、房屋；登记了老人档案的带出生年份（银发关怀看年龄）。
    完整手机号不出中台。"""
    elder = db.scalar(select(Elder).where(Elder.resident_id == me.id))
    return {
        "community": OPERATOR_COMMUNITY,
        "resident_id": me.id,
        "resident": me.name,
        "phone": _mask(me.phone),
        "address": me.house.label,
        "birth_year": cn_today().year - elder.age if elder else None,
    }


def fen(yuan: float) -> int:
    return round(yuan * 100)


def create_order(
    db: Session, op: OperatorClient, me: Resident, service: str, at: datetime
) -> tuple[LifeOrder, dict, PayOrder]:
    """运营端先下一张待付款的单（按时段约，约满了这里就 400），中台按运营端算好的实付金额建支付单。"""
    data = op.call(
        "POST",
        "/orders",
        json={**resident_info(db, me), "service": service, "appointment_at": at.isoformat(), "pay_first": True},
    )
    lo = LifeOrder(
        no=data["no"],
        resident_id=me.id,
        service=service,
        amount_fen=fen(data["pay_info"]["to_pay"]),
        status=data["status"],
    )
    db.add(lo)
    db.flush()
    pay = payments.create(
        db, biz=PAY_BIZ, biz_id=lo.id, subject=f"生活服务 · {service}", amount_fen=lo.amount_fen, resident_id=me.id
    )
    lo.pay_no = pay.no
    db.commit()
    return lo, data, pay


@payments.on_paid(PAY_BIZ)
def _paid(db: Session, pay: PayOrder) -> None:
    """钱收到了（和记账同一个事务）：告诉运营端，运营端派单。运营端连不上就整笔不记，渠道会重试回调。"""
    lo = db.get(LifeOrder, pay.biz_id)
    data = operator.get_operator().call(
        "POST",
        f"/orders/{lo.no}/paid",
        json={"resident_id": lo.resident_id, "pay_no": pay.no, "amount": pay.amount_fen / 100},
    )
    lo.status = data["status"]


def mine(db: Session, me: Resident, no: str) -> LifeOrder:
    lo = db.scalar(select(LifeOrder).where(LifeOrder.no == no, LifeOrder.resident_id == me.id))
    if not lo:
        raise HTTPException(404, "没有这个订单")
    return lo


def apply(db: Session, op: OperatorClient, lo: LifeOrder, data: dict) -> dict:
    """拿到运营端的订单后：状态变了给居民发站内信；应退的钱没退完就原路退款、回报运营端。返回给居民端的订单。"""
    resident = db.get(Resident, lo.resident_id)
    old, new = lo.status, data["status"]
    lo.status, lo.synced_at = new, utcnow()
    if new != old and new in NOTICES:
        title, body = NOTICES[new]
        text = body.format(service=lo.service, provider=data.get("provider") or "服务商", reason=data["cancel_reason"])
        notify.send(db, biz="life", title=title, body=text, link=f"/s/life/orders/{lo.no}", resident=resident)
    info = data.get("pay_info") or {}
    due = fen(info.get("refund_due", 0))
    if due > lo.refunded_fen:
        pay = payments.by_no(db, lo.pay_no)
        refund = payments.refund_to(db, pay, due, info.get("refund_note") or "生活服务取消", by="system:life")
        lo.refunded_fen = min(due, pay.refunded_fen)
        if refund is not None:
            title, body = REFUND_NOTICE
            notify.send(
                db,
                biz="life",
                title=title,
                body=body.format(service=lo.service, yuan=f"{lo.refunded_fen / 100:g}"),
                link=f"/s/life/orders/{lo.no}",
                resident=resident,
            )
    if lo.refunded_fen > fen(info.get("refunded", 0)):
        data = op.call(
            "POST", f"/orders/{lo.no}/refunded", json={"resident_id": lo.resident_id, "amount": lo.refunded_fen / 100}
        )
    lo.done = new == "closed" or (new == "cancelled" and lo.refunded_fen >= due)
    db.commit()
    return out(db, lo, data)


def out(db: Session, lo: LifeOrder, data: dict) -> dict:
    """运营端的订单 + 中台这边的付款：支付单号、付好没有、退了多少（居民端照这个显示「去付款」「已退款」）"""
    pay = payments.by_no(db, lo.pay_no) if lo.pay_no else None
    return {
        **data,
        "payment": (
            {
                "no": pay.no,
                "status": pay.status,
                "amount_fen": pay.amount_fen,
                "refunded_fen": pay.refunded_fen,
                "expires_at": pay.expires_at.isoformat(timespec="seconds") + "Z",
            }
            if pay
            else None
        ),
    }


def sync(db: Session, op: OperatorClient, lo: LifeOrder) -> dict:
    data = op.call("GET", f"/orders/{lo.no}", params={"resident_id": lo.resident_id})
    return apply(db, op, lo, data)


@jobs.every("life.sync", minutes=SYNC_MINUTES)
def sync_all(db: Session, now: datetime) -> int | str:
    """还没结束的单都去运营端同步一次（服务商接单上门完工、自动取消、该退的款）。
    运营端说没有这张单的（运营端的演示库重建过）不再同步，结果里写明是哪几张；连不上照常报错，下一分钟再来。"""
    op = operator.get_operator()
    rows = db.scalars(select(LifeOrder).where(LifeOrder.done.is_(False)).order_by(LifeOrder.id)).all()
    lost = []
    for lo in rows:
        data = op.call("GET", f"/orders/{lo.no}", params={"resident_id": lo.resident_id}, missing_ok=True)
        if data is None:
            lo.status, lo.done = "missing", True
            db.commit()
            lost.append(lo.no)
            continue
        apply(db, op, lo, data)
    if lost:
        return f"同步 {len(rows)} 单，其中 {len(lost)} 单运营端没有了，不再同步：{'、'.join(lost)}"
    return len(rows)
