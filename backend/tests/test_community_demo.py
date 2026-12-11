"""演示数据保鲜（D-264）：过期活动顺延到未来，没过期的不动，非 DEV_MODE 不碰。"""

from datetime import timedelta
from uuid import uuid4

from app import config
from app.db import SessionLocal
from app.models.notices import Notice
from app.services import community_demo
from app.timeutil import utcnow


def _notice(db, *, days_ago: int, published: bool = True, title: str = "演示活动") -> Notice:
    start = utcnow() - timedelta(days=days_ago)
    n = Notice(
        kind="activity",
        title=f"{title}-{uuid4().hex[:4]}",
        body="",
        place="活动室",
        start_at=start,
        end_at=start + timedelta(hours=2),
        capacity=20,
        published=published,
    )
    db.add(n)
    db.commit()
    return n


def test_past_activity_moves_forward(monkeypatch):
    monkeypatch.setattr(config, "DEV_MODE", True)
    monkeypatch.setattr(community_demo, "DEV_MODE", True)
    with SessionLocal() as db:
        old = _notice(db, days_ago=10, title="过期活动")
        old_id = old.id
        weekend = old.start_at.weekday()
        moved = community_demo.refresh(db, utcnow())
        assert moved >= 1
        db.expire_all()
        after = db.get(Notice, old_id)
        assert after.end_at > utcnow() + timedelta(hours=12)
        assert after.start_at.weekday() == weekend  # 星期几不变


def test_future_activity_untouched(monkeypatch):
    monkeypatch.setattr(community_demo, "DEV_MODE", True)
    with SessionLocal() as db:
        future = _notice(db, days_ago=-3, title="未来活动")
        fid = future.id
        before = future.start_at
        community_demo.refresh(db, utcnow())
        db.expire_all()
        assert db.get(Notice, fid).start_at == before


def test_unpublished_untouched(monkeypatch):
    monkeypatch.setattr(community_demo, "DEV_MODE", True)
    with SessionLocal() as db:
        draft = _notice(db, days_ago=10, published=False, title="草稿活动")
        did = draft.id
        before = draft.start_at
        community_demo.refresh(db, utcnow())
        db.expire_all()
        assert db.get(Notice, did).start_at == before


def test_noop_outside_dev(monkeypatch):
    monkeypatch.setattr(community_demo, "DEV_MODE", False)
    with SessionLocal() as db:
        _notice(db, days_ago=30, title="生产不该动")
        assert community_demo.refresh(db, utcnow()) == 0
