"""数据导出：按时间段导出各业务数据（CSV / Excel），支持预览、手机号脱敏和一键运营报表。

每份数据集只需在 DATASETS 里登记：列名、基础查询、每行怎么取值。
导出动作写入 ExportLog，个人信息导出可追溯。
"""

import csv
import io
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.alerts import Alert
from ..models.audit import AuditLog
from ..models.elders import Elder
from ..models.export import ExportLog
from ..models.handoffs import Handoff
from ..models.houses import House, Resident
from ..models.notices import Notice, Signup
from ..models.staff import Staff
from ..models.tickets import Ticket, TicketEvent
from ..models.workers import Worker
from ..rules.eldercare import ALERT_KIND, ALERT_STATUS
from ..rules.family_care import DEMO_TICKET_SOURCE
from ..rules.tickets import TICKET_STATUS, URGENCY
from ..services.staff import log_operation
from ..timeutil import CN, cn_day_start, cn_today, iso, utcnow

router = APIRouter(prefix="/api/export", tags=["数据导出"])
exporters = require("manager")
MAX_DAYS = 366
PREVIEW_ROWS = 20


# ---------- 时间段与格式化 ----------


@dataclass
class Period:
    first: date  # 北京时间，含
    last: date  # 北京时间，含
    start: datetime = field(init=False)  # 数据库口径：不带时区的 UTC
    end: datetime = field(init=False)

    def __post_init__(self):
        self.start = cn_day_start(self.first)
        self.end = self.start + timedelta(days=(self.last - self.first).days + 1)

    @property
    def label(self) -> str:
        return f"{self.first:%Y-%m-%d} 至 {self.last:%Y-%m-%d}"

    @property
    def slug(self) -> str:
        return f"{self.first:%Y%m%d}-{self.last:%Y%m%d}"


def period_of(start: date | None = None, end: date | None = None) -> Period:
    """不传时默认近 30 天（含今天）。"""
    today = cn_today()
    last = end or today
    first = start or last - timedelta(days=29)
    if first > last:
        raise HTTPException(400, "开始日期不能晚于结束日期")
    if (last - first).days >= MAX_DAYS:
        raise HTTPException(400, f"一次最多导出 {MAX_DAYS} 天")
    return Period(first, last)


def fmt(value: datetime | None) -> str:
    return value.replace(tzinfo=UTC).astimezone(CN).strftime("%Y-%m-%d %H:%M") if value else ""


def phone(value: str, mask: bool) -> str:
    return f"{value[:3]}****{value[7:]}" if mask and len(value) == 11 else value


def hours(a: datetime | None, b: datetime | None) -> float | str:
    return round((b - a).total_seconds() / 3600, 2) if a and b else ""


SOURCE = {"ai": "AI", "manual": "人工", "alarm": "呼救"}
HANDOFF_STATUS = {"waiting": "待接入", "active": "处理中", "closed": "已结束"}


# ---------- 数据集登记 ----------


@dataclass
class Ctx:
    db: Session
    period: Period
    mask: bool
    cache: dict = field(default_factory=dict)


@dataclass
class Dataset:
    key: str
    title: str
    group: str
    desc: str
    columns: list[str]
    query: Callable[[Period], Select]
    row: Callable[[object, Ctx], list]
    snapshot: bool = False  # True = 当前状态快照，不受时间段影响
    admin_only: bool = False
    personal: bool = False  # 含手机号等个人信息


def _ticket_row(t: Ticket, c: Ctx) -> list:
    overdue = (t.finished_at or utcnow()) > t.due_at
    return [
        t.no,
        fmt(t.created_at),
        SOURCE[t.source],
        t.category,
        URGENCY[t.urgency],
        t.title,
        t.house.label,
        t.resident.name if t.resident else "",
        phone(t.resident.phone, c.mask) if t.resident else "",
        t.worker.name if t.worker else "",
        fmt(t.assigned_at),
        TICKET_STATUS[t.status],
        fmt(t.due_at),
        fmt(t.finished_at),
        hours(t.created_at, t.finished_at),
        "是" if overdue else "否",
        t.rating or "",
        t.comment,
    ]


