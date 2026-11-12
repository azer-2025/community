"""营销内容（B）。"""

from ..models.marketing import MarketingContent
from ..rules.marketing import CHANNELS, EXPORT_FROM, STATUS
from ..timeutil import iso


def content_out(c: MarketingContent, hint: str = "", *, images: list[dict], stats: dict | None = None) -> dict:
    """商户端看的一条内容。images 是配图的临时链接；stats 是浏览点击推送的数（列表、详情里才有）。"""
    return {
        "id": c.id,
        "channel": c.channel,
        "channel_name": CHANNELS[c.channel],
        "store_id": c.store_id,
        "title": c.title,
        "body": c.body,
        "tags": c.tags,
        "shots": c.shots,
        "images": images,
        "flagged": c.flagged,
        "hint": hint,  # 模型最后一行「提示：」，只在刚生成时返回
        "brief": c.brief,
        "product_ids": c.product_ids,
        "status": c.status,
        "status_name": STATUS[c.status],
        "exportable": c.status in EXPORT_FROM,
        "ai_generated": c.ai_generated,
        "source_id": c.source_id,
        "created_at": iso(c.created_at),
        "confirmed_at": iso(c.confirmed_at),
        "published_at": iso(c.published_at),
        "pushed_at": iso(c.pushed_at),
        "stats": stats,
    }


def post_for_resident(c: MarketingContent, store_name: str, images: list[dict]) -> dict:
    """居民端周边好店看的一条商户内容（B5-52）：已发布的才给；标「AI 生成」（docs/rules/ai_label.md）。"""
    return {
        "id": c.id,
        "store_id": c.store_id,
        "store": store_name,
        "channel": c.channel,
        "title": c.title,
        "body": c.body,
        "tags": c.tags,
        "shots": c.shots,
        "images": images,
        "ai_generated": c.ai_generated,
        "published_at": iso(c.published_at),
    }
