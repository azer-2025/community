"""慢病管理（D-133，规则见 docs/rules/chronic.md）。

记录：手动填、拍血压计 / 血糖仪屏幕识别读数（`scan`：千问看图模型，只出草稿，居民核对后才存）、设备厂商推送（内部接口，按序列号找人）。
每条存的时候按规则分级（`classify`）；异常、危急的提醒本人（站内信），并告诉授权家属（老人档案里签了授权书的家属联系人：
绑定过居民端的发站内信和公众号消息，没绑定的发短信），同一项 rules.FAMILY_QUIET_HOURS 小时内只告诉家属一次，危急的每次都告诉。

谁能看、能帮着记（`patient_of`）：本人、同户成员（D-109）、老人档案里的授权家属（D-208），和用药提醒一样；别人和不存在一样 404。
"""

from dataclasses import dataclass
from datetime import datetime, timedelta

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..ai import vision
from ..ai.client import AiError
from ..models.chronic import ChronicDevice, ChronicFollowup, ChronicReading
from ..models.houses import Resident
from ..rules import chronic as rules
from ..timeutil import cn_day_start, cn_today, utcnow
from . import elders, household, notify, scan_photos

SERVICE = "chronic"


# ---- 谁能看 ----


def can_see(db: Session, me: Resident, patient: Resident) -> bool:
    if patient.id == me.id or any(r.id == patient.id for r in household.members(db, me)):
        return True
    return elders.is_authorized_family(db, patient.id, me.id)


def patient_of(db: Session, me: Resident, resident_id: int | None) -> Resident:
    """看谁的、给谁记：不填是自己；别人要是同户成员或授权家属，否则和不存在一样 404。"""
    patient = me if resident_id is None else db.get(Resident, resident_id)
    if patient is None or not patient.activated or not can_see(db, me, patient):
        raise HTTPException(404, "没有这位居民")
    return patient


def people(db: Session, me: Resident) -> list[tuple[Resident, str]]:
    """能看的人：自己、同户成员、我是授权家属的老人，按这个先后。"""
    found = [(r, "me" if r.id == me.id else "household") for r in household.members(db, me)]
    seen = {r.id for r, _ in found}
    found += [(r, "authorized") for r in elders.authorized_elders(db, me.id) if r.id not in seen]
    return found


# ---- 分级 ----


@dataclass
class Reading:
    kind: str
    value: float
    value2: float | None = None
    pulse: int | None = None
    context: str = ""


def _in_range(field: str, value: float | None) -> None:
    low, high = rules.RANGES[field]
    if value is None or not low <= value <= high:
        name = {"systolic": "高压（收缩压）", "diastolic": "低压（舒张压）", "glucose": "血糖", "hr": "心率"}
        raise HTTPException(400, f"{name.get(field, '体重')}要在 {low:g}～{high:g} 之间，请核对一下")


def check(r: Reading) -> Reading:
    """核对填的数在合理范围内；超出的多半是填错了，不收。"""
    if r.kind not in rules.KINDS:
        raise HTTPException(400, "只能记血压、血糖、心率、体重")
    if r.kind == "bp":
        _in_range("systolic", r.value)
        _in_range("diastolic", r.value2)
        if r.value2 >= r.value:
            raise HTTPException(400, "低压（舒张压）要比高压（收缩压）小，请核对一下")
        if r.pulse is not None:
            _in_range("hr", r.pulse)
        return Reading("bp", round(r.value), round(r.value2), r.pulse)
    if r.kind == "glucose":
        _in_range("glucose", r.value)
        if r.context not in rules.GLUCOSE_CONTEXTS:
            raise HTTPException(400, "请选血糖是空腹、餐后 2 小时还是随机测的")
        return Reading("glucose", round(r.value, 1), context=r.context)
    _in_range(r.kind if r.kind == "hr" else "weight", r.value)
    return Reading(r.kind, round(r.value) if r.kind == "hr" else round(r.value, 1))


def _worse(a: tuple[str, str], b: tuple[str, str]) -> tuple[str, str]:
    order = list(rules.LEVELS)
    return a if order.index(a[0]) >= order.index(b[0]) else b


def _hr_level(hr: float) -> tuple[str, str]:
    for name, level, below in rules.HR_LOW:
        if hr < below:
            return level, name
    for name, level, at in rules.HR_HIGH:
        if hr >= at:
            return level, name
    return "normal", ""


def classify(r: Reading) -> tuple[str, str]:
    """按 rules 定级别：返回 (级别代码, 叫法)。血压顺带测的脉搏也看，两者取重的。"""
    if r.kind == "bp":
        found = ("normal", "")
        for name, level, sys_at, dia_at in rules.BP_HIGH:
            if r.value >= sys_at or r.value2 >= dia_at:
                found = (level, name)
                break
        else:
            name, level, sys_below, dia_below = rules.BP_LOW
            if r.value < sys_below or r.value2 < dia_below:
                found = (level, name)
        return _worse(found, _hr_level(r.pulse)) if r.pulse is not None else found
    if r.kind == "glucose":
        for name, level, below in rules.GLUCOSE_LOW:
            if r.value < below:
                return level, name
        for name, level, at in rules.GLUCOSE_HIGH[r.context]:
            if r.value >= at:
                return level, name
        return "normal", ""
    if r.kind == "hr":
        return _hr_level(r.value)
    return "normal", ""


def value_text(row: ChronicReading) -> str:
    """「148/96 mmHg」「7.8 mmol/L（空腹）」「72 次/分」「65.5 kg」。"""
    unit = rules.KINDS[row.kind][1]
    if row.kind == "bp":
        return f"{row.value:g}/{row.value2:g} {unit}"
    if row.kind == "glucose":
        return f"{row.value:g} {unit}（{rules.GLUCOSE_CONTEXTS[row.context]}）"
    return f"{row.value:g} {unit}"


# ---- 记一条、提醒 ----


def _family(db: Session, patient: Resident) -> list[tuple[Resident | None, str]]:
    """授权家属：老人有档案、签了授权书，登记的家属联系人。(绑定过居民端的居民 或 None, 手机号)。"""
    elder = elders.elder_of(db, patient.id)
    if elder is None or elder.consent_at is None:
        return []
    out = []
    for c in elder.contacts:
        r = db.scalars(
            select(Resident).where(Resident.phone == c.phone, Resident.activated).order_by(Resident.id)
        ).first()
        if r is None or r.id != patient.id:
            out.append((r, c.phone))
    return out


def _told_family_recently(db: Session, row: ChronicReading) -> bool:
    since = row.measured_at - timedelta(hours=rules.FAMILY_QUIET_HOURS)
    return bool(
        db.scalar(
            select(func.count())
            .select_from(ChronicReading)
            .where(
                ChronicReading.resident_id == row.resident_id,
                ChronicReading.kind == row.kind,
                ChronicReading.family_told,
                ChronicReading.measured_at >= since,
                ChronicReading.id != row.id,
            )
        )
    )


def alert(db: Session, patient: Resident, row: ChronicReading) -> int:
    """异常、危急的提醒本人和授权家属，返回提醒了几个人。不 commit。"""
    if row.level not in rules.NOTIFY_LEVELS:
        return 0
    kind_name = rules.KINDS[row.kind][0]
    advice = rules.LEVEL_ADVICE[row.level]
    link = f"/s/chronic/?p={patient.id}"
    notify.send(
        db,
        biz=SERVICE,
        title=f"{kind_name}{rules.LEVELS[row.level]}：{row.level_name}",
        body=f"您刚测的{kind_name} {value_text(row)}，{row.level_name}。{advice}。仅供参考，不替代医生诊断。",
        link="/s/chronic/",
        channels=rules.SELF_CHANNELS,
        resident=patient,
    )
    told = 1
    if row.level == "urgent" or not _told_family_recently(db, row):
        title = f"{patient.name}的{kind_name}{rules.LEVELS[row.level]}"
        body = (
            f"{patient.name}刚测的{kind_name} {value_text(row)}，{row.level_name}。{advice}。"
            "方便的话打个电话问问。这条只告诉授权家属，不会通知物业。"
        )
        for r, phone in _family(db, patient):
            if r is not None:
                notify.send(
                    db, biz=SERVICE, title=title, body=body, link=link, channels=rules.FAMILY_CHANNELS, resident=r
                )
            else:
                notify.send(
                    db, biz=SERVICE, title=title, body=body, channels=rules.FAMILY_UNBOUND_CHANNELS, phone=phone
                )
            row.family_told = True
            told += 1
    row.notified = told
    return told


def add(
    db: Session,
    patient: Resident,
    r: Reading,
    *,
    by: Resident | None,
    source: str = "manual",
    measured_at: datetime | None = None,
    note: str = "",
    device_sn: str = "",
) -> ChronicReading:
    """存一条：核对 → 分级 → 异常的提醒。measured_at 是 UTC，不填是现在；不能是将来。"""
    r = check(r)
    now = utcnow()
    when = measured_at or now
    if when > now + timedelta(minutes=5):
        raise HTTPException(400, "测量时间不能是将来")
    if when < now - timedelta(days=max(rules.TREND_DAYS)):
        raise HTTPException(400, f"只能补记最近 {max(rules.TREND_DAYS)} 天的")
    if source not in rules.SOURCES:
        raise HTTPException(400, "数据来源不对")
    level, name = classify(r)
    row = ChronicReading(
        resident_id=patient.id,
        kind=r.kind,
        value=r.value,
        value2=r.value2,
        pulse=r.pulse,
        context=r.context,
        measured_at=when,
        source=source,
        device_sn=device_sn,
        level=level,
        level_name=name,
        note=note[:100],
        recorded_by=by.id if by else None,
    )
    db.add(row)
    db.flush()
    alert(db, patient, row)
    # 血压计顺带测的脉搏也记一条心率，趋势图里能看到
    if r.kind == "bp" and r.pulse is not None:
        hr = Reading("hr", r.pulse)
        hr_level, hr_name = classify(hr)
        db.add(
            ChronicReading(
                resident_id=patient.id,
                kind="hr",
                value=r.pulse,
                measured_at=when,
                source=source,
                device_sn=device_sn,
                level=hr_level,
                level_name=hr_name,
                recorded_by=row.recorded_by,
            )
        )
    db.commit()
    return row


def reading_of(db: Session, me: Resident, reading_id: int) -> ChronicReading:
    row = db.get(ChronicReading, reading_id)
    if row is None or not can_see(db, me, db.get(Resident, row.resident_id)):
        raise HTTPException(404, "没有这条记录")
    return row


def remove(db: Session, me: Resident, reading_id: int) -> None:
    """删一条记错的：只有记的人能删；设备上报的不能删。"""
    row = reading_of(db, me, reading_id)
    if row.recorded_by != me.id:
        raise HTTPException(403, "只能删自己记的；设备上报的不能删")
    db.delete(row)
    db.commit()


def readings(db: Session, patient: Resident, kind: str | None, days: int) -> list[ChronicReading]:
    since = cn_day_start(cn_today() - timedelta(days=days - 1))
    q = select(ChronicReading).where(ChronicReading.resident_id == patient.id, ChronicReading.measured_at >= since)
    if kind:
        q = q.where(ChronicReading.kind == kind)
    return list(db.scalars(q.order_by(ChronicReading.measured_at.desc(), ChronicReading.id.desc())))


def trend(db: Session, patient: Resident, kind: str, days: int) -> dict:
    """趋势图：每条一个点（时间、数值），再算平均、最高、最低、异常几次。"""
    if kind not in rules.KINDS:
        raise HTTPException(400, "只能看血压、血糖、心率、体重")
    if days not in rules.TREND_DAYS:
        raise HTTPException(400, f"只能看最近 {' 或 '.join(str(d) for d in rules.TREND_DAYS)} 天")
    rows = list(reversed(readings(db, patient, kind, days)))
    values = [r.value for r in rows]
    lows = [r.value2 for r in rows if r.value2 is not None]

    def stat(xs: list[float]) -> dict | None:
        return {"avg": round(sum(xs) / len(xs), 1), "max": max(xs), "min": min(xs)} if xs else None

    start = cn_today() - timedelta(days=days - 1)
    return {
        "kind": kind,
        "days": days,
        "start": start.isoformat(),
        "end": cn_today().isoformat(),
        "rows": rows,
        "stats": {
            "count": len(rows),
            "abnormal": sum(r.level in rules.NOTIFY_LEVELS for r in rows),
            "value": stat(values),
            "value2": stat(lows),
        },
    }


def latest(db: Session, patient: Resident) -> dict[str, ChronicReading]:
    out = {}
    for kind in rules.KINDS:
        row = db.scalars(
            select(ChronicReading)
            .where(ChronicReading.resident_id == patient.id, ChronicReading.kind == kind)
            .order_by(ChronicReading.measured_at.desc(), ChronicReading.id.desc())
            .limit(1)
        ).first()
        if row is not None:
            out[kind] = row
    return out


def measured_today(db: Session, patient: Resident) -> int:
    return db.scalar(
        select(func.count())
        .select_from(ChronicReading)
        .where(ChronicReading.resident_id == patient.id, ChronicReading.measured_at >= cn_day_start(cn_today()))
    )


def followups(db: Session, patient: Resident) -> list[ChronicFollowup]:
    return list(
        db.scalars(
            select(ChronicFollowup)
            .where(ChronicFollowup.resident_id == patient.id)
            .order_by(ChronicFollowup.visited_on.desc(), ChronicFollowup.id.desc())
        )
    )


def followup_of(db: Session, me: Resident, followup_id: int) -> ChronicFollowup:
    row = db.get(ChronicFollowup, followup_id)
    if row is None or not can_see(db, me, db.get(Resident, row.resident_id)):
        raise HTTPException(404, "没有这次随访")
    return row


def next_followup(db: Session, patient: Resident) -> ChronicFollowup | None:
    rows = followups(db, patient)
    return rows[0] if rows and rows[0].next_on and rows[0].next_on >= cn_today() else None


# ---- 拍血压计 / 血糖仪屏幕 ----

