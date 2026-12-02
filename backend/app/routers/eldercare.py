"""AI 银发守护居民端（A，D-103、D-138）：老人本人一键呼救、报平安、外出暂停；家属看守护的老人、告警时间线、确认告警。

两种视角都用居民会话令牌：老人本人 = 老人档案关联的那位居民（elder.resident_id）；家属 = 老人签了授权书、
手机号是档案里登记的家属联系人。别人看不到（一律 404）。
演示环境（DEV_MODE=1）多两个接口：老人本人「模拟跌倒」、家属「用老人的手机看看」（换成老人的令牌）。
内部接口 `internal`（/api/internal/eldercare，只认服务令牌）：呼救设备、跌倒雷达、设备模拟器上报统一事件。
"""

from datetime import UTC, date, datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy.orm import Session

from ..config import DEV_MODE
from ..db import get_db
from ..deps import current_resident
from ..models.elders import Elder
from ..models.houses import Resident
from ..rules import eldercare as rules
from ..security import create_resident_token
from ..serial.eldercare import alert_brief, alert_detail, elder_status
from ..services import eldercare as svc
from ..services.family_care import eligible_resident
from ..timeutil import cn_date, iso, utcnow

router = APIRouter(prefix="/api/eldercare", tags=["AI 银发守护"])
internal = APIRouter(prefix="/eldercare", tags=["内部：银发守护"])

RECENT = 5  # 列表里每位老人带几条最近告警
HISTORY = 30  # 老人详情里带几条告警


def _status(db: Session, e: Elder, me: Resident, limit: int = RECENT) -> dict:
    now = utcnow()
    return elder_status(e, now, svc.active_alert(db, e), svc.recent_alerts(db, e, limit), svc.my_relation(e, me))


