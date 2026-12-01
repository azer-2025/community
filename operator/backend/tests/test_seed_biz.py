"""运营端演示数据在北京时间月初也能从空库初始化。"""

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session

from app import seed, seed_biz
from app.db import Base
from app.fulfil import period_range
from app.models import ProfitBill, SlaResult
from app.timeutil import cn_at


def test_month_start_demo_seed(monkeypatch):
    now = cn_at(2026, 12, 1, 10)
    monkeypatch.setattr(seed, "utcnow", lambda: now)
    monkeypatch.setattr(seed_biz, "utcnow", lambda: now)
    engine = create_engine("sqlite://")
    try:
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            seed.seed_if_empty(db)
            seed_biz.seed_biz_if_empty(db)
            period = "2026-11"
            _, period_end = period_range(period)
            first_sla = db.scalar(select(func.min(SlaResult.computed_at)).where(SlaResult.period == period))
            assert first_sla is not None and period_end <= first_sla <= now
            assert db.scalar(
                select(ProfitBill.id).where(ProfitBill.period == period, ProfitBill.kind == "asset").limit(1)
            )
    finally:
        engine.dispose()
