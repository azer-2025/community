import io
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Font
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import audit, module
from ..models import Agent, Community, DailyStat, User
from ..timeutil import cn_today

router = APIRouter(prefix="/api/reports", tags=["数据报表"])
SUMS = ("exposures", "conversations", "turns", "users", "answered", "refused", "transferred", "complaints")


def _rates(d: dict) -> dict:
    c = d["conversations"] or 1
    return {
        **d,
        "success_rate": round(d["answered"] / c, 4),
        "refuse_rate": round(d["refused"] / c, 4),
        "transfer_rate": round(d["transferred"] / c, 4),
        "turns_per_conv": round(d["turns"] / c, 2),
    }


def grouped(db: Session, key, days: int, **filters) -> list[dict]:
    since = cn_today() - timedelta(days=days - 1)
    stmt = select(key, *[func.sum(getattr(DailyStat, k)) for k in SUMS]).where(DailyStat.day >= since).group_by(key)
    for k, v in filters.items():
        if v is not None:
            stmt = stmt.where(getattr(DailyStat, k) == v)
    return [{"key": r[0], **_rates(dict(zip(SUMS, r[1:], strict=True)))} for r in db.execute(stmt).all()]


def trend(db: Session, days: int, unit: str, **filters) -> list[dict]:
    rows = sorted(grouped(db, DailyStat.day, days, **filters), key=lambda r: r["key"])
    if unit == "day":
        return [{**r, "label": r["key"].strftime("%m-%d")} for r in rows]
    buckets: dict[str, dict] = {}
    for r in rows:
        d = r["key"]
        label = f"{d.isocalendar()[0]}-W{d.isocalendar()[1]:02d}" if unit == "week" else d.strftime("%Y-%m")
        b = buckets.setdefault(label, {k: 0 for k in SUMS})
        for k in SUMS:
            b[k] += r[k]
    return [{"label": k, **_rates(v)} for k, v in buckets.items()]


def check_range(days: int, unit: str) -> None:
    if days not in (7, 30, 60) or unit not in ("day", "week", "month"):
        raise HTTPException(400, "时间范围只能是近 7 / 30 / 60 天，粒度按天 / 周 / 月")


@router.get("/overview")
def overview(days: int = 30, unit: str = "day", user: User = Depends(module("reports")), db: Session = Depends(get_db)):
    check_range(days, unit)
    agents = {a.id: a for a in db.scalars(select(Agent))}
    comms = {c.id: c for c in db.scalars(select(Community))}
    total = {k: 0 for k in SUMS}
    by_agent = grouped(db, DailyStat.agent_id, days)
    for r in by_agent:
        for k in SUMS:
            total[k] += r[k]
    return {
        "total": _rates(total),
        "trend": trend(db, days, unit),
        "agents": sorted(
            [
                {
                    **r,
                    "name": agents[r["key"]].name,
                    "scene_name": rules.SCENES[agents[r["key"]].scene],
                    "status_name": rules.AGENT_STATUS[agents[r["key"]].status],
                }
                for r in by_agent
            ],
            key=lambda r: -r["conversations"],
        ),
        "communities": sorted(
            [
                {
                    **r,
                    "name": comms[r["key"]].name,
                    "households": comms[r["key"]].households,
                    "per_100": round(r["conversations"] / max(comms[r["key"]].households, 1) * 100, 1),
                }
                for r in grouped(db, DailyStat.community_id, days)
            ],
            key=lambda r: -r["conversations"],
        ),
        "roles": [{**r, "name": rules.AUDIENCES[r["key"]]} for r in grouped(db, DailyStat.role, days)],
    }


@router.get("/agents/{agent_id}")
def agent_report(
    agent_id: int,
    days: int = 30,
    unit: str = "day",
    user: User = Depends(module("reports")),
    db: Session = Depends(get_db),
):
    check_range(days, unit)
    a = db.get(Agent, agent_id)
    if not a:
        raise HTTPException(404, "没有这个智能体")
    comms = {c.id: c.name for c in db.scalars(select(Community))}
    rows = grouped(db, DailyStat.agent_id, days, agent_id=agent_id)
    return {
        "agent": {
            "id": a.id,
            "name": a.name,
            "scene_name": rules.SCENES[a.scene],
            "status_name": rules.AGENT_STATUS[a.status],
        },
        "total": rows[0] if rows else _rates({k: 0 for k in SUMS}),
        "trend": trend(db, days, unit, agent_id=agent_id),
        "communities": sorted(
            [{**r, "name": comms[r["key"]]} for r in grouped(db, DailyStat.community_id, days, agent_id=agent_id)],
            key=lambda r: -r["conversations"],
        ),
    }


COLS = [
    ("对话量", "conversations"),
    ("曝光", "exposures"),
    ("对话轮次", "turns"),
    ("独立用户", "users"),
    ("问答成功率", "success_rate"),
    ("拒答率", "refuse_rate"),
    ("人工转接率", "transfer_rate"),
    ("投诉", "complaints"),
]


@router.get("/export")
def export(days: int = 30, unit: str = "day", user: User = Depends(module("reports")), db: Session = Depends(get_db)):
    """导出 Excel：总览、趋势、分智能体、分小区、分角色，各一张表。"""
    data = overview(days, unit, user, db)
    wb = Workbook()
    bold = Font(bold=True)

    def sheet(title: str, first: str, rows: list[dict], name_key: str) -> None:
        ws = wb.create_sheet(title)
        ws.append([first] + [c for c, _ in COLS])
        for cell in ws[1]:
            cell.font = bold
        for r in rows:
            ws.append([r[name_key]] + [r[k] for _, k in COLS])
        for row in ws.iter_rows(min_row=2):
            for cell, (_, k) in zip(row[1:], COLS, strict=True):
                if k.endswith("_rate"):
                    cell.number_format = "0.0%"
        ws.column_dimensions["A"].width = 18

    ws = wb.active
    ws.title = "总览"
    ws.append([f"智能体运营数据（近 {days} 天，截至 {cn_today().isoformat()}）"])
    ws["A1"].font = Font(bold=True, size=13)
    for c, k in COLS:
        ws.append([c, data["total"][k]])
        if k.endswith("_rate"):
            ws.cell(ws.max_row, 2).number_format = "0.0%"
    ws.column_dimensions["A"].width = 16
    sheet("趋势", {"day": "日期", "week": "周", "month": "月"}[unit], data["trend"], "label")
    sheet("分智能体", "智能体", data["agents"], "name")
    sheet("分小区", "小区", data["communities"], "name")
    sheet("分角色", "角色", data["roles"], "name")
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    audit(db, user, "reports", "导出报表", f"近 {days} 天")
    db.commit()
    name = f"operator-report-{cn_today().isoformat()}.xlsx"
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )
