"""AI 家庭安防（A3-61、A3-62，D-104、D-137，docs/rules/security_home.md）：设备抽象与模拟器、绑定、布防撤防、事件落库与推送。

- 设备抽象：不管哪家厂商，都转成一条统一事件（设备编号、类型、级别、时间、截图 file_id、说明）交给 `ingest()`。
  真设备由厂商平台调内部接口（服务令牌）：先 `POST /api/internal/security_home/snapshots` 传截图拿 file_id，
  再 `POST /api/internal/security_home/events`。演示环境的「模拟一个事件」也走 `ingest()`，截图由 `fake_frame()` 画一张。
- 视频不出家门（A3-62）：只收事件和一张截图，不拉视频流；截图 30 天后删（`security_home.purge` 每天跑）。
- 推送：同户成员（D-109）发站内信，紧急的再打电话（外呼服务商没签前只记录）；撤防时「撤防时不推」的事件只记不推。
- 燃气、烟感报紧急：给这套房建特急物业工单（同一设备 30 分钟内建过、没办完的不再建）。
- 看图说明：居民在事件详情点了才调看图模型说一下截图里有什么，存下来，标「AI 看图说明，仅供参考」。
"""

import io
import re
import tempfile
from datetime import datetime
from pathlib import Path

import httpx
from fastapi import HTTPException
from PIL import Image, ImageDraw, ImageFont, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..ai import vision
from ..ai.client import AiError
from ..models.houses import Resident
from ..models.security_home import SecurityArm, SecurityDevice, SecurityEvent
from ..models.storage import UPLOAD_DONE, StoredFile
from ..models.tickets import Ticket
from ..rules import security_home as rules
from ..rules.tickets import OPEN_STATUSES
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_iso, utcnow
from . import jobs, notify
from .household import group_of
from .tickets import create_ticket

SERVICE = "security_home"
DEVICE_NO = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{3,39}$")
LINK_SECONDS = 600
SNAPSHOT_MAX_BYTES = 5 * 1024 * 1024  # 一张截图的技术上限（桶上限 50 MB 是给短视频的）
DESCRIBE_PROMPT = (
    "这是居民家{device}在「{event}」时自动拍的一张截图。用一两句口语化的中文说画面里有什么："
    "有没有人、几个人、在做什么、手里有没有东西、有没有烟雾或明火。只说看得见的，不猜身份，不下结论；看不清就直说看不清。"
)


def link_path(event_id: int) -> str:
    return f"/s/security/events/{event_id}"


# ---- 谁是一家 ----


def _mine(me: Resident) -> tuple[int, str]:
    return me.house_id, group_of(me)


def members(db: Session, house_id: int, household: str) -> list[Resident]:
    """这户（同一套房、同一住户组、已绑定）的全部成员。"""
    rows = db.scalars(select(Resident).where(Resident.house_id == house_id, Resident.activated).order_by(Resident.id))
    return [r for r in rows if group_of(r) == household]


# ---- 设备 ----


def my_devices(db: Session, me: Resident) -> list[SecurityDevice]:
    house_id, household = _mine(me)
    return list(
        db.scalars(
            select(SecurityDevice)
            .where(SecurityDevice.house_id == house_id, SecurityDevice.household == household)
            .order_by(SecurityDevice.id)
        )
    )


def get_device(db: Session, me: Resident, device_id: int) -> SecurityDevice:
    d = db.get(SecurityDevice, device_id)
    if d is None or (d.house_id, d.household) != _mine(me):
        raise HTTPException(404, "没有这个设备")
    return d


def bind(db: Session, me: Resident, no: str, kind: str, name: str) -> SecurityDevice:
    """绑定自家设备（A3-61）：编号是设备背面或包装上的；绑在别家的要对方先解绑。"""
    no = no.strip().upper()
    if not DEVICE_NO.match(no):
        raise HTTPException(400, "设备编号是 4～40 位字母、数字或短横线，在设备背面或包装盒上")
    if kind not in rules.DEVICE_TYPES:
        raise HTTPException(400, f"设备类型只能是：{'、'.join(rules.DEVICE_TYPES.values())}")
    if len(my_devices(db, me)) >= rules.DEVICES_MAX:
        raise HTTPException(409, f"一户最多绑 {rules.DEVICES_MAX} 个设备")
    house_id, household = _mine(me)
    device = db.scalars(select(SecurityDevice).where(SecurityDevice.no == no)).first()
    if device is not None and device.house_id is not None:
        if (device.house_id, device.household) == (house_id, household):
            raise HTTPException(409, "这个设备已经绑在你家了")
        raise HTTPException(409, "这个设备已经被别的家庭绑定，请让对方先解绑，或联系物业")
    if device is not None and device.kind != kind:
        raise HTTPException(400, f"这个编号是{rules.DEVICE_TYPES[device.kind]}，类型选错了")
    if device is None:
        device = SecurityDevice(no=no, kind=kind)
        db.add(device)
    device.name = name.strip()[:20] or rules.DEVICE_TYPES[kind]
    device.house_id, device.household, device.bound_by, device.bound_at = house_id, household, me.id, utcnow()
    db.commit()
    return device


