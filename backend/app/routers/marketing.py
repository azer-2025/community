"""营销内容（B，D-203）：商户端按渠道生成文案（B2-58）、违禁词检查（B2-59）、改稿后再查一遍。店长、已通过审核的商户能用。

生成用「营销文案」智能体（agents/marketing-copy/），一次 3 稿存成草稿；确认、发布、导出在 B3-57。
"""

import logging

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..models.marketing import MarketingContent
from ..models.merchant import MerchantUser
from ..models.shop import ShopProduct
from ..rules.marketing import BRIEF_MAX, CHANNELS, DRAFTS_PER_RUN, TONES
from ..serial.marketing import content_out
from ..services import marketing
from ..services.merchant import require_merchant

router = APIRouter(prefix="/api/merchant/marketing", tags=["营销内容"])
logger = logging.getLogger(__name__)
owner = require_merchant("owner")
TIMEOUT = httpx.Timeout(60.0, connect=10.0)


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=TIMEOUT)


def _products(db: Session, user: MerchantUser) -> list[ShopProduct]:
    store_ids = [s.id for s in user.merchant.stores]
    return list(
        db.scalars(
            select(ShopProduct)
            .where(ShopProduct.store_id.in_(store_ids), ShopProduct.active)
            .order_by(ShopProduct.store_id, ShopProduct.id)
        )
    )


@router.get("/meta")
def meta(user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """生成页要用的：渠道、风格、字数上限、本商户的门店和在售商品。"""
    return {
        "channels": CHANNELS,
        "tones": TONES,
        "brief_max": BRIEF_MAX,
        "drafts": DRAFTS_PER_RUN,
        "stores": [{"id": s.id, "name": s.name} for s in user.merchant.stores],
        "products": [
            {"id": p.id, "name": p.name, "price_fen": p.price_fen, "store_id": p.store_id} for p in _products(db, user)
        ],
    }


class GenerateIn(BaseModel):
    channel: str
    tone: str = "亲切"
    promo: str = Field("", max_length=BRIEF_MAX, description="这次推：新品、活动、到货，价格和时间")
    points: str = Field("", max_length=BRIEF_MAX, description="卖点")
    product_ids: list[int] = Field(default_factory=list)
    store_id: int | None = Field(None, description="哪家门店；不填 = 全部门店")


@router.post("/generate")
async def generate(body: GenerateIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """按渠道一次生成 3 稿，存成草稿，带违禁词位置（B2-58、B2-59）。要几秒。"""
    if body.channel not in CHANNELS:
        raise HTTPException(400, "请选择渠道")
    if body.tone not in TONES:
        raise HTTPException(400, "请选择风格")
    if not (body.promo.strip() or body.points.strip() or body.product_ids):
        raise HTTPException(400, "至少写一下这次推什么，或者选几样商品")
    stores = user.merchant.stores
    if body.store_id is not None:
        stores = [s for s in stores if s.id == body.store_id]
        if not stores:
            raise HTTPException(404, "没有这家门店")
    available = {p.id: p for p in _products(db, user)}
    if any(i not in available for i in body.product_ids):
        raise HTTPException(404, "有商品不在本店")
    products = [available[i] for i in body.product_ids]
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "文案生成暂时不能用，请稍后再试")
    brief = marketing.Brief(body.channel, body.tone, body.promo.strip(), body.points.strip(), body.product_ids)
    try:
        async with _client() as http:
            drafts = await marketing.generate(http, marketing.message(user.merchant, stores, products, brief))
    except httpx.HTTPError as e:
        # 商户看到的只是「暂时不能用」；真实原因（连不上、余额不足、限流）记日志给运营方查
        detail = e.response.text[:300] if isinstance(e, httpx.HTTPStatusError) else str(e)
        logger.error("营销文案生成失败：%s %s", type(e).__name__, detail)
        raise HTTPException(502, "文案生成暂时不能用，请稍后再试") from e
    saved = []
    for d in drafts:
        c = MarketingContent(
            merchant_id=user.merchant_id,
            store_id=body.store_id,
            channel=body.channel,
            body=d["body"],
            product_ids=body.product_ids,
            brief={"tone": body.tone, "promo": brief.promo, "points": brief.points},
            flagged=d["flagged"],
            created_by=user.id,
        )
        db.add(c)
        saved.append((c, d["hint"]))
    db.commit()
    return [content_out(c, hint) for c, hint in saved]


class TextIn(BaseModel):
    text: str = Field(max_length=4000)


@router.post("/check")
def check(body: TextIn, _: MerchantUser = Depends(owner)):
    """改稿时实时查违禁词，页面按 start、end 标红。"""
    return {"flagged": marketing.check(body.text)}


def _mine(db: Session, user: MerchantUser, content_id: int) -> MarketingContent:
    c = db.get(MarketingContent, content_id)
    if not c or c.merchant_id != user.merchant_id:
        raise HTTPException(404, "没有这条内容")
    return c


@router.put("/contents/{content_id}")
def edit(content_id: int, body: TextIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """保存改过的草稿，违禁词重新查。确认后就不能再改（B3-57）。"""
    c = _mine(db, user, content_id)
    if c.status != "draft":
        raise HTTPException(400, "已经确认过的内容不能再改，可以重新生成")
    if not body.text.strip():
        raise HTTPException(400, "内容不能是空的")
    c.body = body.text.strip()
    c.flagged = marketing.check(c.body)
    db.commit()
    return content_out(c)


@router.get("/contents")
def contents(
    page: int = Query(1, ge=1),
    size: int = Query(30, ge=1, le=60),
    user: MerchantUser = Depends(owner),
    db: Session = Depends(get_db),
):
    """本商户生成过的内容，新的在前。"""
    mine = select(MarketingContent).where(MarketingContent.merchant_id == user.merchant_id)
    total = db.scalar(select(func.count()).select_from(mine.subquery()))
    rows = db.scalars(mine.order_by(MarketingContent.id.desc()).offset((page - 1) * size).limit(size))
    return {"total": total, "page": page, "size": size, "items": [content_out(c) for c in rows]}
