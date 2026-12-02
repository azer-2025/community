"""AI 真实用量（D-115、D-243）：ai_call 里每次模型调用的 Token 和估算费用。

按北京时间每天 × 能力 × 模型 × 商户汇总；商户端（AI 店长、营销文案）的调用带商户和业务动作，
运营端据此看「哪个商户烧了多少钱」，也能按商户筛（D-243）。

只有内部接口：main.py 挂到 /api/internal/ai，只认服务令牌，给运营端「Token 与算力」页面现取。
"""

from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.ai import AiCall
from ..models.merchant import Merchant
from ..timeutil import cn_date, cn_day_start, cn_today

internal = APIRouter(prefix="/ai", tags=["内部：AI 用量"])


@internal.get("/usage")
def usage(
    days: int = Query(30, ge=1, le=90),
    merchant_id: int | None = Query(None, description="只看某个商户；不传看全部"),
    db: Session = Depends(get_db),
):
    since = cn_day_start(cn_today() - timedelta(days=days - 1))
    q = select(AiCall).where(AiCall.at >= since)
    if merchant_id is not None:
        q = q.where(AiCall.merchant_id == merchant_id)
    calls = list(db.scalars(q.order_by(AiCall.at)))
    names = {
        i: n
        for i, n in db.execute(
            select(Merchant.id, Merchant.name).where(Merchant.id.in_({c.merchant_id for c in calls if c.merchant_id}))
        )
    }
    rows: dict[tuple, dict] = {}
    for c in calls:
        key = (cn_date(c.at).isoformat(), c.capability, c.model, c.merchant_id, c.action)
        r = rows.setdefault(
            key,
            {
                "day": key[0],
                "capability": c.capability,
                "model": c.model,
                "merchant_id": c.merchant_id,
                "merchant": names.get(c.merchant_id) if c.merchant_id else None,
                "action": c.action,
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
    # 给筛选下拉用：这段时间里有调用的商户（按花钱多少排）
    spent: dict[int, float] = {}
    for r in items:
        if r["merchant_id"]:
            spent[r["merchant_id"]] = spent.get(r["merchant_id"], 0) + r["cost_yuan"]
    merchants = [
        {"id": i, "name": names.get(i), "cost_yuan": round(v, 4)} for i, v in sorted(spent.items(), key=lambda x: -x[1])
    ]
    return {"days": days, "merchant_id": merchant_id, "items": items, "merchants": merchants}
