"""营销内容（B）。"""

from ..models.marketing import MarketingContent
from ..rules.marketing import CHANNELS, STATUS
from ..timeutil import iso


def content_out(c: MarketingContent, hint: str = "") -> dict:
    return {
        "id": c.id,
        "channel": c.channel,
        "channel_name": CHANNELS[c.channel],
        "body": c.body,
        "flagged": c.flagged,
        "hint": hint,  # 模型最后一行「提示：」，只在刚生成时返回
        "brief": c.brief,
        "status": c.status,
        "status_name": STATUS[c.status],
        "ai_generated": c.ai_generated,
        "created_at": iso(c.created_at),
    }
