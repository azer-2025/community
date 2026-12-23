"""物业助手的业务查询。仅 card.facts 进入模型，业务动作由站内确认接口处理。"""

import re
from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import case, func, select

from ..models.alerts import Alert
from ..models.bills import Bill
from ..models.community import CommunityItem, CommunityPost, CommunityTalent
from ..models.community import CommunityTargetReport as Report
from ..models.complaints import Complaint
from ..models.elders import Elder
from ..models.gov import GovReport
from ..models.handoffs import Handoff, HandoffMessage
from ..models.houses import Building, House, HouseApplication
from ..models.parcels import Parcel
from ..models.tickets import Ticket
from ..rules.community import REPORT_REASONS
from ..rules.eldercare import ALERT_KIND
from ..rules.tickets import OPEN_STATUSES
from ..timeutil import cn_day_start, cn_iso, cn_today, utcnow
from . import eldercare
from . import property_dates as dates
from .property_ai import LIMIT, READERS, action, card, flags
from .property_model import clean

TARGETS = {"post": CommunityPost, "item": CommunityItem, "talent": CommunityTalent}
MODELS = {**TARGETS, "station": Parcel, "support": Handoff}


def count(db, stmt):
    return db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))


def window(q):
    today = cn_today()
    if "上月" in q or "上个月" in q:
        return (today.replace(day=1) - timedelta(days=1)).replace(day=1)
    if "上周" in q:
        return today - timedelta(days=today.weekday() + 7)
    if "月" in q:
        return today.replace(day=1)
    if "周" in q:
        return today - timedelta(days=today.weekday())
    if "昨天" in q:
        return today - timedelta(days=1)
    return today


def brief(db, staff, q):
    now = utcnow()
    start = window(q)
    end = cn_day_start(cn_today()) if "昨天" in q else now
    if "上月" in q or "上个月" in q:
        end = cn_day_start(cn_today().replace(day=1))
    elif "上周" in q:
        end = cn_day_start(start + timedelta(days=7))
    scope = f"{start} 至 {cn_iso(end)[:16]} · 截至查询时的存量单列"
    rows = []

    def metric(label, col, condition, caption):
        new, queue = db.execute(
            select(func.count().filter(col >= cn_day_start(start), col < end), func.count().filter(condition))
        ).one()
        rows.append(dict(业务=label, 期间新增=new, 当前指标=caption, 当前数量=queue))

    role = staff.role
    if role in (*READERS, "admin"):
        metric("报修工单", Ticket.created_at, Ticket.status.in_(OPEN_STATUSES), "未结")
        metric("投诉建议", Complaint.created_at, Complaint.status != "closed", "未办结")
        metric("居民报事", GovReport.created_at, GovReport.status != "done", "未办结")
    if role in ("manager", "duty", "admin"):
        metric("守护告警", Alert.created_at, Alert.status.not_in(("handled", "cancelled")), "未处理")
    if role in ("manager", "station", "admin"):
        metric("快递驿站", Parcel.in_at, Parcel.status.in_(("waiting", "exception")), "在库")
    if role in ("manager", "admin"):
        for name, cls in [("商品", CommunityItem), ("达人", CommunityTalent), ("房屋认证", HouseApplication)]:
            metric(name, cls.created_at, cls.status == "pending", "待审核")
        metric("社区举报", Report.created_at, Report.id.is_not(None), "留存举报记录")
    if role in ("admin", "cs"):
        metric("客服会话", Handoff.created_at, Handoff.status == "waiting", "待接入")
    if role in ("admin", "finance"):
        metric("缴费账单", Bill.created_at, Bill.status == "unpaid", "未缴清")
    cards = []
    for i in range(0, len(rows), 2):
        group = rows[i : i + 2]
        cards.append(
            card(
                " · ".join(r["业务"] for r in group),
                "\n".join(f"{r['业务']}　新增 {r['期间新增']} ｜ {r['当前指标']} {r['当前数量']}" for r in group),
                dict(统计区间=scope, 指标=group),
            )
        )
    return len(cards), cards, scope, dict(scope=scope, rows=rows, role=role) if role in ("manager", "admin") else None