def unbind(db: Session, me: Resident, device_id: int) -> None:
    """解绑：设备不再推给这户；以前的事件留着，这户还能看。"""
    d = get_device(db, me, device_id)
    d.house_id, d.household, d.bound_by, d.bound_at = None, "", None, None
    db.commit()


# ---- 布防撤防 ----


def arm_of(db: Session, house_id: int, household: str) -> SecurityArm | None:
    return db.scalars(
        select(SecurityArm).where(SecurityArm.house_id == house_id, SecurityArm.household == household)
    ).first()


def set_armed(db: Session, me: Resident, armed: bool) -> SecurityArm:
    """外出布防 / 在家撤防（A4-57）：撤防后门口有人、门被打开这类事件只记不推；燃气、烟感照推。"""
    house_id, household = _mine(me)
    row = arm_of(db, house_id, household)
    if row is None:
        row = SecurityArm(house_id=house_id, household=household)
        db.add(row)
    row.armed, row.changed_by, row.changed_at = armed, me.name, utcnow()
    db.commit()
    return row


# ---- 截图 ----


def store_snapshot(db: Session, data: bytes, device_no: str) -> StoredFile:
    """设备传来的一张截图：确认是图片，转成 JPEG 存进家庭安防的桶（中台写入，不经浏览器）。"""
    if not data or len(data) > SNAPSHOT_MAX_BYTES:
        raise HTTPException(400, f"截图要是 {SNAPSHOT_MAX_BYTES // 1024 // 1024} MB 以内的图片")
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except (UnidentifiedImageError, OSError) as e:
        raise HTTPException(400, "截图打不开，要 JPEG、PNG 或 WebP") from e
    out = io.BytesIO()
    image.convert("RGB").save(out, "JPEG", quality=85)
    body = out.getvalue()
    f = StoredFile(
        service=SERVICE,
        key=storage.new_key("image/jpeg"),
        filename=f"{device_no[:40]}.jpg",
        content_type="image/jpeg",
        size=len(body),
        uploader=f"device:{device_no[:30]}",
        status=UPLOAD_DONE,
        done_at=utcnow(),
    )
    storage.put_bytes(BUCKETS[SERVICE], f.key, body, "image/jpeg")
    db.add(f)
    db.flush()
    return f


def snapshot_link(db: Session, event: SecurityEvent) -> str | None:
    if event.snapshot_id is None:
        return None
    f = db.get(StoredFile, event.snapshot_id)
    return storage.temp_link(BUCKETS[SERVICE], f.key, LINK_SECONDS)


# 模拟画面：门口摄像头是楼道、门和一个人影；燃气、烟感、门磁是厨房、客厅的灰色画面。只用于演示环境的模拟器
_SCENES = {
    "camera": ((46, 52, 64), (88, 96, 110)),
    "gas": ((58, 54, 48), (110, 100, 86)),
    "smoke": ((70, 70, 72), (150, 150, 150)),
    "door": ((40, 46, 58), (80, 88, 104)),
}


