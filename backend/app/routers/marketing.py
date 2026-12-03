"""营销内容（B，D-203、D-216）：商户端按渠道生成文案（B2-58）、违禁词检查（B2-59）、改稿后再查一遍；
确认、发布、下架、导出（B3-57）、历史稿复制（B3-59）、AI 配图（B4-52）、推送给居民（B4-54、B4-55）、效果统计（B5-53）。
店长、已通过审核的商户能用（店员不能，B4-51）。

生成用「营销文案」智能体（agents/marketing-copy/），一次 3 稿存成草稿。规则见 docs/rules/marketing.md。
"""

import logging

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..ai import meter
from ..ai.client import AiError
from ..db import SessionLocal, get_db
from ..models.marketing import MarketingContent
from ..models.merchant import MerchantUser
from ..models.shop import ShopProduct
from ..rules.marketing import ACTIONS, BRIEF_MAX, CHANNELS, DRAFTS_PER_RUN, IMAGES_MAX, STATUS, TONES
from ..serial.marketing import content_out
from ..services import credit as credit_service
from ..services import marketing
from ..services import merchant_log as log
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
        "images_max": IMAGES_MAX,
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
    brief = marketing.Brief(body.channel, body.tone, body.promo.strip(), body.points.strip(), body.product_ids)
    # 先冻结积分（D-248）：余额不够就不烧模型钱
    credit_db = SessionLocal()
    try:
        try:
            charge = credit_service.charge(credit_db, user.merchant_id, "ai_marketing", ref_type="marketing")
        except credit_service.InsufficientCredits as e:
            raise HTTPException(
                402,
                {
                    "code": "insufficient_credits",
                    "message": f"积分不够了（需要 {e.need}，还剩 {e.have}），下月 1 号会自动补",
                    "need": e.need,
                    "have": e.have,
                },
            ) from e
        try:
            # 记这一次动作花了多少模型调用（D-243）：3 稿 + 可能的修稿都在同一个 request_id 下
            mx = meter.meter(db, caller="marketing", merchant=user.merchant, action="marketing.generate")
            with mx:
                async with _client() as http:
                    saved = await marketing.create_drafts(db, http, user, stores, products, brief, body.store_id)
        except BaseException:
            if charge.hold is not None:
                credit_service.release(credit_db, charge.hold.id, note="生成失败，已退回")
            raise
        if charge.hold is not None:
            credit_service.confirm(credit_db, charge.hold.id)
    finally:
        credit_db.close()
    db.commit()
    return [
        {
            **content_out(d.content, d.hint, images=[]),
            "needs": d.needs,  # 还要商户继续填的（价格、时间、地址，或稿子里的〔待补〕）
            "warnings": d.warnings,  # 可能是编的：商户没给过的限量、年限、口碑说法
        }
        for d in saved
    ]


class BriefIn(BaseModel):
    channel: str
    tone: str = "亲切"
    promo: str = Field("", max_length=BRIEF_MAX)
    points: str = Field("", max_length=BRIEF_MAX)
    product_ids: list[int] = Field(default_factory=list)
    store_id: int | None = None


