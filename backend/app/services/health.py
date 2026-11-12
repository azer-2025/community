"""AI 问诊（A4-41～A4-46、A5-40～A5-43，规则见 docs/rules/health.md，范围见 D-102、D-122）。

症状自查（`ask`）：每句先查危急症状（命中直接给整屏拨 120 的提示，不问模型），再交给导诊模型；每条 AI 回答由代码
附上「仅供参考」（`ai_message`），不靠提示词。模型拿不准的，回答里带「请家庭医生看看」（`handoff_of`），居民点了
生成转家庭医生的请求（`refer`）。说到危急症状的通知家属（`sos`，A3-48），同一位居民 30 分钟内只通知一次。
健康信息单独同意（A4-45）：同意过的才把对话存进库；没同意的对话只在居民手机上，每轮由页面把前面的对话带上来，
中台用完就丢。撤回同意时已存的对话和摘要一起删。对话 30 天后由定时任务删掉（`purge`，A4-46）。
预约（A4-42～A4-44）：只约本中心医生的号，每 30 分钟 2 个；中心确认、改时间（居民同意才算，不同意就取消）、
标记已就诊；就诊前一天 18:00 提醒（`remind`）。
家庭医生（A5-40）：只看签约居民打开授权的那次问诊的摘要，不看对话。
"""

from datetime import date, datetime, timedelta

import httpx
from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..agent import health as agent
from ..models.health import (
    HealthAppointment,
    HealthChat,
    HealthConsent,
    HealthDoctor,
    HealthReferral,
    HealthShift,
    HealthSigning,
    HealthSos,
)
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import health as rules
from ..timeutil import cn_date, cn_day_start, iso, utcnow
from . import elders, household, jobs, notify

BIZ = "health"
LINK = "/s/health"

# ---- 健康信息单独同意（A4-45）----


def consented(db: Session, resident: Resident) -> bool:
    row = db.scalar(select(HealthConsent).where(HealthConsent.resident_id == resident.id))
    return bool(row and row.version == rules.CONSENT_VERSION)


def agree(db: Session, me: Resident) -> None:
    """本人同意保存问诊对话。同意过旧版本的更新成新版本。"""
    row = db.scalar(select(HealthConsent).where(HealthConsent.resident_id == me.id))
    if row is None:
        db.add(HealthConsent(resident_id=me.id, version=rules.CONSENT_VERSION))
    else:
        row.version, row.agreed_at = rules.CONSENT_VERSION, utcnow()
    db.commit()


def revoke(db: Session, me: Resident) -> int:
    """撤回同意：删同意记录和已保存的全部对话、摘要（D-102）。随预约交的摘要跟预约单走，不删。返回删了几条对话。"""
    n = db.scalar(select(func.count()).select_from(HealthChat).where(HealthChat.resident_id == me.id)) or 0
    db.execute(delete(HealthChat).where(HealthChat.resident_id == me.id))
    db.execute(delete(HealthSos).where(HealthSos.resident_id == me.id))
    db.execute(delete(HealthConsent).where(HealthConsent.resident_id == me.id))
    db.commit()
    return n


# ---- 能替谁预约（D-102：同户成员、老人档案里的授权家属）----


def people(db: Session, me: Resident) -> list[tuple[Resident, str]]:
    """能替谁预约、看谁的预约：自己、同户成员（D-109）、我是授权家属的老人（D-208）。"""
    found = [(r, "me" if r.id == me.id else "household") for r in household.members(db, me)]
    seen = {r.id for r, _ in found}
    found += [(r, "authorized") for r in elders.authorized_elders(db, me.id) if r.id not in seen]
    return found


def patient_of(db: Session, me: Resident, resident_id: int | None) -> Resident:
    if resident_id is None or resident_id == me.id:
        return me
    for r, _ in people(db, me):
        if r.id == resident_id:
            return r
    raise HTTPException(404, "没有这位居民")


# ---- 症状自查（A4-41、A5-43）----