@router.get("/home")
def home(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """首页：我是老人本人的话带上自己的状态；我守护的老人；演示环境标记；页面上要说的几个时间。"""
    mine = svc.elder_of(db, me)
    return {
        "me": _status(db, mine, me) if mine else None,
        "guarded": [_status(db, e, me) for e in svc.guarded(db, me)],
        "demo": DEV_MODE,
        "family_care_demo": eligible_resident(me),
        "rules": {
            "escalate_seconds": int(rules.SOS_ESCALATE_AFTER.total_seconds()),
            "remind_minutes": int(rules.CHECKIN_REMIND_AFTER.total_seconds() // 60),
            "family_minutes": int(rules.CHECKIN_FAMILY_AFTER.total_seconds() // 60),
            "away_max_days": rules.AWAY_MAX_DAYS,
        },
    }


@router.get("/elders/{elder_id}")
def elder_detail(elder_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    elder = svc.viewable_elder(db, me, elder_id)
    return _status(db, elder, me, HISTORY)


@router.get("/alerts/{alert_id}")
def alert(alert_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    a = svc.viewable_alert(db, me, alert_id)
    return alert_detail(a, svc.ticket_of(db, a), me_is_elder=a.elder.resident_id == me.id)


class SosIn(BaseModel):
    held_ms: int = Field(ge=0, description="按住了多久（毫秒），防误触：不到 2 秒不算")


HOLD_MS = 2000  # 居民端长按 2 秒才发出（防误触，页面交互，不是业务规则）


@router.post("/sos")
def sos(body: SosIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """老人本人一键呼救：立即通知家属，30 秒没人确认升级值班并建特急工单。"""
    if body.held_ms < HOLD_MS:
        raise HTTPException(400, "要按住 2 秒才会呼救，防止不小心碰到")
    elder = svc.self_elder(db, me)
    a = svc.trigger(db, elder, "sos", "button")
    db.commit()
    return alert_detail(a, svc.ticket_of(db, a), me_is_elder=True)


@router.post("/checkin")
def checkin(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """老人本人点「今天我很好」。"""
    elder = svc.self_elder(db, me)
    svc.checkin(db, elder, "在居民端")
    db.commit()
    return _status(db, elder, me)


class AwayIn(BaseModel):
    start: date = Field(description="出门那天（北京日期）")
    end: date = Field(description="回来那天，这天也不提醒")
    note: str = Field("", max_length=60, description="去哪了，给家属看")


@router.put("/elders/{elder_id}/away")
def set_away(elder_id: int, body: AwayIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """外出暂停报平安：老人本人或授权家属设起止日期，暂停期间不提醒、不告警。"""
    elder = svc.viewable_elder(db, me, elder_id)
    svc.set_away(db, elder, body.start, body.end, body.note, me.name, cn_date(utcnow()))
    db.commit()
    return _status(db, elder, me)


@router.delete("/elders/{elder_id}/away")
def clear_away(elder_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    elder = svc.viewable_elder(db, me, elder_id)
    svc.clear_away(db, elder)
    db.commit()
    return _status(db, elder, me)


class AckIn(BaseModel):
    action: str = Field(description="know 我知道了 / handle 我去处理 / false_alarm 是误报（只对跌倒）")


@router.post("/alerts/{alert_id}/ack")
def ack(alert_id: int, body: AckIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """家属确认告警。老人本人不能替家属确认。"""
    a = svc.viewable_alert(db, me, alert_id)
    if a.elder.resident_id == me.id:
        raise HTTPException(403, "要家属来确认；您没事的话点「我没事」")
    svc.ack(db, a, me, body.action)
    db.commit()
    return alert_detail(a, svc.ticket_of(db, a), me_is_elder=False)


@router.post("/alerts/{alert_id}/safe")
def safe(alert_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """老人本人点「我没事」（只对跌倒）。"""
    a = svc.viewable_alert(db, me, alert_id)
    if a.elder.resident_id != me.id:
        raise HTTPException(403, "只有老人本人能点「我没事」")
    svc.elder_safe(db, a)
    db.commit()
    return alert_detail(a, svc.ticket_of(db, a), me_is_elder=True)


# ---------- 演示环境 ----------


def _demo_only() -> None:
    if not DEV_MODE:
        raise HTTPException(404, "只有演示环境能用")


@router.post("/demo/fall")
def demo_fall(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """演示：模拟跌倒雷达报了一次跌倒，走和设备事件一样的链路。"""
    _demo_only()
    elder = svc.self_elder(db, me)
    a = svc.trigger(db, elder, "fall", "demo")
    db.commit()
    return alert_detail(a, svc.ticket_of(db, a), me_is_elder=True)


@router.post("/demo/as/{elder_id}")
def demo_as_elder(elder_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """演示：家属换成老人的手机看看（拿老人本人的居民令牌）。只给授权家属、只在演示环境。"""
    _demo_only()
    elder = svc.viewable_elder(db, me, elder_id)
    r = elder.resident
    if r is None or not r.activated:
        raise HTTPException(400, f"{elder.name}还没绑定居民端，没法用老人的手机演示")
    return {"token": create_resident_token(r.id, r.house_id), "name": r.name}


# ---------- 内部：设备事件 ----------


class DeviceEventIn(BaseModel):
    device_id: str = Field(min_length=1, max_length=40)
    type: str = Field(description="sos 按键呼救 / fall 跌倒 / checkin 短按报平安 / heartbeat 心跳")
    at: datetime | None = Field(None, description="事件时间（带时区）；不传按收到的时间")
    battery: int | None = Field(None, ge=0, le=100)
    confidence: float | None = Field(None, ge=0, le=1, description="跌倒置信度，记录用")


@internal.post("/devices/events")
def device_event(body: DeviceEventIn, db: Session = Depends(get_db)):
    """呼救设备、跌倒雷达、设备模拟器上报统一事件（A2-57）。sos、fall 走呼救链路，checkin 记今天已报平安。"""
    at = body.at
    if at is not None and at.tzinfo is not None:
        at = at.astimezone(UTC).replace(tzinfo=None)  # 库里存不带时区的 UTC；不带时区的当作已经是 UTC
    elder, a = svc.device_event(db, body.device_id, body.type, at, body.battery)
    db.commit()
    return {
        "elder_id": elder.id,
        "type": body.type,
        "seen_at": iso(elder.device_seen_at),
        "alert": alert_brief(a) if a else None,
    }


class VoiceCheckinIn(BaseModel):
    call_id: str = Field(min_length=1, max_length=60)
    key: str = Field(min_length=1, max_length=1)
    confirmed_at: AwareDatetime


@internal.post("/checkin/voice")
def voice_checkin(body: VoiceCheckinIn, db: Session = Depends(get_db)):
    """供已验证回执的语音服务接入层调用。"""
    svc.confirm_voice_checkin(db, body.call_id, body.key, body.confirmed_at.astimezone(UTC).replace(tzinfo=None))
    db.commit()
    return {"status": "confirmed"}
