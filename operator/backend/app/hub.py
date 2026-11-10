"""调中台内部接口（D-115）：居民在居民端提的反馈、AI 模型真实用量都存在中台，这里现取。

连不上或中台出错一律 502，原因写清楚，页面上照实显示；不拿演示数据顶替。
"""

from datetime import datetime

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import HUB_COMMUNITY, HUB_TOKEN, HUB_URL
from .models import Community, Feedback

TIMEOUT_SECONDS = 10


class Hub:
    def __init__(self, transport: httpx.BaseTransport | None = None):
        self._transport = transport

    def get(self, path: str, params: dict | None = None) -> dict:
        try:
            with httpx.Client(
                base_url=HUB_URL,
                headers={"Authorization": f"Bearer {HUB_TOKEN}"},
                timeout=TIMEOUT_SECONDS,
                transport=self._transport,
            ) as http:
                r = http.get(f"/api/internal{path}", params=params)
        except httpx.HTTPError as e:
            raise HTTPException(502, f"中台连不上（{HUB_URL}）：{e}") from e
        if r.status_code != 200:
            raise HTTPException(502, f"中台返回 {r.status_code}：{r.text[:200]}")
        return r.json()


def get_hub() -> Hub:
    """接口里用 Depends(get_hub)；测试用 dependency_overrides 换成假的中台。"""
    return Hub()


def _content(item: dict) -> str:
    """对话里提的反馈把问答带上，处理的人不用再去翻对话"""
    parts = [item["content"]] if item["content"] else []
    if item["question"]:
        parts.append(f"居民问：{item['question']}")
    if item["answer"]:
        parts.append(f"AI 答：{item['answer']}")
    return "\n".join(parts)


def pull_feedback(db: Session, hub: Hub) -> int:
    """把中台新提的居民反馈拉进反馈工单（接着上次拉到的编号往后拉），返回新拉到几条"""
    community = db.scalar(select(Community).where(Community.name == HUB_COMMUNITY))
    if not community:
        raise HTTPException(400, f"运营平台没有「{HUB_COMMUNITY}」这个小区，改环境变量 HUB_COMMUNITY")
    after = db.scalar(select(func.max(Feedback.hub_id))) or 0
    items = hub.get("/feedback", {"after_id": after})["items"]
    for it in items:
        at = datetime.fromisoformat(it["created_at"].removesuffix("Z"))
        db.add(
            Feedback(
                source="resident",
                hub_id=it["id"],
                community_id=community.id,
                tag=it["tag"],
                content=_content(it),
                created_at=at,
                updated_at=at,
            )
        )
    return len(items)