def billing(db, q, offset):
    stmt = select(Bill)
    filters = []
    key = re.search(r"#\s*(\d{1,9})", q)
    if key:
        stmt = stmt.where(Bill.id == int(key[1]))
        filters.append(key[0])
    m = re.search(r"(?:(20\d\d)[年-])?(\d{1,2})月", q)
    if m or re.search("本月|上月|上个月|这个月", q):
        if m and not 1 <= int(m[2]) <= 12:
            raise HTTPException(400, "月份需在 1 到 12 之间")
        month = date(int(m[1] or cn_today().year), int(m[2]), 1) if m else window(q)
        stmt = stmt.where(Bill.period_start <= month, Bill.period_end >= month)
        filters.append(f"{month:%Y-%m} 涵盖该月的整单")
    if re.search("物业费|物业服务费|水电", q):
        fee = "公摊水电" if "水电" in q else "物业服务费"
        stmt = stmt.where(Bill.fee_type == fee)
        filters.append(fee)
    building = re.search(r"(\d+)\s*(栋|号楼)", q)
    if building:
        n = building[1]
        stmt = stmt.where(
            Bill.house_id.in_(select(House.id).join(Building).where(Building.name.in_([n, n + "栋", n + "号楼"])))
        )
        filters.append(building[0])
    due = case((Bill.status == "paid", 0), else_=Bill.amount_fen - Bill.counter_paid_fen)
    overdue = (Bill.due_date < cn_today()) & (due > 0)
    if "逾期" in q:
        stmt = stmt.where(overdue)
        filters.append("逾期")
    elif re.search("欠费|未缴", q):
        stmt = stmt.where(due > 0)
        filters.append("未缴清")
    elif "已缴清" in q:
        stmt = stmt.where(due == 0)
        filters.append("已缴清")
    stats = stmt.with_only_columns(
        func.count(Bill.id), func.sum(Bill.amount_fen), func.sum(due), func.sum(case((overdue, due), else_=0))
    )
    total, amount, left, late = db.execute(stats).one()
    cards = []
    if total and not offset:
        rate = f"{(amount - left) * 100 / amount:.2f}%" if amount else "无应收"
        cards.append(
            card(
                f"{total} 笔账单 · 收缴率 {rate}",
                f"应收 ¥{amount / 100:.2f}　实收 ¥{(amount - left) / 100:.2f}\n待收 ¥{left / 100:.2f}　其中逾期 ¥{late / 100:.2f}",
                dict(笔数=total, 应收分=amount, 实收分=amount - left, 未收分=left, 逾期分=late, 收缴率=rate),
            )
        )
    for b in db.scalars(
        stmt.order_by(due.desc(), Bill.due_date, Bill.id).offset(max(offset - 1, 0)).limit(LIMIT - len(cards))
    ):
        state = "已缴清" if not b.due_fen else "逾期" if b.due_date < cn_today() else "待缴"
        cards.append(
            card(
                f"账单 #{b.id} · {b.fee_type} · {state}",
                f"{b.period_start:%Y-%m} 至 {b.period_end:%Y-%m} · 到期 {b.due_date}\n应收 ¥{b.amount_fen / 100:.2f}　待缴 ¥{b.due_fen / 100:.2f}",
                dict(状态=state, 应收分=b.amount_fen, 待缴分=b.due_fen),
            )
        )
    return total + int(bool(total)), cards, (" · ".join(filters) or "全部账单") + " · 按未缴金额降序，首项为汇总", None


def station(db, q):
    s = select(Parcel)
    label = "在库"
    if "已取" in q:
        s = s.where(Parcel.status == "picked")
        label = "已取"
    elif "出库" in q or "退回" in q:
        s = s.where(Parcel.status == "returned" if "退回" in q else Parcel.out_at.is_not(None))
        label = "已退回" if "退回" in q else "出库"
    elif (
        "入库" in q or "收件" in q or "到件" in q or (dates.period(q) and not re.search("滞留|待取|异常|代取|在库", q))
    ):
        label = "入库"
    else:
        s = s.where(Parcel.status.in_(("waiting", "exception")))
    if "异常" in q:
        s = s.where(Parcel.status == "exception")
        label += " · 异常"
    if "待取" in q:
        s = s.where(Parcel.status == "waiting")
        label += " · 待取"
    if "滞留" in q or "72小时" in q:
        s = s.where(Parcel.in_at <= utcnow() - timedelta(hours=72))
        label += " · ≥72小时"
    if "代取" in q:
        s = s.where(Parcel.proxy_tail.is_not(None))
        label += " · 代取"
    span = dates.period(q)
    outbound = "出库" in q or "退回" in q or "已取" in q
    if span:
        s = dates.restrict(s, Parcel.out_at if outbound else Parcel.in_at, span)
        label = dates.label(span) + " " + label
    elif re.search("某天|哪一天|几号", q):
        raise HTTPException(400, "请提供具体日期，例如 12月23日入库多少快递？")
    return s.order_by(Parcel.in_at, Parcel.id), label