def fake_frame(device: SecurityDevice, kind: str, at: datetime) -> bytes:
    """模拟器的截图：一张像监控画面的示意图（楼道、门、人影或烟雾），左上角是监控常见的时间水印。"""
    w, h = 960, 540
    top, bottom = _SCENES[device.kind]
    img = Image.new("RGB", (w, h), top)
    draw = ImageDraw.Draw(img)
    for y in range(h):  # 上暗下亮的渐变，像走廊灯光
        t = y / h
        draw.line([(0, y), (w, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bottom, strict=True)))
    draw.polygon([(0, h), (w, h), (w * 0.62, h * 0.55), (w * 0.38, h * 0.55)], fill=tuple(c - 18 for c in bottom))
    draw.rectangle([w * 0.42, h * 0.18, w * 0.58, h * 0.56], outline=(150, 140, 120), width=6)  # 门框
    if kind in ("stranger", "door_open"):
        cx = w * (0.34 if kind == "stranger" else 0.5)
        draw.ellipse([cx - 26, h * 0.30, cx + 26, h * 0.40], fill=(20, 22, 26))  # 人影
        draw.rounded_rectangle([cx - 46, h * 0.40, cx + 46, h * 0.78], radius=24, fill=(20, 22, 26))
    elif kind == "throw":
        draw.ellipse([w * 0.7, h * 0.12, w * 0.7 + 30, h * 0.12 + 30], fill=(200, 190, 170))
        draw.line([(w * 0.71, h * 0.02), (w * 0.715, h * 0.11)], fill=(200, 190, 170), width=3)
    else:
        for i in range(9):  # 烟雾 / 燃气
            r = 50 + i * 14
            x, y = w * 0.5 + (i - 4) * 38, h * 0.45 - i * 12
            draw.ellipse([x - r, y - r * 0.6, x + r, y + r * 0.6], fill=(190, 190, 186))
    stamp = f"{cn_iso(at)[:19].replace('T', ' ')}  {device.no}  SIMULATED"
    draw.rectangle([0, 0, w, 34], fill=(0, 0, 0))
    draw.text((12, 9), stamp, fill=(240, 240, 240), font=ImageFont.load_default(size=18))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=82)
    return out.getvalue()


# ---- 事件 ----


def _ticket_for(db: Session, device: SecurityDevice, category: str, event: SecurityEvent) -> int:
    """燃气、烟感报紧急：建特急工单；同一设备不久前建过、还没办完的接着用那张。"""
    since = event.at - rules.TICKET_DEDUP
    recent = db.scalars(
        select(SecurityEvent)
        .join(Ticket, Ticket.id == SecurityEvent.ticket_id)
        .where(SecurityEvent.device_id == device.id, SecurityEvent.at >= since, Ticket.status.in_(OPEN_STATUSES))
        .order_by(SecurityEvent.id.desc())
    ).first()
    if recent is not None:
        return recent.ticket_id
    name = rules.EVENT_TYPES[event.kind][0]
    house = device.house_id
    ticket = create_ticket(
        db,
        house_id=house,
        resident_id=None,
        category=category,
        urgency=rules.TICKET_URGENCY,
        title=f"家庭安防：{name}",
        description=f"{device.name or rules.DEVICE_TYPES[device.kind]}（{device.no}）报{name}"
        + (f"，{event.detail}" if event.detail else "")
        + "。请立即联系住户、上门处置。",
        source="alarm",
        actor="家庭安防",
        at=utcnow(),
    )
    return ticket.id


def ingest(
    db: Session,
    *,
    device_no: str,
    kind: str,
    level: str = "",
    at: datetime | None = None,
    snapshot_id: int | None = None,
    detail: str = "",
    simulated: bool = False,
) -> SecurityEvent:
    """收一条设备事件（统一事件模型）：写库 → 按布防和规则推给同户成员 → 紧急的燃气、烟感建特急工单。提交。"""
    device = db.scalars(select(SecurityDevice).where(SecurityDevice.no == device_no.strip().upper())).first()
    if device is None or device.house_id is None:
        raise HTTPException(404, "这个设备还没有居民绑定，事件不收")
    if kind not in rules.EVENT_TYPES:
        raise HTTPException(400, f"事件类型只能是：{'、'.join(rules.EVENT_TYPES)}")
    name, device_kind, default_level, push_when_disarmed, category = rules.EVENT_TYPES[kind]
    if device_kind != device.kind:
        raise HTTPException(400, f"{rules.DEVICE_TYPES[device.kind]}不会报「{name}」")
    level = level or default_level
    if level not in rules.LEVELS:
        raise HTTPException(400, f"级别只能是：{'、'.join(rules.LEVELS)}")
    if snapshot_id is not None:
        f = db.get(StoredFile, snapshot_id)
        if f is None or f.service != SERVICE or f.status != UPLOAD_DONE:
            raise HTTPException(400, "截图没传完，先传截图拿 file_id")
    now = utcnow()
    at = at or now
    row = arm_of(db, device.house_id, device.household)
    armed = bool(row and row.armed)
    event = SecurityEvent(
        device_id=device.id,
        house_id=device.house_id,
        household=device.household,
        kind=kind,
        level=level,
        at=at,
        detail=detail.strip()[:200],
        snapshot_id=snapshot_id,
        armed=armed,
        simulated=simulated,
    )
    db.add(event)
    db.flush()
    device.last_seen = now
    if category and level == rules.TICKET_LEVEL:
        event.ticket_id = _ticket_for(db, device, category, event)
    if armed or push_when_disarmed:
        danger = level == "danger"
        where = device.name or rules.DEVICE_TYPES[device.kind]
        title = f"{'紧急 · ' if danger else ''}{where}：{name}"
        body = (
            f"{cn_iso(at)[11:16]} {where}报「{name}」"
            + (f"（{event.detail}）" if event.detail else "")
            + (
                "。请马上确认家里情况，开窗通风、别开关电器，已通知物业上门。"
                if category and danger
                else "，点开看截图。"
            )
        )
        people = members(db, device.house_id, device.household)
        for r in people:
            notify.send(
                db,
                biz=SERVICE,
                title=title,
                body=body,
                link=link_path(event.id),
                channels=("app", "voice") if danger else ("app",),
                resident=r,
            )
        event.notified = len(people)
    db.commit()
    return event


