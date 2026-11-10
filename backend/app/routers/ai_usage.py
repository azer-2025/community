"""AI 真实用量（D-115）：ai_call 里每次模型调用的 Token 和估算费用，按北京时间每天 × 能力 × 模型汇总。

只有内部接口：main.py 挂到 /api/internal/ai，只认服务令牌，给运营端「Token 与算力」页面现取。
"""

from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.ai import AiCall
from ..timeutil import cn_date, cn_day_start, cn_today

internal = APIRouter(prefix="/ai", tags=["内部：AI 用量"])


@internal.get("/usage")
def usage(days: int = Query(30, ge=1, le=90), db: Session = Depends(get_db)):
    since = cn_day_start(cn_today() - timedelta(days=days - 1))
    rows: dict[tuple, dict] = {}
    for c in db.scalars(select(AiCall).where(AiCall.at >= since).order_by(AiCall.at)):
        key = (cn_date(c.at).isoformat(), c.capability, c.model)
        r = rows.setdefault(
            key,
            {
                "day": key[0],
                "capability": c.capability,
                "model": c.model,
                "calls": 0,
                "failed": 0,
                "input_tokens": 0,
                "output_tokens": 0,
                "images": 0,
                "cost_yuan": 0.0,
            },
        )
        r["calls"] += 1
        r["failed"] += not c.ok
        r["input_tokens"] += c.input_tokens
        r["output_tokens"] += c.output_tokens
        r["images"] += c.images
        r["cost_yuan"] += c.cost_yuan
    items = list(rows.values())
    for r in items:
        r["cost_yuan"] = round(r["cost_yuan"], 4)
    return {"days": days, "items": items}