def parcel_card(p):
    state = {"waiting": "待取", "exception": "异常", "returned": "已退回", "picked": "已取"}[p.status]
    hours = int(((p.out_at or utcnow()) - p.in_at).total_seconds() // 3600)
    acts = []
    if p.status in ("waiting", "exception"):
        acts = [
            action("follow", "记录跟进", p),
            action("resolve", "解除异常", p) if p.status == "exception" else action("exception", "标为异常", p),
        ]
    return card(
        f"包裹 #{p.id} · {state}" + (" · 滞留" if hours >= 72 and acts else ""),
        f"入库 {cn_iso(p.in_at)[:16].replace('T', ' ')} · {p.carrier} 运单尾号 {p.tracking_no[-4:]} · 在库 {hours} 小时 · "
        + ("核验代取人尾号和取件码" if p.proxy_tail else "本人领取")
        + "\n"
        + (p.handling_note or ""),
        dict(状态=state, 在库小时=hours, 代取=bool(p.proxy_tail)),
        acts,
    )


def support_card(h):
    last = next((m.text for m in reversed(h.messages) if m.sender == "resident"), h.reason)
    categories = [
        w
        for w in ("报修", "电梯", "漏水", "物业费", "快递", "投诉", "噪音", "停车", "政策", "活动")
        if w in last + h.reason
    ]
    category = "、".join(categories) or "综合咨询"
    waiting = h.status == "waiting"
    state = "待接入" if waiting else "接待中"
    act = action(
        "claim" if waiting else "reply",
        "接入会话" if waiting else "回复居民",
        h,
        last=h.messages[-1].id if h.messages else 0,
    )
    minutes = int((utcnow() - h.created_at).total_seconds() // 60)
    c = card(
        f"会话 #{h.id} · {category} · {state}",
        f"转人工 {minutes} 分钟 · 最近诉求：{clean(last)[:200]}",
        dict(状态=state, 类别=category, 转人工分钟=minutes, 消息数=len(h.messages)),
        [act],
    )
    c["reply"] = f"您好，关于您反馈的{category}问题，方便补充一下具体情况和发生时间吗？"
    return c


def report_rows(db, source, key):
    return list(
        db.scalars(select(Report).where(Report.target_type == source, Report.target_id == key).order_by(Report.id))
    )


def review(db, source, key, allow_post):
    row = db.get(TARGETS[source], key)
    reports = report_rows(db, source, key)
    title = {"item": "商品", "talent": "达人", "post": "帖子"}[source] + f" #{key}"
    if not row:
        return card(title, "内容已移除", dict(已移除=True))
    if source == "post":
        text = row.title + " " + row.body
        visible = not row.hidden and allow_post
        state = "已隐藏" if row.hidden else "可见"
    elif source == "item":
        text = row.title + " " + row.description
        visible = row.status == "available"
        state = row.status
    else:
        text = row.intro
        visible = row.status == "active"
        state = row.status
    reasons = [REPORT_REASONS.get(r.reason, "其他") for r in reports]
    risks = flags(text)
    acts = (
        [
            action(
                "hide",
                "隐藏帖子" if source == "post" else "下架并复核",
                row,
                source=source,
                version=[r.id for r in reports],
            )
        ]
        if visible
        else []
    )
    detail = (
        "举报："
        + ("、".join(sorted(set(reasons))) or "无")
        + " · 风险线索："
        + ("、".join(risks) or "未命中")
        + "\n"
        + clean(text)[:200]
    )
    return card(
        f"{title} · {state} · {len(reasons)} 次举报",
        detail,
        dict(类别=source, 状态=state, 举报次数=len(reasons), 举报原因=sorted(set(reasons)), 风险线索=risks),
        acts,
    )


def query(db, staff, topic, q, offset):
    if topic == "brief":
        return brief(db, staff, q)
    if topic == "billing":
        return billing(db, q, offset)
    key = re.search(r"#\s*(\d{1,9})", q)
    if topic == "moderation":
        stmt = select(Report.target_type, Report.target_id).where(Report.target_type.in_(TARGETS))
        for word, source in [("商品", "item"), ("闲置", "item"), ("达人", "talent"), ("帖子", "post")]:
            if word in q:
                stmt = stmt.where(Report.target_type == source)
                break
        if key:
            stmt = stmt.where(Report.target_id == int(key[1]))
        stmt = stmt.group_by(Report.target_type, Report.target_id).order_by(
            func.count().desc(), func.max(Report.id).desc()
        )
        return (
            count(db, stmt),
            [review(db, s, k, False) for s, k in db.execute(stmt.limit(LIMIT).offset(offset))],
            "按举报对象汇总 · 帖子由客服复核",
            None,
        )
    if topic == "station":
        cls = Parcel
        stmt, label = station(db, q)
        render = parcel_card
    elif topic == "posts":
        cls = CommunityPost
        stmt = select(cls).order_by(cls.report_count.desc(), cls.id.desc())
        label = "举报优先 · 内容初筛"
        if "举报" in q:
            stmt = stmt.where(cls.report_count > 0)
            label = "被举报帖子"

        def render(row):
            return review(db, "post", row.id, True)
    elif topic == "support":
        cls = Handoff
        stmt = (
            select(cls)
            .where((cls.status == "waiting") | ((cls.status == "active") & (cls.staff_id == staff.id)))
            .order_by((cls.status == "waiting").desc(), cls.created_at, cls.id)
        )
        label = "待接入与本人接待中 · 等待优先"
        if "待接入" in q:
            stmt = stmt.where(cls.status == "waiting")
            label = "待接入"
        if "接待中" in q:
            stmt = stmt.where(cls.status == "active")
            label = "本人接待中"
        render = support_card
    elif topic == "care":
        cls = Elder
        now = utcnow()
        day = cn_today(now)
        stmt = (
            select(cls)
            .where(
                cls.consent_at.is_not(None),
                (cls.last_checkin.is_(None)) | (cls.last_checkin < day),
                cls.away_from.is_(None) | cls.away_to.is_(None) | (cls.away_from > day) | (cls.away_to < day),
                cls.checkin_time <= cn_iso(now)[11:16],
            )
            .order_by(cls.lives_alone.desc(), cls.checkin_time, cls.id)
        )
        if "独居" in q:
            stmt = stmt.where(cls.lives_alone.is_(True))
        label = "今日到时未报平安 · 已授权且未外出"

        def render(e):
            minutes = int((now - eldercare.due_at(e, day)).total_seconds() // 60)
            return card(
                f"关怀档案 #{e.id} · " + ("独居" if e.lives_alone else "待核实"),
                f"应报时间 {e.checkin_time} · 已过 {minutes} 分钟。请核对告警与联系记录，按值班流程跟进。",
                dict(任务="核实报平安", 超时分钟=minutes),
            )
    elif topic == "alerts":
        cls = Alert
        stmt = (
            select(cls)
            .where(cls.status.not_in(("handled", "cancelled")))
            .order_by(
                cls.kind.in_(("sos", "fall")).desc(), cls.escalated_at.is_not(None).desc(), cls.created_at, cls.id
            )
        )
        label = "未处置 · 呼救及跌倒优先，请直接进入告警页处理"
        for k, v in ALERT_KIND.items():
            if v in q:
                stmt = stmt.where(cls.kind == k)

        def render(a):
            urgent = a.kind in ("sos", "fall")
            return card(
                f"告警 #{a.id} · {ALERT_KIND.get(a.kind, '待核实')}",
                f"{cn_iso(a.created_at)[:16]} · "
                + ("已升级值班" if a.escalated_at else "未升级")
                + " · "
                + ("家属已确认" if a.acked_at else "待家属确认")
                + "\n请立即核实现场情况，按现有应急流程处置。",
                dict(优先级="紧急" if urgent else "关注", 升级=bool(a.escalated_at), 已确认=bool(a.acked_at)),
            )
    else:
        raise HTTPException(400, "未知查询")
    if topic in ("posts", "alerts", "support") and (span := dates.period(q)):
        stmt = dates.restrict(stmt, cls.created_at, span)
        label += " · " + dates.label(span)
    if key:
        stmt = stmt.where(cls.id == int(key[1]))
    return count(db, stmt), [render(r) for r in db.scalars(stmt.offset(offset).limit(LIMIT))], label, None


def execute(db, staff, p, note, row):
    from ..routers import handoffs, parcels
    from . import community, community_reports

    topic, kind = p["topic"], p["kind"]
    if topic == "station" and kind in ("follow", "exception", "resolve"):
        if not note or len(note) > 200:
            raise HTTPException(400, "请填写 1 至 200 字的实际处理说明")
        parcels.handle(row.id, parcels.Action(action=kind, note=note), staff, db)
    elif topic == "support" and kind in ("claim", "reply"):
        latest = db.scalar(select(func.max(HandoffMessage.id)).where(HandoffMessage.handoff_id == row.id)) or 0
        if latest != p["last"]:
            raise HTTPException(409, "会话有新消息，请重新查询")
        if kind == "claim":
            handoffs.claim(row.id, db, staff)
        elif note:
            handoffs.reply(row.id, handoffs.MessageIn(text=note), db, staff)
        else:
            raise HTTPException(400, "请先核实并填写回复")
    elif topic in ("posts", "moderation") and kind == "hide":
        source = p["source"]
        if [r.id for r in report_rows(db, source, row.id)] != p["version"]:
            raise HTTPException(409, "举报已变化，请重新查询")
        if topic == "posts" and source == "post":
            community.staff_act(db, row, "hide")
        elif topic == "moderation" and source in ("item", "talent"):
            community_reports.handle(db, target_type=source, target_id=row.id, hide=True)
        else:
            raise HTTPException(403, "不支持此审核操作")
    else:
        raise HTTPException(400, "未知操作")
    return row.id
