"""呼救落库（呼救链路，A）：后台「模拟呼救」走和居民端、设备一样的链路（services/eldercare.py，D-138）。

建告警、立即通知家属；30 秒没人确认由定时任务 eldercare.escalate 升级值班并建特急工单。
"""

from sqlalchemy.orm import Session

from ..models.alerts import Alert
from ..models.elders import Elder
from . import eldercare


def raise_sos(db: Session, elder: Elder, kind: str = "sos") -> Alert:
    return eldercare.trigger(db, elder, kind, "dev")
