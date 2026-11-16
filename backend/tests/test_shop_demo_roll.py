"""演示数据跟着日期走（D-227）：定时任务 shop.demo_roll 把演示商户的订单、收银数据、评价、排号预约、优惠券补到现在。

演示库是按测试开始的时间灌的；这里把「现在」往后拨 10 天直接调 roll，看中间的日子补上了、重复跑不重复补。
不提交（最后 rollback），别的测试看到的还是原来的演示库。
"""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.shop import ShopBooking, ShopCoupon, ShopOrder, ShopQueue, ShopReview, ShopSalesPeriod
from app.rules.shop import BOOK_DAYS
from app.seed import shop as demo
from app.services import jobs
from app.timeutil import cn_date, utcnow

LATER = timedelta(days=10)


@pytest.fixture(scope="module", autouse=True)
def seeded():
    with TestClient(app):  # 启动时 DEV_MODE 灌演示数据、登记演示数据的定时任务
        yield


def waiting_low(db) -> dict[int, int]:
    return dict(
        db.execute(
            select(ShopReview.store_id, func.count())
            .where(ShopReview.stars <= 3, ShopReview.reply == "")
            .group_by(ShopReview.store_id)
        ).all()
    )


def test_job_registered_in_dev_mode():
    assert jobs.JOBS["shop.demo_roll"].interval == timedelta(minutes=30)


def test_roll_fills_the_gap_and_does_not_repeat():
    now = utcnow() + LATER
    today = cn_date(now)
    with SessionLocal() as db:
        stores = demo.demo_stores(db)
        assert len(stores) >= 5
        low_before = waiting_low(db)
        out = demo.roll(db, now)
        db.flush()
        assert "补了订单" in out

        for store in stores:
            for back in range(1, LATER.days):  # 拨过去的日子每天都有单，而且都走完了（待接单留给真人）
                day = today - timedelta(days=back)
                statuses = set(
                    db.scalars(select(ShopOrder.status).where(ShopOrder.store_id == store.id, ShopOrder.day == day))
                )
                assert statuses, f"{store.name} {day} 没有补上订单"
                assert statuses <= {"done", "cancelled"}
            if store.name in demo.POS:  # 收银数据补到昨天
                last = db.scalar(select(func.max(ShopSalesPeriod.end_date)).where(ShopSalesPeriod.store_id == store.id))
                assert last == today - timedelta(days=1)

        low_after = waiting_low(db)  # 没回复的差评不会越攒越多
        for store_id, n in low_after.items():
            assert n <= max(low_before.get(store_id, 0), 2)

        barber = next(s for s in stores if s.name == "小林理发")
        for d in range(1, BOOK_DAYS):  # 能约的几天都有人约；过去的日子不再挂着「已预约」
            day = today + timedelta(days=d)
            assert db.scalar(
                select(func.count())
                .select_from(ShopBooking)
                .where(ShopBooking.store_id == barber.id, ShopBooking.day == day)
            )
        assert not db.scalar(
            select(func.count())
            .select_from(ShopBooking)
            .where(ShopBooking.store_id == barber.id, ShopBooking.day < today, ShopBooking.status == "booked")
        )
        assert set(db.scalars(select(ShopQueue.status).where(ShopQueue.day == today))) <= {"served", "skipped"}

        # 老街坊的券灌的时候 7 天后截止，拨过 10 天到期了，续了一期从今天起
        renewed = db.scalars(select(ShopCoupon).where(ShopCoupon.start_on == today)).all()
        assert renewed and all(c.end_on >= today and c.status == "active" for c in renewed)

        counts = (
            db.scalar(select(func.count()).select_from(ShopOrder)),
            db.scalar(select(func.count()).select_from(ShopSalesPeriod)),
            db.scalar(select(func.count()).select_from(ShopBooking)),
            db.scalar(select(func.count()).select_from(ShopCoupon)),
        )
        again = demo.roll(db, now)  # 同一时间再跑一次什么都不补
        db.flush()
        assert again.startswith("补了订单 0 单、评价 0 条、收银数据 0 天、排号 0 个、预约 0 个、优惠券 0 种")
        assert counts == (
            db.scalar(select(func.count()).select_from(ShopOrder)),
            db.scalar(select(func.count()).select_from(ShopSalesPeriod)),
            db.scalar(select(func.count()).select_from(ShopBooking)),
            db.scalar(select(func.count()).select_from(ShopCoupon)),
        )
        db.rollback()