def ai_message(text: str, *, triage: dict | None = None, emergency: str = "", unsure: bool = False) -> dict:
    """一条 AI 回答。免责由这里统一附上（A5-43），模型回不回都一样。"""
    sos = None
    if emergency:
        title, advice, _ = rules.EMERGENCY[emergency]
        sos = {"kind": emergency, "title": title, "advice": advice, "phone": rules.EMERGENCY_PHONE}
    elif triage and triage["level"] == "emergency":
        sos = {"kind": "", "title": "请马上拨打 120", "advice": triage["reason"], "phone": rules.EMERGENCY_PHONE}
    return {
        "role": "ai",
        "text": text,
        "at": iso(utcnow()),
        "triage": triage,
        "emergency": sos,
        "unsure": unsure,
        "disclaimer": rules.DISCLAIMER,
    }


def emergency_message(kind: str) -> dict:
    title, advice, _ = rules.EMERGENCY[kind]
    return ai_message(f"{title}。{advice}。", emergency=kind)


# ---- 危急时通知家属（A3-48，D-102、D-125）----


def family_of(db: Session, patient: Resident) -> list[tuple[Resident | None, str]]:
    """危急时通知谁：老人档案里登记的家属联系人（绑定过居民端的给居民记录，没绑定的只有手机号）；
    没登记家属联系人的，通知同户的其他人。返回 (居民或 None, 手机号)。"""
    contacts = elders.family_contacts(db, patient.id)
    if not contacts:
        return [(r, r.phone) for r in household.members(db, patient) if r.id != patient.id]
    out: list[tuple[Resident | None, str]] = []
    for c in contacts:
        r = db.scalars(
            select(Resident).where(Resident.phone == c.phone, Resident.activated).order_by(Resident.id)
        ).first()
        out.append((r if r is not None and r.id != patient.id else None, c.phone))
    return out


def sos(db: Session, patient: Resident, kind: str, now: datetime) -> int:
    """居民说到危急症状：记一条危急记录，通知家属；同一位居民 FAMILY_GAP 内通知过的不再通知。
    通知里只有提示标题，不带居民的原话。不 commit。返回这次通知了几位家人。"""
    recent = db.scalar(
        select(func.count())
        .select_from(HealthSos)
        .where(
            HealthSos.resident_id == patient.id,
            HealthSos.family_told > 0,
            HealthSos.created_at > now - rules.FAMILY_GAP,
        )
    )
    told = 0
    if not recent:
        what = rules.EMERGENCY[kind][0] if kind in rules.EMERGENCY else "需要马上就医"
        title = f"{patient.name}在 AI 问诊里说到了危急情况"
        body = f"{patient.name}刚才在 AI 问诊里说的情况{what}，已经提示马上拨打 {rules.EMERGENCY_PHONE}。请马上打电话联系，或请邻居过去看看。"
        for r, phone in family_of(db, patient):
            if r is not None:
                notify.send(db, biz=BIZ, title=title, body=body, channels=rules.FAMILY_CHANNELS, resident=r)
            else:
                notify.send(db, biz=BIZ, title=title, body=body, channels=rules.FAMILY_UNBOUND_CHANNELS, phone=phone)
            told += 1
    db.add(HealthSos(resident_id=patient.id, kind=kind, family_told=told, created_at=now))
    db.flush()
    return told


def clean_history(raw: list[dict]) -> list[dict]:
    """没同意保存时页面带上来的前面的对话：只认 role、text 两项。"""
    if len(raw) > rules.TURNS_MAX * 2 + 2:
        raise HTTPException(400, "这次问得太长了，点「重新问」再开始吧")
    out = []
    for m in raw:
        role, text = m.get("role"), m.get("text")
        if role not in ("user", "ai") or not isinstance(text, str) or len(text) > 2000:
            raise HTTPException(400, "前面的对话格式不对")
        out.append({"role": role, "text": text})
    return out


def own_chat(db: Session, me: Resident, chat_id: int) -> HealthChat:
    chat = db.get(HealthChat, chat_id)
    if chat is None or chat.resident_id != me.id:
        raise HTTPException(404, "没有这次问诊记录")
    return chat