def _worker_stats(c: Ctx) -> dict[int, dict]:
    if "workers" not in c.cache:
        stats: dict[int, dict] = {}
        tickets = c.db.scalars(
            select(Ticket).where(
                Ticket.source != DEMO_TICKET_SOURCE,
                Ticket.worker_id.is_not(None),
                Ticket.created_at >= c.period.start,
                Ticket.created_at < c.period.end,
            )
        ).all()
        for t in tickets:
            s = stats.setdefault(t.worker_id, {"n": 0, "done": 0, "hours": [], "over": 0, "stars": []})
            s["n"] += 1
            if t.status == "done":
                s["done"] += 1
                s["hours"].append((t.finished_at - t.created_at).total_seconds() / 3600)
            if (t.finished_at or utcnow()) > t.due_at:
                s["over"] += 1
            if t.rating:
                s["stars"].append(t.rating)
        c.cache["workers"] = stats
    return c.cache["workers"]


def _week(days: str) -> str:
    return "、".join("周" + "一二三四五六日"[int(d) - 1] for d in days if d.isdigit() and 1 <= int(d) <= 7)


def _worker_row(w: Worker, c: Ctx) -> list:
    s = _worker_stats(c).get(w.id, {"n": 0, "done": 0, "hours": [], "over": 0, "stars": []})
    avg = lambda xs, d=2: round(sum(xs) / len(xs), d) if xs else ""  # noqa: E731
    return [
        w.name,
        phone(w.phone, c.mask),
        w.skills.replace(",", "、"),
        _week(w.shift_days),
        "在岗" if w.on_duty else "停用",
        s["n"],
        s["done"],
        f"{s['done'] / s['n']:.0%}" if s["n"] else "",
        avg(s["hours"]),
        s["over"],
        avg(s["stars"]),
        len(s["stars"]),
    ]


def _elder_row(e: Elder, c: Ctx) -> list:
    first = e.contacts[0] if e.contacts else None
    return [
        e.name,
        e.age,
        e.house.label,
        "是" if e.lives_alone else "否",
        phone(e.phone, c.mask),
        e.device_id,
        e.checkin_time,
        e.last_checkin.isoformat() if e.last_checkin else "",
        fmt(e.consent_at) or "未签",
        (e.health_note or "—") if e.health_consent else "未单独同意，不导出",
        f"{first.relation} {first.name}" if first else "",
        phone(first.phone, c.mask) if first else "",
        len(e.contacts),
    ]


def _event_row(e: TicketEvent, c: Ctx) -> list:
    t = c.db.get(Ticket, e.ticket_id)
    return [t.no, t.title, fmt(e.at), e.actor, e.action, e.note]


def _signup_row(s: Signup, c: Ctx) -> list:
    n = c.db.get(Notice, s.notice_id)
    return [
        n.title,
        fmt(n.start_at),
        n.place,
        n.capacity or "不限",
        s.resident.name,
        s.resident.house.label,
        phone(s.resident.phone, c.mask),
        fmt(s.created_at),
    ]