SCAN_PROMPT = """这是居民用手机拍的电子血压计或血糖仪的屏幕。把屏幕上显示的这一次测量读数认出来，只输出一个 JSON 对象，不要任何别的文字：
{"readable": true, "device": "bp", "systolic": 135, "diastolic": 85, "pulse": 72, "glucose": null}

要求：
- device：血压计写 "bp"，血糖仪写 "glucose"，都不是写 ""。
- 血压计：systolic 是高压（SYS，通常在最上面、数字最大），diastolic 是低压（DIA），pulse 是脉搏（PUL / PULSE / 心形图标旁边的数）；没有就写 null。
- 血糖仪：glucose 写屏幕上的数值（单位 mmol/L），屏幕显示 mg/dL 的除以 18 换成 mmol/L，保留一位小数。
- 只写屏幕上这一次的读数，不要写日期、时间、记忆编号。
- 看不清、反光、不是血压计或血糖仪的屏幕，readable 写 false，认不出的数写 null，不要猜。"""


@dataclass
class Scanned:
    readable: bool
    device: str = ""
    systolic: float | None = None
    diastolic: float | None = None
    pulse: int | None = None
    glucose: float | None = None


def _num(v: object) -> float | None:
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def parse_scan(text: str) -> Scanned:
    data = scan_photos.json_of(text)
    if data is None:
        raise HTTPException(502, "这次没认出来，请重拍一张清楚的，或者手动填")
    device = data.get("device") if data.get("device") in ("bp", "glucose") else ""
    pulse = _num(data.get("pulse"))
    out = Scanned(
        readable=bool(data.get("readable", True)) and bool(device),
        device=device,
        systolic=_num(data.get("systolic")),
        diastolic=_num(data.get("diastolic")),
        pulse=None if pulse is None else round(pulse),
        glucose=_num(data.get("glucose")),
    )
    if device == "bp" and (out.systolic is None or out.diastolic is None):
        out.readable = False
    if device == "glucose" and out.glucose is None:
        out.readable = False
    return out


def scan(http: httpx.Client, db: Session, me: Resident, file_ids: list[int]) -> Scanned:
    """认屏幕上的读数（几秒到十几秒），只回草稿给居民核对，不存记录；照片认完就删。"""
    uploader = scan_photos.uploader_of(me.id)
    with scan_photos.downloaded(db, SERVICE, uploader, file_ids, rules.SCAN_PHOTOS_MAX) as paths:
        try:
            result = vision.describe(http, db, paths[0], SCAN_PROMPT, caller="chronic-scan")
        except AiError as e:
            raise HTTPException(502, "识别服务暂时连不上，请稍后再试，或者手动填") from e
    return parse_scan(result.text)


# ---- 设备 ----


def devices(db: Session, patient: Resident) -> list[ChronicDevice]:
    return list(
        db.scalars(select(ChronicDevice).where(ChronicDevice.resident_id == patient.id).order_by(ChronicDevice.id))
    )


def bind(db: Session, me: Resident, patient: Resident, kind: str, sn: str, name: str) -> ChronicDevice:
    sn = sn.strip().upper()
    if kind not in rules.DEVICE_KINDS:
        raise HTTPException(400, "只能绑定血压计、血糖仪")
    if not sn or len(sn) > rules.DEVICE_SN_MAX or not sn.replace("-", "").isalnum():
        raise HTTPException(400, "序列号要填设备背面或说明书上的那串字母数字")
    if db.scalar(select(ChronicDevice).where(ChronicDevice.sn == sn)):
        raise HTTPException(409, "这台设备已经绑定过了；换人用请先在原来那个人那里解绑")
    row = ChronicDevice(
        resident_id=patient.id, kind=kind, sn=sn, name=name.strip()[:40] or rules.DEVICE_KINDS[kind], bound_by=me.id
    )
    db.add(row)
    db.commit()
    return row


def unbind(db: Session, me: Resident, device_id: int) -> None:
    row = db.get(ChronicDevice, device_id)
    if row is None or not can_see(db, me, db.get(Resident, row.resident_id)):
        raise HTTPException(404, "没有这台设备")
    db.delete(row)
    db.commit()


def device_push(db: Session, sn: str, r: Reading, measured_at: datetime | None) -> ChronicReading:
    """设备厂商推送一次测量：按序列号找到绑定的人，照常分级、提醒。没绑定的 404（厂商那边先别推）。"""
    device = db.scalar(select(ChronicDevice).where(ChronicDevice.sn == sn.strip().upper()))
    if device is None:
        raise HTTPException(404, "这台设备没有绑定居民")
    if rules.DEVICE_KINDS.get(r.kind) is None:
        raise HTTPException(400, "设备只能上报血压、血糖")
    patient = db.get(Resident, device.resident_id)
    device.last_seen_at = utcnow()
    return add(db, patient, r, by=None, source="device", measured_at=measured_at, device_sn=device.sn)