def family_doctor(db: Session, resident: Resident) -> HealthDoctor | None:
    signing = db.scalar(select(HealthSigning).where(HealthSigning.resident_id == resident.id))
    return db.get(HealthDoctor, signing.doctor_id) if signing else None


def handoff_of(db: Session, me: Resident) -> dict:
    """AI 判断不了时给居民的去处：有签约家庭医生就请他看看，没有就建议约全科（A5-43）。"""
    doctor = family_doctor(db, me)
    if doctor:
        return {"doctor": doctor.name, "doctor_id": doctor.id, "text": f"这个我拿不准，请您的家庭医生{doctor.name}看看"}
    return {"doctor": "", "doctor_id": None, "text": "这个我拿不准，建议约本中心全科医生当面看看"}


async def ask(
    http: httpx.AsyncClient, db: Session, me: Resident, text: str, chat_id: int | None, history: list[dict]
) -> dict:
    """居民说一句，AI 回一句。同意过的存进对话（没有 chat_id 就新开一次），没同意的什么都不存。"""
    text = text.strip()
    if not text:
        raise HTTPException(400, "说说哪里不舒服吧")
    if len(text) > rules.TEXT_MAX:
        raise HTTPException(400, f"一次最多说 {rules.TEXT_MAX} 个字")
    saving = consented(db, me)
    chat = None
    if saving:
        chat = own_chat(db, me, chat_id) if chat_id else None
        before = [{"role": m["role"], "text": m["text"]} for m in chat.messages] if chat else []
    else:
        if chat_id:
            raise HTTPException(400, "您没有同意保存健康信息，接不上以前的对话，点「重新问」吧")
        before = clean_history(history)
    user = {"role": "user", "text": text, "at": iso(utcnow())}
    kind = agent.emergency_of(text)
    if kind:
        ai = emergency_message(kind)
    else:
        turns = sum(m["role"] == "user" for m in before) + 1
        reply = await agent.triage(http, [*before, user], final=turns >= rules.TURNS_MAX)
        ai = ai_message(reply.text, triage=reply.triage, unsure=reply.unsure)
    now = utcnow()
    told = sos(db, me, kind or "model", now) if ai["emergency"] else 0
    if saving:
        if chat is None:
            chat = HealthChat(resident_id=me.id, title=text[:20], messages=[], created_at=now)
            db.add(chat)
        chat.messages = [*chat.messages, user, ai]
        chat.updated_at = now
        if ai["triage"]:
            chat.triage = ai["triage"]
        if kind:
            chat.emergency = kind
    db.commit()
    return {
        "chat_id": chat.id if chat else None,
        "saved": saving,
        "messages": [user, ai],
        "handoff": handoff_of(db, me) if ai["unsure"] else None,
        "family_told": told,
    }


def chats(db: Session, me: Resident) -> list[HealthChat]:
    return list(
        db.scalars(select(HealthChat).where(HealthChat.resident_id == me.id).order_by(HealthChat.id.desc())).all()
    )


def delete_chat(db: Session, me: Resident, chat_id: int) -> None:
    db.delete(own_chat(db, me, chat_id))
    db.commit()


def expires_on(chat: HealthChat) -> date:
    return cn_date(chat.created_at + timedelta(days=rules.RETENTION_DAYS))


# ---- 问诊摘要（A5-41）----


async def summary_of(
    http: httpx.AsyncClient, db: Session, me: Resident, chat_id: int | None, history: list[dict]
) -> dict:
    """对话 → 就诊摘要。保存了的对话把摘要也存上；没保存的只返回给页面（随预约提交时存在预约单上）。"""
    if chat_id:
        chat = own_chat(db, me, chat_id)
        talk = [{"role": m["role"], "text": m["text"]} for m in chat.messages]
    else:
        chat, talk = None, clean_history(history)
    if not any(m["role"] == "user" for m in talk):
        raise HTTPException(400, "还没说哪里不舒服，生成不了摘要")
    summary = await agent.summarize(http, talk)
    if chat:
        chat.summary, chat.summary_at = summary, utcnow()
        db.commit()
    return summary