DATASETS: list[Dataset] = [
    Dataset(
        "tickets",
        "工单明细",
        "报修",
        "每张工单的来源、分类、紧急度、师傅、时限、处理时长、是否超时与评价",
        [
            "工单号",
            "建单时间",
            "来源",
            "分类",
            "紧急度",
            "标题",
            "房屋",
            "报修人",
            "报修人电话",
            "师傅",
            "派单时间",
            "状态",
            "处理时限",
            "完成时间",
            "处理时长(小时)",
            "是否超时",
            "评分",
            "评价内容",
        ],
        lambda p: (
            select(Ticket)
            .where(Ticket.created_at >= p.start, Ticket.created_at < p.end, Ticket.source != DEMO_TICKET_SOURCE)
            .order_by(Ticket.id)
        ),
        _ticket_row,
        personal=True,
    ),
    Dataset(
        "ticket_events",
        "工单处理记录",
        "报修",
        "建单、派单、改派、状态变更的完整流水，可追溯每张单谁在何时做了什么",
        ["工单号", "工单标题", "时间", "操作人", "动作", "说明"],
        lambda p: (
            select(TicketEvent)
            .join(Ticket, TicketEvent.ticket_id == Ticket.id)
            .where(Ticket.source != DEMO_TICKET_SOURCE)
            .where(TicketEvent.at >= p.start, TicketEvent.at < p.end)
            .order_by(TicketEvent.id)
        ),
        _event_row,
    ),
    Dataset(
        "workers",
        "师傅工作量",
        "报修",
        "按师傅汇总时间段内的接单数、完成率、平均处理时长、超时单数与平均评分",
        [
            "师傅",
            "电话",
            "技能",
            "排班",
            "状态",
            "接单数",
            "完成数",
            "完成率",
            "平均处理时长(小时)",
            "超时单数",
            "平均评分",
            "评价数",
        ],
        lambda p: select(Worker).order_by(Worker.id),
        _worker_row,
        personal=True,
    ),
    Dataset(
        "alerts",
        "呼救与告警记录",
        "银发守护",
        "呼救、未报平安告警的触发时间、处置人、响应时长、处置结果和关联特急工单",
        [
            "触发时间",
            "类型",
            "老人",
            "年龄",
            "房屋",
            "状态",
            "处置人",
            "处置时间",
            "响应时长(分钟)",
            "处置结果",
            "备注",
            "关联工单",
        ],
        lambda p: select(Alert).where(Alert.created_at >= p.start, Alert.created_at < p.end).order_by(Alert.id),
        lambda a, c: [
            fmt(a.created_at),
            ALERT_KIND[a.kind],
            a.elder.name,
            a.elder.age,
            a.elder.house.label,
            ALERT_STATUS[a.status],
            a.handled_by,
            fmt(a.handled_at),
            round((a.handled_at - a.created_at).total_seconds() / 60, 1) if a.handled_at else "",
            a.outcome,
            a.note,
            c.db.get(Ticket, a.ticket_id).no if a.ticket_id else "",
        ],
    ),
    Dataset(
        "elders",
        "老人档案",
        "银发守护",
        "老人、呼救设备、报平安时间、授权情况与第一联系人；健康信息仅导出已单独同意的",
        [
            "姓名",
            "年龄",
            "房屋",
            "独居",
            "电话",
            "呼救设备",
            "报平安时间",
            "最近报平安",
            "授权书签署",
            "健康信息",
            "第一联系人",
            "联系人电话",
            "联系人数",
        ],
        lambda p: select(Elder).order_by(Elder.id),
        _elder_row,
        snapshot=True,
        personal=True,
    ),
    Dataset(
        "residents",
        "房屋与居民",
        "居民服务",
        "全部房屋、住户与居民端激活情况，用于统计激活率和核对物业台账",
        ["楼栋", "单元", "房号", "面积(㎡)", "居民", "关系", "电话", "居民端激活"],
        lambda p: (
            select(Resident)
            .join(House, Resident.house_id == House.id)
            .order_by(House.building_id, House.unit, House.room, Resident.id)
        ),
        lambda r, c: [
            r.house.building.name,
            r.house.unit,
            r.house.room,
            r.house.area,
            r.name,
            r.relation,
            phone(r.phone, c.mask),
            "已激活" if r.activated else "未激活",
        ],
        snapshot=True,
        personal=True,
    ),
    Dataset(
        "signups",
        "活动报名名单",
        "居民服务",
        "时间段内的活动报名：活动、时间地点、报名居民与联系方式，可直接用于签到",
        ["活动", "活动时间", "地点", "名额", "居民", "房屋", "电话", "报名时间"],
        lambda p: (
            select(Signup)
            .join(Notice, Signup.notice_id == Notice.id)
            .where(Signup.created_at >= p.start, Signup.created_at < p.end)
            .order_by(Notice.start_at, Signup.id)
        ),
        _signup_row,
        personal=True,
    ),
    Dataset(
        "handoffs",
        "人工坐席会话",
        "居民服务",
        "智能体转人工的会话：转接原因、接待坐席、状态、消息数与会话时长",
        ["转人工时间", "居民", "房屋", "电话", "转接原因", "状态", "接待坐席", "结束时间", "会话时长(分钟)", "消息数"],
        lambda p: select(Handoff).where(Handoff.created_at >= p.start, Handoff.created_at < p.end).order_by(Handoff.id),
        lambda h, c: [
            fmt(h.created_at),
            h.resident.name,
            h.resident.house.label,
            phone(h.resident.phone, c.mask),
            h.reason,
            HANDOFF_STATUS.get(h.status, h.status),
            h.staff.name if h.staff else "",
            fmt(h.closed_at),
            round((h.closed_at - h.created_at).total_seconds() / 60, 1) if h.closed_at else "",
            len(h.messages),
        ],
        personal=True,
    ),
    Dataset(
        "audit",
        "智能体调用日志",
        "平台",
        "每次 MCP 工具调用的时间、调用链、智能体、工具、风险等级、耗时与结果",
        ["时间", "调用链", "智能体", "服务", "工具", "风险", "耗时(ms)", "结果", "错误"],
        lambda p: select(AuditLog).where(AuditLog.at >= p.start, AuditLog.at < p.end).order_by(AuditLog.id),
        lambda a, c: [
            fmt(a.at),
            a.trace_id,
            a.agent,
            a.service,
            a.tool,
            {"read": "读", "write": "写", "trade": "交易"}.get(a.risk, a.risk),
            a.duration_ms,
            "成功" if a.ok else "失败",
            a.error,
        ],
        admin_only=True,
    ),
]
BY_KEY = {d.key: d for d in DATASETS}