def my_events(
    db: Session, me: Resident, status: str = "", before: int | None = None, limit: int = 30
) -> list[SecurityEvent]:
    """本户事件时间线，新的在前；按游标往前翻。"""
    if status and status not in rules.EVENT_STATUS:
        raise HTTPException(400, f"状态只能是 {' / '.join(rules.EVENT_STATUS)}")
    house_id, household = _mine(me)
    stmt = select(SecurityEvent).where(SecurityEvent.house_id == house_id, SecurityEvent.household == household)
    if status:
        stmt = stmt.where(SecurityEvent.status == status)
    if before:
        stmt = stmt.where(SecurityEvent.id < before)
    return list(db.scalars(stmt.order_by(SecurityEvent.id.desc()).limit(limit)))


def get_event(db: Session, me: Resident, event_id: int) -> SecurityEvent:
    e = db.get(SecurityEvent, event_id)
    if e is None or (e.house_id, e.household) != _mine(me):
        raise HTTPException(404, "没有这条事件")
    return e


def mark(db: Session, me: Resident, event_id: int, status: str) -> SecurityEvent:
    """标「已处理」或「误报」；标过的不能再改。误报不撤销已建的物业工单（物业上门核实后结单）。"""
    if status not in ("handled", "false_alarm"):
        raise HTTPException(400, "只能标「已处理」或「误报」")
    e = get_event(db, me, event_id)
    if e.status != "new":
        raise HTTPException(409, f"{e.handled_by}已经标成「{rules.EVENT_STATUS[e.status]}」了")
    e.status, e.handled_by, e.handled_at = status, me.name, utcnow()
    db.commit()
    return e


def describe(http: httpx.Client, db: Session, me: Resident, event_id: int) -> SecurityEvent:
    """看图模型说一下截图里有什么（居民点了才看，看过的存下来）。"""
    e = get_event(db, me, event_id)
    if e.ai_note:
        return e
    if e.snapshot_id is None:
        raise HTTPException(409, "这条事件没有截图" if not e.snapshot_purged else "截图已过保存期删掉了")
    f = db.get(StoredFile, e.snapshot_id)
    prompt = DESCRIBE_PROMPT.format(device=rules.DEVICE_TYPES[e.device.kind], event=rules.EVENT_TYPES[e.kind][0])
    with tempfile.TemporaryDirectory(prefix="security-") as tmp:
        path = Path(tmp) / "snapshot.jpg"
        path.write_bytes(storage.read(BUCKETS[SERVICE], f.key))
        try:
            text = vision.describe(http, db, path, prompt, caller="security-describe").text.strip()
        except AiError as e_:
            raise HTTPException(502, "看图服务暂时连不上，请稍后再试") from e_
    e.ai_note = text[:300]
    db.commit()
    return e


# ---- 截图保存期 ----


@jobs.daily("security_home.purge", rules.PURGE_AT)
def purge(db: Session, now: datetime) -> int:
    """删保存期满的截图（D-104：截图 30 天删），事件记录留着。"""
    old = list(
        db.scalars(
            select(SecurityEvent).where(
                SecurityEvent.snapshot_id.is_not(None), SecurityEvent.at < now - rules.SNAPSHOT_KEEP
            )
        )
    )
    for e in old:
        f = db.get(StoredFile, e.snapshot_id)
        e.snapshot_id, e.snapshot_purged = None, True
        if f is not None:
            storage.delete(BUCKETS[SERVICE], f.key)
            db.delete(f)
    db.commit()
    return len(old)