def check_summary(summary: dict | None) -> dict | None:
    """居民提交的摘要（可能改过）：只认规则里的几项，每项不超过 100 字。"""
    if summary is None:
        return None
    out = {}
    for key in rules.SUMMARY_FIELDS:
        value = summary.get(key)
        if not isinstance(value, str) or len(value) > 100:
            raise HTTPException(400, "摘要格式不对")
        out[key] = value.strip() or rules.SUMMARY_MISSING
    return out


def share(db: Session, me: Resident, chat_id: int, shared: bool) -> HealthChat:
    """打开 / 关掉这次问诊给签约家庭医生看（A5-40，默认关）。要先生成摘要，医生只看摘要。"""
    chat = own_chat(db, me, chat_id)
    if shared:
        if family_doctor(db, me) is None:
            raise HTTPException(409, "您还没有签约家庭医生，签约后才能授权")
        if not chat.summary:
            raise HTTPException(409, "先生成这次问诊的摘要，医生只看摘要")
    chat.shared = shared
    db.commit()
    return chat


# ---- 医生和号源（A4-42）----


def hm(text: str) -> int:
    h, m = text.split(":")
    return int(h) * 60 + int(m)


def hm_text(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def slot_times(half: str) -> list[str]:
    start, end = (hm(t) for t in rules.HALF_DAYS[half])
    return [hm_text(t) for t in range(start, end, rules.SLOT_MINUTES)]


def starts_at(day: date, at: str) -> datetime:
    return cn_day_start(day) + timedelta(minutes=hm(at))


def doctors(db: Session) -> list[HealthDoctor]:
    return list(db.scalars(select(HealthDoctor).where(HealthDoctor.active).order_by(HealthDoctor.id)).all())


def doctor_of(db: Session, doctor_id: int) -> HealthDoctor:
    doctor = db.get(HealthDoctor, doctor_id)
    if doctor is None or not doctor.active:
        raise HTTPException(404, "没有这位医生")
    return doctor


def shifts(db: Session, doctor: HealthDoctor) -> list[HealthShift]:
    return list(
        db.scalars(
            select(HealthShift)
            .where(HealthShift.doctor_id == doctor.id)
            .order_by(HealthShift.weekday, HealthShift.half)
        ).all()
    )


def book_days(now: datetime) -> list[date]:
    first = cn_date(now)
    return [first + timedelta(days=i) for i in range(rules.BOOK_DAYS)]


def taken(db: Session, doctor_id: int, at: datetime, exclude: int | None = None) -> int:
    q = select(func.count()).where(
        HealthAppointment.doctor_id == doctor_id,
        HealthAppointment.starts_at == at,
        HealthAppointment.status.in_(rules.OPEN_STATUSES),
    )
    if exclude:
        q = q.where(HealthAppointment.id != exclude)
    return db.scalar(q) or 0


def slots(db: Session, doctor: HealthDoctor, day: date, now: datetime, exclude: int | None = None) -> list[dict]:
    """某医生某天的号：出诊的半天按 30 分钟一个时段，每个时段剩几个号、能不能约（太近的、约满的不能约）。"""
    halves = {s.half for s in shifts(db, doctor) if s.weekday == day.weekday()}
    out = []
    for half in rules.HALF_DAYS:
        if half not in halves:
            continue
        for at in slot_times(half):
            when = starts_at(day, at)
            left = rules.SLOT_CAPACITY - taken(db, doctor.id, when, exclude)
            out.append(
                {"at": at, "half": half, "left": max(left, 0), "open": left > 0 and when >= now + rules.BOOK_LEAD}
            )
    return out


def check_slot(db: Session, doctor: HealthDoctor, day: date, at: str, now: datetime, exclude: int | None = None):
    if day not in book_days(now):
        raise HTTPException(400, f"只能约 {rules.BOOK_DAYS} 天内的号")
    slot = next((s for s in slots(db, doctor, day, now, exclude) if s["at"] == at), None)
    if slot is None:
        raise HTTPException(400, f"{doctor.name}医生这个时间不出诊")
    if slot["left"] <= 0:
        raise HTTPException(409, "这个时段的号约满了，换个时间吧")
    if not slot["open"]:
        raise HTTPException(400, "这个时段太近了，约不了")
    return starts_at(day, at)


# ---- 健康 MCP 查科室、查排班（A3-49，docs/mcp-tools/health.md）----

WEEKDAYS = "一二三四五六日"


def depts(db: Session) -> list[dict]:
    """本中心的科室和各科出诊的医生，科室按规则里的顺序。"""
    by_dept: dict[str, list[HealthDoctor]] = {d: [] for d in rules.DEPTS}
    for doc in doctors(db):
        by_dept.setdefault(doc.dept, []).append(doc)
    return [{"dept": d, "doctors": docs} for d, docs in by_dept.items()]


def schedule(
    db: Session, now: datetime, dept: str = "", doctor_id: int | None = None, day: date | None = None
) -> list[dict]:
    """能约的这几天（或指定的一天）每位医生出诊的半天、还剩几个能约的号；不出诊的医生、没有医生出诊的日子不列。"""
    if dept and dept not in rules.DEPTS:
        raise HTTPException(400, f"本中心没有{dept}，有：{'、'.join(rules.DEPTS)}")
    days = book_days(now)
    if day is not None and day not in days:
        raise HTTPException(400, f"只能查今天起 {rules.BOOK_DAYS} 天内的排班")
    docs = [doctor_of(db, doctor_id)] if doctor_id else doctors(db)
    docs = [d for d in docs if not dept or d.dept == dept]
    out = []
    for d in [day] if day else days:
        rows = []
        for doc in docs:
            halves = []
            for half in rules.HALF_DAYS:
                got = [x for x in slots(db, doc, d, now) if x["half"] == half]
                if got:
                    start, end = rules.HALF_DAYS[half]
                    left = sum(x["left"] for x in got if x["open"])
                    halves.append(
                        {"half": half, "name": rules.HALF_NAMES[half], "time": f"{start}-{end}", "left": left}
                    )
            if halves:
                rows.append({"doctor": doc, "halves": halves})
        if rows:
            out.append({"day": d, "weekday": f"周{WEEKDAYS[d.weekday()]}", "doctors": rows})
    return out


# ---- 预约（A4-42～A4-44）----


def book(
    db: Session,
    me: Resident,
    patient: Resident,
    doctor_id: int,
    day: date,
    at: str,
    note: str,
    summary: dict | None,
    now: datetime | None = None,
) -> HealthAppointment:
    now = now or utcnow()
    doctor = doctor_of(db, doctor_id)
    when = check_slot(db, doctor, day, at, now)
    if summary is not None and patient.id != me.id:
        raise HTTPException(400, "问诊摘要只能本人随自己的预约提交")
    dup = db.scalar(
        select(HealthAppointment.id).where(
            HealthAppointment.resident_id == patient.id,
            HealthAppointment.starts_at == when,
            HealthAppointment.status.in_(rules.OPEN_STATUSES),
        )
    )
    if dup:
        raise HTTPException(409, "这个时间已经约过了")
    appt = HealthAppointment(
        resident_id=patient.id,
        booked_by=me.id,
        doctor_id=doctor.id,
        starts_at=when,
        note=note.strip()[: rules.NOTE_MAX],
        summary=check_summary(summary),
        created_at=now,
    )
    db.add(appt)
    db.commit()
    return appt


def appointments(db: Session, me: Resident) -> list[HealthAppointment]:
    """我能看的预约：自己、同户成员、我是授权家属的老人的（D-102）。"""
    ids = [r.id for r, _ in people(db, me)]
    return list(
        db.scalars(
            select(HealthAppointment)
            .where(HealthAppointment.resident_id.in_(ids))
            .order_by(HealthAppointment.starts_at.desc())
        ).all()
    )


def appointment_for(db: Session, me: Resident, appt_id: int) -> HealthAppointment:
    appt = db.get(HealthAppointment, appt_id)
    if appt is None or appt.resident_id not in {r.id for r, _ in people(db, me)}:
        raise HTTPException(404, "没有这个预约")
    return appt


def step(appt: HealthAppointment, to: str, who: str) -> None:
    """按 rules.APPT_FLOW 改状态，走不通的给出现在是什么状态。"""
    if who not in rules.APPT_FLOW.get((appt.status, to), ()):
        raise HTTPException(409, f"这个预约现在是「{rules.APPT_STATUS[appt.status]}」，不能这样改")
    appt.status = to


def when_text(at: datetime) -> str:
    local = at + timedelta(hours=8)
    weekday = "一二三四五六日"[local.weekday()]
    return f"{local.month}月{local.day}日 周{weekday} {local:%H:%M}"


def tell(db: Session, appt: HealthAppointment, title: str, body: str, channels=("app",)) -> None:
    """告诉看病的人；不是本人约的，也告诉约的人。"""
    patient = db.get(Resident, appt.resident_id)
    targets = [patient]
    if appt.booked_by != appt.resident_id:
        targets.append(db.get(Resident, appt.booked_by))
    for r in targets:
        if r is not None:
            notify.send(db, biz=BIZ, title=title, body=body, link=f"{LINK}/appts", channels=channels, resident=r)


def resident_cancel(db: Session, me: Resident, appt_id: int, now: datetime | None = None) -> HealthAppointment:
    now = now or utcnow()
    appt = appointment_for(db, me, appt_id)
    if appt.status in rules.OPEN_STATUSES and appt.starts_at - now < rules.CANCEL_BEFORE:
        hours = int(rules.CANCEL_BEFORE.total_seconds() // 3600)
        raise HTTPException(409, f"离就诊不到 {hours} 小时，取消不了了，请打电话给中心说一声")
    step(appt, "cancelled", "resident")
    appt.cancelled_by = "resident"
    db.commit()
    return appt


def resident_answer(db: Session, me: Resident, appt_id: int, accept: bool) -> HealthAppointment:
    """中心改了时间，居民同意（变成已确认）或不同意（取消）。"""
    appt = appointment_for(db, me, appt_id)
    if appt.status != "moved":
        raise HTTPException(409, "中心没有改这个预约的时间")
    if accept:
        step(appt, "confirmed", "resident")
        appt.confirmed_at = utcnow()
    else:
        step(appt, "cancelled", "resident")
        appt.cancelled_by, appt.cancel_reason = "resident", "不同意中心改的时间"
    db.commit()
    return appt


# ---- 卫生服务中心工作台（A4-43）----


def desk_appointments(db: Session, status: str = "", day: date | None = None) -> list[HealthAppointment]:
    q = select(HealthAppointment)
    if status:
        q = q.where(HealthAppointment.status == status)
    if day:
        q = q.where(
            HealthAppointment.starts_at >= cn_day_start(day),
            HealthAppointment.starts_at < cn_day_start(day + timedelta(days=1)),
        )
    return list(db.scalars(q.order_by(HealthAppointment.starts_at, HealthAppointment.id)).all())


def desk_counts(db: Session) -> dict[str, int]:
    rows = db.execute(select(HealthAppointment.status, func.count()).group_by(HealthAppointment.status)).all()
    counts = dict.fromkeys(rules.APPT_STATUS, 0)
    counts.update({k: n for k, n in rows})
    return counts


def desk_get(db: Session, appt_id: int) -> HealthAppointment:
    appt = db.get(HealthAppointment, appt_id)
    if appt is None:
        raise HTTPException(404, "没有这个预约")
    return appt


def overdue(appt: HealthAppointment, now: datetime) -> bool:
    """提交后超过确认时限还没确认（工作时间外提交的也按这个算，页面上提醒前台先处理）。"""
    return appt.status == "pending" and now - appt.created_at > rules.CONFIRM_WITHIN


def desk_confirm(db: Session, staff: Staff, appt_id: int) -> HealthAppointment:
    appt = desk_get(db, appt_id)
    step(appt, "confirmed", "clinic")
    appt.confirmed_at, appt.handled_by = utcnow(), staff.id
    doctor = db.get(HealthDoctor, appt.doctor_id)
    tell(db, appt, "预约已确认", f"{when_text(appt.starts_at)} {doctor.dept} {doctor.name}医生，请按时到{rules.CENTER}")
    db.commit()
    return appt


def desk_move(
    db: Session, staff: Staff, appt_id: int, day: date, at: str, reason: str, now: datetime | None = None
) -> HealthAppointment:
    """中心改时间：要居民同意才算数，居民不同意就取消（D-102）。"""
    now = now or utcnow()
    appt = desk_get(db, appt_id)
    if not reason.strip():
        raise HTTPException(400, "写一下为什么改时间，居民会看到")
    doctor = db.get(HealthDoctor, appt.doctor_id)
    when = check_slot(db, doctor, day, at, now, exclude=appt.id)
    if when == appt.starts_at:
        raise HTTPException(400, "新时间和原来一样")
    step(appt, "moved", "clinic")
    appt.moved_from, appt.starts_at = appt.starts_at, when
    appt.move_reason, appt.handled_by = reason.strip()[:100], staff.id
    tell(
        db,
        appt,
        "中心改了预约时间，请确认",
        f"改到 {when_text(when)}（{appt.move_reason}）。打开「我的预约」点同意或不同意，不同意就取消",
        channels=("app", "sms"),
    )
    db.commit()
    return appt


def desk_cancel(db: Session, staff: Staff, appt_id: int, reason: str) -> HealthAppointment:
    appt = desk_get(db, appt_id)
    if not reason.strip():
        raise HTTPException(400, "写一下为什么取消，居民会看到")
    step(appt, "cancelled", "clinic")
    appt.cancelled_by, appt.cancel_reason, appt.handled_by = "clinic", reason.strip()[:100], staff.id
    tell(db, appt, "中心取消了预约", f"{when_text(appt.starts_at)} 的预约取消了：{appt.cancel_reason}", ("app", "sms"))
    db.commit()
    return appt


def desk_done(db: Session, staff: Staff, appt_id: int, now: datetime | None = None) -> HealthAppointment:
    now = now or utcnow()
    appt = desk_get(db, appt_id)
    if appt.starts_at > now:
        raise HTTPException(409, "还没到就诊时间")
    step(appt, "done", "clinic")
    appt.handled_by = staff.id
    db.commit()
    return appt


def desk_review(db: Session, appt_id: int, review: str) -> HealthAppointment:
    """医生看了随预约来的摘要，点有用 / 不准，用来看摘要医生认不认可（A5-41）。"""
    appt = desk_get(db, appt_id)
    if not appt.summary:
        raise HTTPException(409, "这个预约没有问诊摘要")
    if review not in ("ok", "bad", ""):
        raise HTTPException(400, "只能选有用或不准")
    appt.summary_review = review
    db.commit()
    return appt


# ---- 家庭医生（A5-40、A5-43）----


def doctor_of_staff(db: Session, staff: Staff) -> HealthDoctor:
    doctor = db.scalar(select(HealthDoctor).where(HealthDoctor.staff_id == staff.id, HealthDoctor.family))
    if doctor is None:
        raise HTTPException(403, "只有签约家庭医生能看签约居民的问诊摘要")
    return doctor


def signed(db: Session, doctor: HealthDoctor) -> list[tuple[HealthSigning, Resident]]:
    rows = db.execute(
        select(HealthSigning, Resident)
        .join(Resident, Resident.id == HealthSigning.resident_id)
        .where(HealthSigning.doctor_id == doctor.id)
        .order_by(HealthSigning.id)
    ).all()
    return [(s, r) for s, r in rows]


def shared_chats(db: Session, doctor: HealthDoctor) -> list[HealthChat]:
    """签约居民打开了授权、有摘要的问诊。没签约的、没授权的一律看不到。"""
    ids = [r.id for _, r in signed(db, doctor)]
    return list(
        db.scalars(
            select(HealthChat)
            .where(HealthChat.resident_id.in_(ids), HealthChat.shared, HealthChat.summary.is_not(None))
            .order_by(HealthChat.updated_at.desc())
        ).all()
    )


def refer(db: Session, me: Resident, question: str, summary: dict | None, chat_id: int | None = None) -> HealthReferral:
    """转家庭医生（A5-43）：AI 拿不准时居民点了「请家庭医生看看」。"""
    doctor = family_doctor(db, me)
    if doctor is None:
        raise HTTPException(409, "您还没有签约家庭医生，可以约本中心全科医生当面看")
    if chat_id and summary is None:
        summary = own_chat(db, me, chat_id).summary
    question = question.strip()
    if not question:
        raise HTTPException(400, "说说想请医生看什么")
    row = HealthReferral(
        resident_id=me.id, doctor_id=doctor.id, question=question[:500], summary=check_summary(summary)
    )
    db.add(row)
    db.commit()
    return row


def referrals_of(db: Session, me: Resident) -> list[HealthReferral]:
    return list(
        db.scalars(
            select(HealthReferral).where(HealthReferral.resident_id == me.id).order_by(HealthReferral.id.desc())
        ).all()
    )


def doctor_referrals(db: Session, doctor: HealthDoctor) -> list[HealthReferral]:
    return list(
        db.scalars(
            select(HealthReferral).where(HealthReferral.doctor_id == doctor.id).order_by(HealthReferral.id.desc())
        ).all()
    )


def reply_referral(db: Session, doctor: HealthDoctor, referral_id: int, text: str) -> HealthReferral:
    row = db.get(HealthReferral, referral_id)
    if row is None or row.doctor_id != doctor.id:
        raise HTTPException(404, "没有这条请求")
    text = text.strip()
    if not text or len(text) > rules.REPLY_MAX:
        raise HTTPException(400, f"回复写 1～{rules.REPLY_MAX} 个字")
    row.reply, row.status, row.replied_at = text, "replied", utcnow()
    resident = db.get(Resident, row.resident_id)
    notify.send(db, biz=BIZ, title=f"{doctor.name}医生回复了您", body=text, link=f"{LINK}/records", resident=resident)
    db.commit()
    return row


# ---- 定时任务（A4-44、A4-46）----


@jobs.daily("health.remind", rules.REMIND_AT)
def remind(db: Session, now: datetime) -> int:
    """就诊前一天 18:00 提醒：明天的、已确认或还在等确认的预约，每个只提醒一次。
    还没有公众号关注数据（D-122），先发站内信和短信。"""
    tomorrow = cn_date(now) + timedelta(days=1)
    rows = db.scalars(
        select(HealthAppointment).where(
            HealthAppointment.status.in_(("pending", "confirmed")),
            HealthAppointment.starts_at >= cn_day_start(tomorrow),
            HealthAppointment.starts_at < cn_day_start(tomorrow + timedelta(days=1)),
            HealthAppointment.reminded_at.is_(None),
        )
    ).all()
    for appt in rows:
        doctor = db.get(HealthDoctor, appt.doctor_id)
        wait = "" if appt.status == "confirmed" else "（中心还在确认，确认后会再告诉您）"
        tell(
            db,
            appt,
            "明天要去看病",
            f"{when_text(appt.starts_at)} {doctor.dept} {doctor.name}医生，记得带医保卡和常吃的药{wait}",
            channels=("app", "sms"),
        )
        appt.reminded_at = now
    db.commit()
    return len(rows)


@jobs.daily("health.purge", rules.PURGE_AT)
def purge(db: Session, now: datetime) -> int:
    """问诊对话保存 30 天后删掉，摘要一起删（A4-46）。随预约交的摘要在预约单上，不删。"""
    cutoff = now - timedelta(days=rules.RETENTION_DAYS)
    n = db.scalar(select(func.count()).select_from(HealthChat).where(HealthChat.created_at <= cutoff)) or 0
    db.execute(delete(HealthChat).where(HealthChat.created_at <= cutoff))
    db.execute(delete(HealthSos).where(HealthSos.created_at <= cutoff))
    db.commit()
    return n