def visible(staff: Staff) -> list[Dataset]:
    return [d for d in DATASETS if not d.admin_only or staff.role == "admin"]


def dataset_for(key: str, staff: Staff) -> Dataset:
    ds = BY_KEY.get(key)
    if not ds:
        raise HTTPException(404, "未知的导出类型")
    if ds.admin_only and staff.role != "admin":
        raise HTTPException(403, f"{ds.title}仅平台管理员可导出")
    return ds


def count_of(db: Session, ds: Dataset, p: Period) -> int:
    return db.scalar(select(func.count()).select_from(ds.query(p).order_by(None).subquery())) or 0


def rows_of(db: Session, ds: Dataset, p: Period, mask: bool, limit: int | None = None) -> list[list]:
    stmt = ds.query(p)
    if limit:
        stmt = stmt.limit(limit)
    ctx = Ctx(db, p, mask)
    return [ds.row(obj, ctx) for obj in db.scalars(stmt).all()]


# ---------- 汇总指标（页面概览与运营报表共用） ----------


def metrics(db: Session, p: Period) -> list[dict]:
    in_range = lambda col: (col >= p.start, col < p.end)  # noqa: E731
    tickets = db.scalars(select(Ticket).where(*in_range(Ticket.created_at), Ticket.source != DEMO_TICKET_SOURCE)).all()
    done = [t for t in tickets if t.status == "done" and t.finished_at]
    rated = [t.rating for t in tickets if t.rating]
    overdue = [t for t in tickets if t.status != "closed" and (t.finished_at or utcnow()) > t.due_at]
    alerts = db.scalars(select(Alert).where(*in_range(Alert.created_at))).all()
    handled = [a for a in alerts if a.handled_at]
    houses = db.scalar(select(func.count()).select_from(House)) or 0
    active_houses = (
        db.scalar(select(func.count(func.distinct(Resident.house_id))).where(Resident.activated.is_(True))) or 0
    )
    handoffs = db.scalar(select(func.count()).select_from(Handoff).where(*in_range(Handoff.created_at))) or 0
    calls = db.scalar(select(func.count()).select_from(AuditLog).where(*in_range(AuditLog.at))) or 0
    failed = (
        db.scalar(select(func.count()).select_from(AuditLog).where(*in_range(AuditLog.at), AuditLog.ok.is_(False))) or 0
    )
    pct = lambda a, b: f"{a / b:.0%}" if b else "—"  # noqa: E731
    return [
        {
            "key": "houses",
            "label": "已激活户数",
            "value": f"{active_houses} / {houses}",
            "note": f"激活率 {pct(active_houses, houses)}（当前）",
        },
        {
            "key": "tickets",
            "label": "报修工单",
            "value": len(tickets),
            "note": f"AI 建单占比 {pct(sum(t.source == 'ai' for t in tickets), len(tickets))}",
        },
        {
            "key": "done",
            "label": "已完成",
            "value": len(done),
            "note": f"平均处理 {round(sum((t.finished_at - t.created_at).total_seconds() for t in done) / len(done) / 3600, 1)} 小时"
            if done
            else "—",
        },
        {
            "key": "overdue",
            "label": "超时工单",
            "value": len(overdue),
            "note": f"超时率 {pct(len(overdue), len(tickets))}",
        },
        {
            "key": "rating",
            "label": "居民评分",
            "value": round(sum(rated) / len(rated), 2) if rated else "—",
            "note": f"{len(rated)} 条评价",
        },
        {
            "key": "alerts",
            "label": "呼救与告警",
            "value": len(alerts),
            "note": f"呼救 {sum(a.kind == 'sos' for a in alerts)} 次 · 平均处置 {round(sum((a.handled_at - a.created_at).total_seconds() for a in handled) / len(handled) / 60, 1)} 分钟"
            if handled
            else f"呼救 {sum(a.kind == 'sos' for a in alerts)} 次",
        },
        {"key": "handoffs", "label": "转人工会话", "value": handoffs, "note": "智能体转给物业客服"},
        {"key": "calls", "label": "智能体调用", "value": calls, "note": f"失败率 {pct(failed, calls)}"},
    ]


