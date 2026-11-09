"""生活助手（B，docs/life.md、docs/rules/life.md）：服务商录入校验、编号、状态变更（B2-49），居民端服务列表（B2-50）。"""

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.life import LifePrice, LifeProvider
from ..rules.life import CATALOG, CODE_PREFIX, ITEMS, LISTED, NEEDS_WORKER, STATUS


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


def catalog_order() -> dict[str, int]:
    return {item: i for i, item in enumerate(item for items in CATALOG.values() for item, _ in items)}
