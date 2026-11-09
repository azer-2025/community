"""生活助手 · 居民端服务列表（B2-50）：合作中的服务商的服务项目，按大类、项目筛选，按价格排序。居民令牌。

比价页（B3-38）、预约（B3-39）、下单（B3-41）在 W3。
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.life import LifePrice, LifeProvider
from ..rules.life import CATALOG, ITEMS, LISTED, PRICING
from ..serial.life import service_out
from ..services import life

router = APIRouter(prefix="/api/life", tags=["生活助手"])
SORTS = ("default", "price_asc", "price_desc")


@router.get("/meta")
def meta(_: Resident = Depends(current_resident)):
    return {
        "catalog": {
            c: [{"item": i, "pricing": p, "unit": PRICING[p]} for i, p in items] for c, items in CATALOG.items()
        }
    }


@router.get("/services")
def services(
    category: str = "",
    item: str = "",
    sort: str = Query("default", description="default 按目录顺序 / price_asc 便宜的在前 / price_desc 贵的在前"),
    _: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """服务列表。价格只在同一个服务项目里比（单位不同的不放在一起比），所以排序是先按项目、再按价格。"""
    if category and category not in CATALOG:
        raise HTTPException(400, "没有这个服务大类")
    if item and item not in ITEMS:
        raise HTTPException(400, "没有这个服务项目")
    if sort not in SORTS:
        raise HTTPException(400, "不认识的排序方式")
    query = select(LifePrice).join(LifeProvider).where(LifeProvider.status == LISTED)
    if category:
        query = query.where(LifePrice.category == category)
    if item:
        query = query.where(LifePrice.item == item)
    rows = db.scalars(query).all()
    order = life.catalog_order()
    sign = -1 if sort == "price_desc" else 1
    if sort == "default":
        rows = sorted(rows, key=lambda p: (order[p.item], p.provider.code, p.id))
    else:
        rows = sorted(rows, key=lambda p: (order[p.item], sign * p.price_fen, p.id))
    return {"total": len(rows), "items": [service_out(p) for p in rows]}