# ---------- 文件生成 ----------

HEAD_FILL = PatternFill("solid", fgColor="0F7B6C")
HEAD_FONT = Font(bold=True, color="FFFFFF")


def _sheet(ws, columns: list[str], rows: list[list]) -> None:
    ws.append(columns)
    for cell in ws[1]:
        cell.fill, cell.font, cell.alignment = HEAD_FILL, HEAD_FONT, Alignment(vertical="center")
    for r in rows:
        ws.append(r)
    ws.freeze_panes = "A2"
    if rows:
        ws.auto_filter.ref = ws.dimensions
    for i, name in enumerate(columns, 1):
        sample = [name] + [r[i - 1] for r in rows[:200]]
        width = max(sum(2 if ord(ch) > 255 else 1 for ch in str(v)) for v in sample)
        ws.column_dimensions[get_column_letter(i)].width = min(max(width + 2, 8), 48)


def _xlsx(wb: Workbook) -> bytes:
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _csv(columns: list[str], rows: list[list]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(columns)
    writer.writerows(rows)
    return ("﻿" + buf.getvalue()).encode("utf-8")  # 带 BOM，Excel / WPS 打开不乱码


def _file(data: bytes, name: str, fmt_: str) -> StreamingResponse:
    media = (
        "text/csv; charset=utf-8"
        if fmt_ == "csv"
        else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    return StreamingResponse(
        iter([data]),
        media_type=media,
        headers={
            "Content-Disposition": f"attachment; filename=export.{fmt_}; filename*=UTF-8''{quote(name)}",
        },
    )


def _log(
    db: Session, request: Request, staff: Staff, dataset: str, p: Period, fmt_: str, rows: int, masked: bool
) -> None:
    db.add(ExportLog(staff_name=staff.name, dataset=dataset, period=p.label, fmt=fmt_, rows=rows, masked=masked))
    detail = f"{p.label}，{rows} 行，{fmt_}，手机号{'已脱敏' if masked else '完整'}"
    log_operation(db, request, staff, "export", dataset, detail)
    db.commit()


# ---------- 接口 ----------


@router.get("/catalog")
def catalog(
    start: date | None = None, end: date | None = None, db: Session = Depends(get_db), staff: Staff = Depends(exporters)
):
    """页面数据：本期概览指标 + 当前账号可导出的数据集（含本期行数）。"""
    p = period_of(start, end)
    return {
        "period": {"start": p.first.isoformat(), "end": p.last.isoformat(), "label": p.label},
        "metrics": metrics(db, p),
        "datasets": [
            {
                "key": d.key,
                "title": d.title,
                "group": d.group,
                "desc": d.desc,
                "columns": d.columns,
                "snapshot": d.snapshot,
                "personal": d.personal,
                "admin_only": d.admin_only,
                "rows": count_of(db, d, p),
            }
            for d in visible(staff)
        ],
    }


@router.get("/data/{key}/preview")
def preview(
    key: str,
    start: date | None = None,
    end: date | None = None,
    mask: bool = True,
    db: Session = Depends(get_db),
    staff: Staff = Depends(exporters),
):
    ds, p = dataset_for(key, staff), period_of(start, end)
    return {"columns": ds.columns, "rows": rows_of(db, ds, p, mask, PREVIEW_ROWS), "total": count_of(db, ds, p)}


@router.get("/data/{key}")
def download(
    key: str,
    request: Request,
    format: str = Query("xlsx", pattern="^(csv|xlsx)$"),
    start: date | None = None,
    end: date | None = None,
    mask: bool = True,
    db: Session = Depends(get_db),
    staff: Staff = Depends(exporters),
):
    ds, p = dataset_for(key, staff), period_of(start, end)
    rows = rows_of(db, ds, p, mask)
    if format == "csv":
        data = _csv(ds.columns, rows)
    else:
        wb = Workbook()
        wb.active.title = ds.title
        _sheet(wb.active, ds.columns, rows)
        data = _xlsx(wb)
    name = f"{ds.title}_{'当前' if ds.snapshot else p.slug}.{format}"
    _log(db, request, staff, ds.title, p, format, len(rows), mask)
    return _file(data, name, format)


@router.get("/report")
def report(
    request: Request,
    start: date | None = None,
    end: date | None = None,
    mask: bool = True,
    db: Session = Depends(get_db),
    staff: Staff = Depends(exporters),
):
    """运营报表：第一张表是本期指标，之后每份可见数据集一张表。用于周报、月报和验收。"""
    p = period_of(start, end)
    wb = Workbook()
    ws = wb.active
    ws.title = "概览"
    ws.append(["汉阳澍社区 · 运营报表"])
    ws["A1"].font = Font(bold=True, size=16, color="0F7B6C")
    ws.append([f"统计时段：{p.label}（北京时间）"])
    ws.append([f"导出人：{staff.name}　导出时间：{fmt(utcnow())}　手机号：{'已脱敏' if mask else '完整'}"])
    ws.append([])
    ws.append(["指标", "数值", "说明"])
    for cell in ws[5]:
        cell.fill, cell.font = HEAD_FILL, HEAD_FONT
    for m in metrics(db, p):
        ws.append([m["label"], m["value"], m["note"]])
    ws.column_dimensions["A"].width, ws.column_dimensions["B"].width, ws.column_dimensions["C"].width = 16, 14, 44
    total = 0
    for ds in visible(staff):
        rows = rows_of(db, ds, p, mask)
        total += len(rows)
        _sheet(wb.create_sheet(ds.title), ds.columns, rows)
    _log(db, request, staff, "运营报表", p, "xlsx", total, mask)
    return _file(_xlsx(wb), f"运营报表_{p.slug}.xlsx", "xlsx")


@router.get("/logs")
def logs(db: Session = Depends(get_db), _: Staff = Depends(exporters)):
    items = db.scalars(select(ExportLog).order_by(ExportLog.id.desc()).limit(30)).all()
    return [
        {
            "id": x.id,
            "at": iso(x.at),
            "staff": x.staff_name,
            "dataset": x.dataset,
            "period": x.period,
            "format": x.fmt,
            "rows": x.rows,
            "masked": x.masked,
        }
        for x in items
    ]