@router.post("/brief-check")
def brief_check(body: BriefIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """生成前先安检（D-242）：脱敏后的文本、会拦下来的违禁词、违规写法、还要填什么。

    页面用它在商户一边填一边提示，不用等生成完才发现「这句不能写」。
    """
    stores = user.merchant.stores
    if body.store_id is not None:
        stores = [s for s in stores if s.id == body.store_id] or stores
    available = {p.id: p for p in _products(db, user)}
    products = [available[i] for i in body.product_ids if i in available]
    brief = marketing.Brief(body.channel, body.tone, body.promo.strip(), body.points.strip(), body.product_ids)
    allow = {s.phone for s in stores if s.phone}
    screen = marketing.scan_brief(brief.promo, brief.points, allow=allow)
    return {
        "promo": screen["promo"],
        "points": screen["points"],
        "banned": screen["banned"],
        "intents": screen["intents"],
        "sensitive": screen["sensitive"],
        "needs": marketing.missing_fields(brief, products, stores),
        "ok": not screen["banned"] and not screen["intents"] and not screen["sensitive"],
    }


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


def _out(db: Session, c: MarketingContent, stats: dict | None = None) -> dict:
    return content_out(c, images=marketing.image_links(db, c), stats=stats)


@router.put("/contents/{content_id}")
def edit(content_id: int, body: TextIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """保存改过的草稿，违禁词重新查、小红书标题标签和抖音镜头重新拆。确认后就不能再改（B3-57）。"""
    c = _mine(db, user, content_id)
    marketing.edit(c, body.text)
    db.commit()
    return _out(db, c)


@router.get("/contents")
def contents(
    page: int = Query(1, ge=1),
    size: int = Query(30, ge=1, le=60),
    status: str | None = Query(None, description="只看某个状态：draft / confirmed / published / withdrawn"),
    channel: str | None = None,
    user: MerchantUser = Depends(owner),
    db: Session = Depends(get_db),
):
    """本商户生成过的内容（历史稿，B3-59），新的在前；带浏览、点击、推送的统计（B5-53）。"""
    if status is not None and status not in STATUS:
        raise HTTPException(400, "没有这个状态")
    if channel is not None and channel not in CHANNELS:
        raise HTTPException(400, "没有这个渠道")
    mine = select(MarketingContent).where(MarketingContent.merchant_id == user.merchant_id)
    if status:
        mine = mine.where(MarketingContent.status == status)
    if channel:
        mine = mine.where(MarketingContent.channel == channel)
    total = db.scalar(select(func.count()).select_from(mine.subquery()))
    rows = list(db.scalars(mine.order_by(MarketingContent.id.desc()).offset((page - 1) * size).limit(size)))
    numbers = marketing.stats(db, [c.id for c in rows])
    return {
        "total": total,
        "page": page,
        "size": size,
        "items": [_out(db, c, numbers[c.id]) for c in rows],
    }


@router.get("/contents/{content_id}")
def one(content_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    c = _mine(db, user, content_id)
    return _out(db, c, marketing.stats(db, [c.id])[c.id])


@router.get("/contents/{content_id}/export", response_class=PlainTextResponse)
def export(content_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """复制、导出用的全文（文末带「（内容由 AI 生成）」）。没确认的 400（B3-57）。"""
    return marketing.export_text(_mine(db, user, content_id))


@router.post("/contents/{content_id}/copy", status_code=201)
def copy(content_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """历史稿复制一份成新草稿（B3-59）。"""
    new = marketing.copy_of(_mine(db, user, content_id), user.id)
    db.add(new)
    db.commit()
    return _out(db, new)


@router.post("/contents/{content_id}/images", status_code=201)
def add_image(content_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """AI 配一张图（B4-52、D-237）：生成后用看图模型验一遍，没画对就重来，最多 3 张。

    返回的 `image_kind` 是 `product`（画的就是这个商品）或 `scene`（两次没画对，退成场景图）。
    """
    c = _mine(db, user, content_id)
    products = [p for p in _products(db, user) if p.id in c.product_ids]
    try:
        _, kind = marketing.add_image(db, c, user.merchant, products)
    except AiError as e:
        # 商户看到的是「暂时不能用」；真实原因（没配密钥、额度、内容审核没过）记日志给运营方查
        logger.error("营销配图失败：%s", e)
        raise HTTPException(502, "配图暂时生成不了，请稍后再试") from e
    db.commit()
    return {**_out(db, c), "image_kind": kind}


@router.delete("/contents/{content_id}/images/{file_id}")
def remove_image(content_id: int, file_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    c = _mine(db, user, content_id)
    marketing.remove_image(c, file_id)
    db.commit()
    return _out(db, c)


@router.post("/contents/{content_id}/push")
def push(content_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """推给打开了「接收周边商户消息」的居民（B4-54）；每户每周最多收 2 条，收满的不推（B4-55）。"""
    c = _mine(db, user, content_id)
    result = marketing.push(db, c)
    log.add(db, user, "content_push", _label(c), f"推给 {result['households']} 户", c.store_id)
    db.commit()
    return {**result, "content": _out(db, c)}


# 放在最后：/contents/{id}/copy、/push、/images 要先匹配到上面各自的接口
@router.post("/contents/{content_id}/{action}")
def act(content_id: int, action: str, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """确认、发布到周边好店、下架（B3-57，docs/rules/marketing.md「商户操作」）。"""
    if action not in ACTIONS:
        raise HTTPException(404, "没有这个操作")
    c = _mine(db, user, content_id)
    marketing.act(c, action, user.id)
    log.add(db, user, f"content_{action}", _label(c), "", c.store_id)
    db.commit()
    return _out(db, c)


def _label(c: MarketingContent) -> str:
    """日志里的对象：「小红书《……》」「朋友圈：开头几个字」。"""
    return f"{CHANNELS[c.channel]}《{c.title}》" if c.title else f"{CHANNELS[c.channel]}：{c.body[:20]}"
