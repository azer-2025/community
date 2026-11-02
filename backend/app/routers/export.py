import csv
import io
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import require
from ..models import Alert, AuditLog, Staff, Ticket
from ..timeutil import utcnow

router = APIRouter(prefix="/api/export", tags=["数据导出"])
CN = timezone(timedelta(hours=8))


def _fmt(value: datetime | None) -> str:
    return value.replace(tzinfo=timezone.utc).astimezone(CN).strftime("%Y-%m-%d %H:%M") if value else ""


def _csv(filename: str, header: list[str], rows) -> StreamingResponse:
    buf = io.StringIO()
    buf.write("﻿")  # Excel 打开不乱码
    writer = csv.writer(buf)
    writer.writerow(header)
    writer.writerows(rows)
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv; charset=utf-8",
                             headers={"Content-Disposition": f"attachment; filename={filename}"})


@router.get("/{kind}.csv")
def export(kind: str, days: int = 30, db: Session = Depends(get_db), staff: Staff = Depends(require("manager"))):
    since = utcnow() - timedelta(days=days)
    stamp = utcnow().strftime("%Y%m%d")
    if kind == "tickets":
        rows = db.scalars(select(Ticket).where(Ticket.created_at >= since).order_by(Ticket.id)).all()
        return _csv(f"tickets-{stamp}.csv",
                    ["工单号", "建单时间", "来源", "分类", "紧急度", "标题", "房屋", "居民", "师傅", "状态", "完成时间", "处理时长(小时)", "是否超时", "评分"],
                    [[t.no, _fmt(t.created_at), {"ai": "AI", "manual": "人工", "alarm": "呼救"}[t.source], t.category,
                      rules.URGENCY[t.urgency], t.title, t.house.label, t.resident.name if t.resident else "",
                      t.worker.name if t.worker else "", rules.TICKET_STATUS[t.status], _fmt(t.finished_at),
                      round((t.finished_at - t.created_at).total_seconds() / 3600, 2) if t.finished_at else "",
                      "是" if (t.finished_at or utcnow()) > t.due_at else "否", t.rating or ""] for t in rows])
    if kind == "alerts":
        rows = db.scalars(select(Alert).where(Alert.created_at >= since).order_by(Alert.id)).all()
        return _csv(f"alerts-{stamp}.csv",
                    ["时间", "类型", "老人", "房屋", "状态", "处置人", "处置时间", "响应时长(秒)", "处置结果", "备注"],
                    [[_fmt(a.created_at), rules.ALERT_KIND[a.kind], a.elder.name, a.elder.house.label, rules.ALERT_STATUS[a.status],
                      a.handled_by, _fmt(a.handled_at), int((a.handled_at - a.created_at).total_seconds()) if a.handled_at else "",
                      a.outcome, a.note] for a in rows])
    if kind == "audit":
        if staff.role != "admin":
            raise HTTPException(403, "调用日志仅平台管理员可导出")
        rows = db.scalars(select(AuditLog).where(AuditLog.at >= since).order_by(AuditLog.id)).all()
        return _csv(f"audit-{stamp}.csv", ["时间", "调用链", "智能体", "服务", "工具", "风险", "耗时(ms)", "结果", "错误"],
                    [[_fmt(a.at), a.trace_id, a.agent, a.service, a.tool, a.risk, a.duration_ms, "成功" if a.ok else "失败", a.error] for a in rows])
    raise HTTPException(404, "未知的导出类型")
