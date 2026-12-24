"""商家活动同步到居民端社区活动列表。

居民端原来的活动主数据是 notice；商家活动仍在 shop_activity 管理。这里只把已发布的活动
按一份 notice 展示出来（标题、地点、时间、名额等），居民端不借用这条 notice 报名 / 预约 / 领券。
取消、草稿时把 notice 标成未发布；物业后台看不到带 shop_activity_id 的 notice。
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.notices import Notice
from ..models.shop_activity import ShopActivity

# 物业 / 居委发布的通知在居民端也不应该看到商家活动的报名入口
PLACE_MAX = 60


def sync_notice(db: Session, activity: ShopActivity) -> Notice | None:
    """把商户活动的当前内容同步成居民活动列表里的一条 notice。"""
    notice = db.scalar(select(Notice).where(Notice.shop_activity_id == activity.id))
    if activity.status != "published":
        if notice is not None:
            notice.published = False
        return notice
    if notice is None:
        notice = Notice(kind="activity", shop_activity_id=activity.id)
        db.add(notice)
    notice.kind = "activity"
    notice.title = activity.title[:100]
    notice.body = activity.body or ""
    notice.place = (activity.place or "")[:PLACE_MAX]
    notice.start_at = activity.starts_at
    notice.end_at = activity.ends_at
    notice.capacity = activity.capacity
    notice.published = True
    return notice
