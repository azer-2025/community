"""演示数据跟着日期走（D-227）：测试服务器上演示商户的订单、收银数据、评价、排号预约、优惠券每半小时补到现在，
商户端经营页、经营报告、AI 店长、居民端周边好店每天都有新数，不会停在灌演示数据那天。

只在开发模式登记（main.py 启动时 DEV_MODE=1 才导入本模块）：正式环境没有演示数据。补什么、怎么补见 seed/shop.py 的 roll。
"""

from datetime import datetime

from sqlalchemy.orm import Session

from ..seed import shop as demo
from . import jobs

ROLL_MINUTES = 30


@jobs.every("shop.demo_roll", minutes=ROLL_MINUTES)
def roll_job(db: Session, now: datetime) -> str:
    """演示商户的订单、收银数据、评价、排号预约、优惠券补到现在（D-227，只在开发模式）。"""
    return demo.roll(db, now)
