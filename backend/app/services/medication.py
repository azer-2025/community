"""AI 用药提醒（A2-49～A2-52，规则见 docs/rules/medication.md，范围见 D-108）。

拍药盒加药：申请直传表单（POST /api/medication/uploads）→ 浏览器把 1～2 张照片直传到存储 → 识别
（`scan`：千问看图模型认药名、规格、用法用量，存成一条识别记录，照片随即删掉）→ 居民核对、改好后确认
（`confirm`：建药和提醒计划，按「吃多久」定疗程结束日）。识别结果只是草稿，没确认的不建药、不建提醒。
确认前用 `clashes_for` 和在吃的药对配伍知识（app/agent/medication.py），对上的提示先问医生或药师，不拦着加。

谁能看、能帮着改（`patient_of`）：本人、同户成员（D-109）、老人档案里的授权家属（D-208）；别人和不存在一样 404。

识别准不准用 agents/evals/medication/ 的 20 盒照片测，在 backend 下（要 DASHSCOPE_API_KEY，数据库先迁移）：

    python -m app.services.medication boxes --out ../agents/evals/reports/medication-boxes.md

到点提醒（A4-36～A4-38，定时任务 `medication.remind` 每分钟一次）：到点建服药记录、发公众号消息和站内信 →
30 分钟没点「已经吃了」打电话到本人手机（22:00～7:00 不打）→ 按 1 记吃了，按 2 或没接 10 分钟后再打，最多 2 次 →
到点 2 小时还没记就记「没吃」，连着 2 次没吃告诉家属。电话里怎么称呼、怎么念见 `voice_script`（A5-37）。
续药（A5-38，`medication.refill` 每天 10:00）：按一盒多少、每天吃的量算还能吃几天，快吃完了提醒一次。
管家对话里说要加药（A4-39，D-121）：`draft` 记成一条待核对的草稿（识别记录 source=chat），本人在页面核对确认才生效。
"""

import argparse
import calendar
import json
import math
import re
import tempfile
import tomllib
import unicodedata
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..agent import medication as interactions
from ..ai import vision
from ..ai.client import AiError
from ..config import AGENTS_DIR
from ..models.houses import Resident
from ..models.medication import (
    MISSED,
    PENDING,
    TAKEN,
    Medication,
    MedicationCall,
    MedicationConsent,
    MedicationDose,
    MedicationPlan,
    MedicationProfile,
    MedicationScan,
)
from ..models.storage import StoredFile
from ..rules import medication as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_date, cn_day_start, cn_iso, cn_today, utcnow
from . import elders, household, jobs, notify
from . import storage as uploads

SERVICE = "medication"
BUCKET = BUCKETS[SERVICE]
BOXES_DIR = AGENTS_DIR / "evals" / "medication"


def uploader_of(resident: Resident) -> str:
    return f"resident:{resident.id}"


# ---- 同意与谁能帮着加药 ----


def consented(db: Session, resident: Resident) -> bool:
    row = db.scalar(select(MedicationConsent).where(MedicationConsent.resident_id == resident.id))
    return bool(row and row.version == rules.CONSENT_VERSION)


def agree(db: Session, me: Resident) -> None:
    """本人同意（家属替不了，接口只认令牌里的本人）。同意过旧版本的更新成新版本。"""
    row = db.scalar(select(MedicationConsent).where(MedicationConsent.resident_id == me.id))
    if row is None:
        db.add(MedicationConsent(resident_id=me.id, version=rules.CONSENT_VERSION))
    else:
        row.version, row.agreed_at = rules.CONSENT_VERSION, utcnow()
    db.commit()


def can_see(db: Session, me: Resident, patient: Resident) -> bool:
    """me 能不能看、帮着改 patient 的用药：本人、同户成员（D-109）、老人档案里的授权家属（D-208）。"""
    if patient.id == me.id or any(r.id == patient.id for r in household.members(db, me)):
        return True
    return elders.is_authorized_family(db, patient.id, me.id)


def patient_of(db: Session, me: Resident, resident_id: int | None) -> Resident:
    """给谁加药、看谁的药：不填是自己；别人要是同户成员或授权家属，否则和不存在一样 404。还要那个人自己同意过。"""
    patient = me if resident_id is None else db.get(Resident, resident_id)
    if patient is None or not can_see(db, me, patient):
        raise HTTPException(404, "没有这位居民")
    if not consented(db, patient):
        who = "您" if patient.id == me.id else patient.name
        hint = "" if patient.id == me.id else f"，要{patient.name}本人在自己手机上打开用药提醒点一次同意"
        raise HTTPException(403, f"{who}还没同意使用用药提醒{hint}")
    return patient


def people(db: Session, me: Resident) -> list[tuple[Resident, str]]:
    """能看、能帮着加药的人和关系：自己、同户成员、我是授权家属的老人（D-208），按这个先后。"""
    found = [(r, "me" if r.id == me.id else "household") for r in household.members(db, me)]
    seen = {r.id for r, _ in found}
    found += [(r, "authorized") for r in elders.authorized_elders(db, me.id) if r.id not in seen]
    return found


def viewers(db: Session, patient: Resident) -> list[dict]:
    """谁能看这位居民的用药：同户成员（不用另外授权）和老人档案里的授权家属（签了授权书才算）。
    家属联系人要用登记的手机号在居民端绑定过（bound）才真能看到。"""
    rows = [
        {"name": r.name, "relation": r.relation, "kind": "household", "bound": True}
        for r in household.members(db, patient)
        if r.id != patient.id
    ]
    elder = elders.elder_of(db, patient.id)
    if elder is not None and elder.consent_at is not None:
        phones = {c.phone for c in elder.contacts}
        bound = set(db.scalars(select(Resident.phone).where(Resident.phone.in_(phones), Resident.activated)))
        rows += [
            {"name": c.name, "relation": c.relation, "kind": "authorized", "bound": c.phone in bound}
            for c in elder.contacts
        ]
    return rows


# ---- 识别（A2-50）----

RECOGNIZE_PROMPT = """这是居民用手机拍的药盒、药瓶、药袋或说明书。把上面印的药品信息认出来，只输出一个 JSON 对象，不要任何别的文字：
{"readable": true, "name": "药品通用名", "spec": "规格", "route": "用法途径",
 "usages": [{"who": "适用人群或情况", "dose_min": 1, "dose_max": 1, "unit": "片", "times_min": 2, "times_max": 2, "timing": "什么时候吃"}],
 "as_needed": false, "see_leaflet": false, "usage_text": "【用法用量】后面的原文"}

要求：
- 只写照片上印着的，不要凭药名去补你知道的用法，也不要推算、换算。
- name 写药品通用名（印得最大的那个药名，含括号里的 (Ⅱ) 这类），不要厂家、不要「说明书」三个字。
- spec 照印的写，如 10mg×30片、0.25g×48片、5ml:24.4mg、100ml、3g。
- route 写口服、外用、滴眼、舌下含服、开水冲服这类；没写就写空字符串。
- usages 每种用法一项：写了几种（成人和儿童、预防和治疗）就列几项，who 写原文里的人群或情况，只有一种用法时 who 写空字符串。
  dose_min / dose_max 是每次多少（「一次1～2片」写 1 和 2，「一次半片」写 0.5，只写「一次1片」两个都写 1）；
  unit 是每次用量的单位，照印的写（片、粒、袋、ml、滴、mg……）；没写每次多少（如「取适量」）dose 和 unit 都写 null。
  times_min / times_max 是一天几次（「一日2～3次」写 2 和 3，「一日1次」两个都写 1）；没写一天几次写 null。
  timing 写原文里吃药的时间要求，如「饭前」「餐中或餐后」「晚上睡前」「晨起空腹」，没有写空字符串。
- as_needed：写了「必要时」「需要时」才用的写 true。
- see_leaflet：用法用量只写了「详见说明书」「遵医嘱」，没写具体怎么吃的写 true，这时 usages 写空列表。
- 看不出是药品、或者字糊得认不出药名的，readable 写 false，其他字段照能认出的写。
- 看不清的字写成 □，不要猜。"""


class RecognizeError(RuntimeError):
    """模型回的不是要的格式。"""


@dataclass
class Usage:
    who: str = ""
    dose_min: float | None = None
    dose_max: float | None = None
    unit: str = ""
    times_min: int | None = None
    times_max: int | None = None
    timing: str = ""


@dataclass
class Recognized:
    readable: bool
    name: str
    spec: str = ""
    route: str = ""
    usages: list[Usage] = field(default_factory=list)
    as_needed: bool = False
    see_leaflet: bool = False
    usage_text: str = ""


def _number(value: object) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError) as e:
        raise RecognizeError(f"用量不是数字：{value!r}") from e


def _int(value: object) -> int | None:
    number = _number(value)
    return None if number is None else int(number)


def parse(text: str) -> Recognized:
    """模型回复 → Recognized。模型有时会套一层 ```json 代码块。"""
    match = re.search(r"\{.*\}", text, re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict) or not isinstance(data.get("usages", []), list):
        raise RecognizeError(f"识别结果不是要的格式：{text[:200]}")
    usages = [
        Usage(
            who=str(u.get("who") or "").strip(),
            dose_min=_number(u.get("dose_min")),
            dose_max=_number(u.get("dose_max")),
            unit=str(u.get("unit") or "").strip(),
            times_min=_int(u.get("times_min")),
            times_max=_int(u.get("times_max")),
            timing=str(u.get("timing") or "").strip(),
        )
        for u in data.get("usages") or []
        if isinstance(u, dict)
    ]
    name = str(data.get("name") or "").strip()
    return Recognized(
        readable=bool(data.get("readable", True)) and bool(name),
        name=name,
        spec=str(data.get("spec") or "").strip(),
        route=str(data.get("route") or "").strip(),
        usages=usages,
        as_needed=bool(data.get("as_needed")),
        see_leaflet=bool(data.get("see_leaflet")),
        usage_text=str(data.get("usage_text") or "").strip(),
    )


def recognize(http: httpx.Client, db: Session, images: list[Path], *, caller: str) -> tuple[Recognized, float]:
    """认 1～2 张照片，返回 (识别结果, 费用)。两张时一起交给模型（药盒正面加用法那面）。模型接口出错时 AiError 原样抛出。"""
    if len(images) == 1:
        result = vision.describe(http, db, images[0], RECOGNIZE_PROMPT, caller=caller)
    else:
        result = vision.describe_many(http, db, images, RECOGNIZE_PROMPT, caller=caller)
    return parse(result.text), result.cost_yuan


def scan(http: httpx.Client, db: Session, me: Resident, patient: Resident, file_ids: list[int]) -> MedicationScan:
    """核对传上来的照片 → 识别 → 存识别记录 → 把照片从存储删掉（D-108：照片识别完就删）。"""
    if not 1 <= len(file_ids) <= rules.SCAN_PHOTOS_MAX:
        raise HTTPException(400, f"拍 1～{rules.SCAN_PHOTOS_MAX} 张：药盒正面一张、写着用法用量的那面一张")
    files = [uploads.finish_upload(db, i, uploader_of(me), SERVICE) for i in dict.fromkeys(file_ids)]
    try:
        with tempfile.TemporaryDirectory(prefix="medication-") as tmp:
            paths = []
            for n, f in enumerate(files):
                path = Path(tmp) / f"photo{n}.{f.key.rsplit('.', 1)[-1]}"
                storage.download(BUCKET, f.key, path)
                paths.append(path)
            try:
                recognized, cost = recognize(http, db, paths, caller="medication-scan")
            except AiError as e:
                raise HTTPException(502, "识别服务暂时连不上，请稍后再试，或者手动填写") from e
            except RecognizeError as e:
                raise HTTPException(502, "这次没认出来，请重拍一张清楚的，或者手动填写") from e
    finally:
        for f in files:
            storage.delete(BUCKET, f.key)
            db.delete(db.get(StoredFile, f.id))
        db.commit()
    row = MedicationScan(resident_id=patient.id, scanned_by=me.id, result=asdict(recognized), cost_yuan=cost)
    db.add(row)
    db.commit()
    return row


# ---- 确认（A2-51）----


@dataclass
class Confirmed:
    """居民核对后提交的用法。dose 是一个数（range 的居民自己定），times 不传按规则排默认时间。
    course 是吃多久（rules.COURSES），选「吃到某一天」时 end_date 是那一天。"""

    name: str
    spec: str = ""
    route: str = ""
    dose: float | None = None
    dose_unit: str = ""
    times_per_day: int | None = None
    timing: str = ""
    as_needed: bool = False
    note: str = ""
    times: list[str] | None = None
    course: str = "long"
    end_date: date | None = None


TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def check_times(times: list[str], times_per_day: int) -> list[str]:
    """居民填的提醒时间：格式对、个数和一天几次一样，去重排好。"""
    bad = [t for t in times if not TIME.match(t)]
    if bad:
        raise HTTPException(400, f"提醒时间要写成 08:00 这样：{bad[0]}")
    times = sorted(set(times))
    if len(times) != times_per_day:
        raise HTTPException(400, f"一天 {times_per_day} 次，提醒时间要填 {times_per_day} 个")
    return times


def plan_times(c: Confirmed) -> list[str]:
    """提醒时间：居民填了用居民的（去重排好），没填按一天几次排默认时间；一天一次睡前吃的用睡前时间。"""
    if c.times:
        return check_times(c.times, c.times_per_day)
    if c.times_per_day == 1 and c.timing == "bedtime":
        return [rules.BEDTIME]
    return list(rules.DEFAULT_TIMES[c.times_per_day])


# 一盒有多少：「0.5mg×20片」的 20 片；没有乘号的整瓶「100ml」就是 100 ml
BOX_COUNT = re.compile(r"[×xX*]\s*(\d+(?:\.\d+)?)\s*(\S+)$")
BOX_WHOLE = re.compile(r"^(\d+(?:\.\d+)?)\s*(\S+)$")


def box_amount(spec: str) -> tuple[float, str] | None:
    """规格里一盒的总量和单位，看不出来返回 None。"""
    spec = "".join(unicodedata.normalize("NFKC", spec).split())
    m = BOX_COUNT.search(spec) or BOX_WHOLE.match(spec)
    return (float(m.group(1)), m.group(2)) if m else None


def end_of_course(c: Confirmed, start: date) -> date | None:
    """疗程结束日（规则「吃多久」）：一直吃没有；吃完这盒按规格和每天吃的量算；吃到某一天就是那天。"""
    if c.as_needed or c.course == "long":
        return None
    if c.course == "date":
        if c.end_date is None:
            raise HTTPException(400, "选了「吃到某一天」，请选是哪一天")
        if not start <= c.end_date <= start + timedelta(days=rules.COURSE_DAYS_MAX):
            raise HTTPException(400, f"吃到哪一天要选今天到 {rules.COURSE_DAYS_MAX} 天以内")
        return c.end_date
    amount = box_amount(c.spec)
    if amount is None or c.dose is None or amount[1] != c.dose_unit:
        raise HTTPException(400, "从规格里算不出一盒能吃几天，请选「吃到某一天」")
    days = math.ceil(amount[0] / (c.dose * c.times_per_day))
    return start + timedelta(days=days - 1)


def check(c: Confirmed) -> Confirmed:
    """核对提交的用法；不对的给一句能看懂的话。"""
    c.name = c.name.strip()
    if not c.name:
        raise HTTPException(400, "药名不能为空")
    if len(c.name) > rules.NAME_MAX:
        raise HTTPException(400, f"药名不超过 {rules.NAME_MAX} 个字")
    if c.dose is not None and c.dose <= 0:
        raise HTTPException(400, "每次用量要大于 0")
    if c.dose is not None and c.dose_unit not in rules.DOSE_UNITS:
        raise HTTPException(400, f"用量单位选{'、'.join(rules.DOSE_UNITS)}中的一个")
    if c.timing not in rules.TIMINGS:
        raise HTTPException(400, "什么时候吃选不限、饭前、随餐、饭后、空腹、睡前中的一个")
    if c.course not in rules.COURSES:
        raise HTTPException(400, f"吃多久选{'、'.join(rules.COURSES.values())}中的一个")
    if c.as_needed:
        c.times_per_day, c.times = None, None  # 必要时吃的不建定时提醒
    elif c.times_per_day is None or not 1 <= c.times_per_day <= rules.TIMES_PER_DAY_MAX:
        raise HTTPException(400, f"一天几次填 1～{rules.TIMES_PER_DAY_MAX}；不是定时吃的选「必要时吃」")
    return c


def confirm(db: Session, me: Resident, patient: Resident, c: Confirmed, scan_id: int | None) -> Medication:
    """居民确认：建药和提醒计划。从识别来的记下是哪次识别，同一次识别只能确认一次。"""
    c = check(c)
    times = [] if c.as_needed else plan_times(c)
    start = cn_today()
    end = end_of_course(c, start)
    row = None
    if scan_id is not None:
        row = db.get(MedicationScan, scan_id)
        if row is None or row.resident_id != patient.id:
            raise HTTPException(404, "没有这次识别")
        if row.medication_id is not None:
            raise HTTPException(400, "这次识别的药已经加过了")
    med = Medication(
        resident_id=patient.id,
        name=c.name,
        spec=c.spec.strip(),
        route=c.route.strip(),
        dose=c.dose,
        dose_unit=c.dose_unit if c.dose is not None else "",
        times_per_day=c.times_per_day,
        timing=c.timing,
        as_needed=c.as_needed,
        note=c.note.strip(),
        scan_id=scan_id,
        created_by=me.id,
        start_date=start,
        end_date=end,
    )
    db.add(med)
    db.flush()
    db.add_all(MedicationPlan(medication_id=med.id, at=t, dose=c.dose) for t in times)
    if row is not None:
        row.medication_id = med.id
    db.commit()
    return med


def medication_of(db: Session, me: Resident, med_id: int) -> Medication:
    """按编号取一种药，看不了的和不存在一样 404。"""
    med = db.get(Medication, med_id)
    if med is None or not can_see(db, me, db.get(Resident, med.resident_id)):
        raise HTTPException(404, "没有这个药")
    patient_of(db, me, med.resident_id)  # 吃药的人还要同意过
    return med


def set_times(db: Session, me: Resident, med_id: int, times: list[str]) -> Medication:
    """改提醒时间：旧的停掉（服药记录还连着），按新的建。必要时吃的、停了的不能改。"""
    med = medication_of(db, me, med_id)
    if med.stopped_at is not None:
        raise HTTPException(400, "这个药已经停用了")
    if med.as_needed:
        raise HTTPException(400, "必要时吃的药不定时提醒")
    times = check_times(times, med.times_per_day)
    for p in plans_of(db, med):
        p.active = False
    db.add_all(MedicationPlan(medication_id=med.id, at=t, dose=med.dose) for t in times)
    db.commit()
    return med


def stop(db: Session, me: Resident, med_id: int) -> Medication:
    """停用：不再提醒，以前的记录留着。"""
    med = medication_of(db, me, med_id)
    if med.stopped_at is None:
        med.stopped_at = utcnow()
        for p in plans_of(db, med):
            p.active = False
        db.commit()
    return med


def plans_of(db: Session, med: Medication) -> list[MedicationPlan]:
    return list(
        db.scalars(
            select(MedicationPlan)
            .where(MedicationPlan.medication_id == med.id, MedicationPlan.active)
            .order_by(MedicationPlan.at)
        )
    )


def taking(db: Session, patient: Resident, day: date | None = None) -> list[Medication]:
    """这一天在吃的药：没停、已经开始、没过疗程结束日，新加的在前。"""
    day = day or cn_today()
    return list(
        db.scalars(
            select(Medication)
            .where(
                Medication.resident_id == patient.id,
                Medication.stopped_at.is_(None),
                Medication.start_date <= day,
                (Medication.end_date.is_(None)) | (Medication.end_date >= day),
            )
            .order_by(Medication.id.desc())
        )
    )


def medications(
    db: Session, patient: Resident, day: date | None = None
) -> list[tuple[Medication, list[MedicationPlan]]]:
    """在吃的药（这一天还在疗程里、没停的，默认今天），新加的在前，带提醒计划。"""
    meds = taking(db, patient, day)
    plans = db.scalars(
        select(MedicationPlan)
        .where(MedicationPlan.medication_id.in_([m.id for m in meds]), MedicationPlan.active)
        .order_by(MedicationPlan.at)
    ).all()
    return [(m, [p for p in plans if p.medication_id == m.id]) for m in meds]


def clashes_for(db: Session, patient: Resident, name: str, route: str = "") -> list[interactions.Clash]:
    """新药和这位居民在吃的药（含必要时吃的）对配伍知识（A3-39）。"""
    return interactions.clashes(name, route, [(m.name, m.route) for m in taking(db, patient)])


def due_at(day: date, at: str) -> datetime:
    """北京时间某天的 HH:MM → 库里的 UTC。"""
    hour, minute = map(int, at.split(":"))
    return cn_day_start(day) + timedelta(hours=hour, minutes=minute)


def slot_state(statuses: list[str], reminded: bool, calls: int) -> str:
    """一个提醒时间的状态（居民端「今天的安排」）：taken 已吃、missed 没吃、called 打过电话、reminded 发过消息、pending 还没提醒。
    几样药一起吃，都记了吃了才算吃了，有一样没吃就是没吃。"""
    if statuses and all(s == TAKEN for s in statuses):
        return "taken"
    if MISSED in statuses:
        return "missed"
    if calls:
        return "called"
    return "reminded" if reminded else "pending"


def today(db: Session, patient: Resident, now: datetime | None = None) -> dict:
    """今天的服药安排：按提醒时刻分组，每组的药、吃没吃、提醒到哪一步（发了消息、打了几次电话），
    加上最近连着几次没吃（家属看到要提示）和快吃完要续的药。"""
    now = now or utcnow()
    day = cn_date(now)
    slots: dict[str, list[tuple[Medication, MedicationPlan]]] = {}
    meds = medications(db, patient, day)
    for med, plans in meds:
        for p in plans:
            slots.setdefault(p.at, []).append((med, p))
    doses = db.scalars(
        select(MedicationDose).where(
            MedicationDose.resident_id == patient.id,
            MedicationDose.due_at >= cn_day_start(day),
            MedicationDose.due_at < cn_day_start(day + timedelta(days=1)),
        )
    ).all()
    status = {(d.medication_id, d.due_at): d for d in doses}
    calls = db.scalars(
        select(MedicationCall).where(
            MedicationCall.resident_id == patient.id,
            MedicationCall.due_at >= cn_day_start(day),
            MedicationCall.due_at < cn_day_start(day + timedelta(days=1)),
        )
    ).all()
    out = []
    for at in sorted(slots):
        due = due_at(day, at)
        items, found = [], []
        for med, p in slots[at]:
            d = status.get((med.id, due))
            if d is not None:
                found.append(d)
            items.append(
                {
                    "medication_id": med.id,
                    "name": med.name,
                    "dose": p.dose,
                    "dose_unit": med.dose_unit,
                    "timing": med.timing,
                    "status": d.status if d else PENDING,
                }
            )
        slot_calls = [c for c in calls if c.due_at == due]
        taken = [d for d in found if d.status == TAKEN and d.recorded_at]
        out.append(
            {
                "at": at,
                "state": slot_state([i["status"] for i in items], any(d.reminded_at for d in found), len(slot_calls)),
                "calls": len(slot_calls),
                "reminded_at": cn_iso(min((d.reminded_at for d in found if d.reminded_at), default=None)),
                "taken_at": cn_iso(max((d.recorded_at for d in taken), default=None)),
                "method": taken[-1].method if taken else "",
                "items": items,
            }
        )
    refills = []
    for med, _ in meds:
        left = needs_refill(med, day)
        if left is not None:
            refills.append({"medication_id": med.id, "name": med.name, "days_left": left})
    return {"date": day.isoformat(), "slots": out, "missed_streak": missed_streak(db, patient.id), "refills": refills}


def month_calendar(db: Session, patient: Resident, year: int, month: int, now: datetime | None = None) -> dict:
    """按自然月汇总每日服药记录、计划与关键节点（用于 3D 活页台历视图）。"""
    now = now or utcnow()
    today_date = cn_date(now)
    days_in_month = calendar.monthrange(year, month)[1]
    first_day = date(year, month, 1)
    next_month = date(year + (month == 12), 1 if month == 12 else month + 1, 1)

    doses = db.scalars(
        select(MedicationDose).where(
            MedicationDose.resident_id == patient.id,
            MedicationDose.due_at >= cn_day_start(first_day),
            MedicationDose.due_at < cn_day_start(next_month),
        )
    ).all()
    by_day: dict[date, list[MedicationDose]] = {}
    for d in doses:
        by_day.setdefault(cn_date(d.due_at), []).append(d)

    all_meds = list(
        db.scalars(
            select(Medication)
            .where(Medication.resident_id == patient.id, Medication.stopped_at.is_(None))
            .order_by(Medication.id)
        )
    )
    med_plans = [(m, plans_of(db, m)) for m in all_meds]
    med_by_id = {m.id: m for m in all_meds}

    refill_dates: dict[date, list[Medication]] = {}
    for m, _ in med_plans:
        sup = supply(m, today_date)
        if sup is not None:
            _, days_left = sup
            if days_left >= 0:
                refill_day = today_date + timedelta(days=days_left)
                if first_day <= refill_day < next_month:
                    refill_dates.setdefault(refill_day, []).append(m)

    day_items: list[dict] = []
    remaining_doses = 0
    taken_doses = 0
    planned_doses = 0

    for offset in range(days_in_month):
        d = first_day + timedelta(days=offset)
        day_doses = by_day.get(d, [])
        active_today = [
            (m, ps) for m, ps in med_plans if ps and m.start_date <= d and (m.end_date is None or m.end_date >= d)
        ]
        scheduled_total = sum(len(ps) for _, ps in active_today)
        taken_cnt = sum(1 for row in day_doses if row.status == TAKEN)
        missed_cnt = sum(1 for row in day_doses if row.status == MISSED)
        total_cnt = max(len(day_doses), scheduled_total) if d >= today_date else len(day_doses)

        taken_doses += taken_cnt
        planned_doses += total_cnt
        if d >= today_date:
            remaining_doses += max(0, total_cnt - taken_cnt)

        refills_on_day = refill_dates.get(d, [])
        ends_on_day = [m for m, _ in med_plans if m.end_date == d]
        starts_on_day = [m for m, _ in med_plans if m.start_date == d]

        marker = ""
        if refills_on_day:
            marker = "refill"
        elif ends_on_day:
            marker = "course_end"
        elif starts_on_day:
            marker = "course_start"
        elif total_cnt > 0 and taken_cnt >= total_cnt:
            marker = "taken"
        elif missed_cnt > 0:
            marker = "missed"
        elif total_cnt > 0 and today_date <= d <= today_date + timedelta(days=6):
            marker = "due"

        if total_cnt > 0 or marker:
            seen_ids: list[int] = []
            for m in refills_on_day + ends_on_day + starts_on_day:
                if m.id not in seen_ids:
                    seen_ids.append(m.id)
            for row in day_doses:
                if row.medication_id not in seen_ids:
                    seen_ids.append(row.medication_id)
            for m, _ in active_today:
                if m.id not in seen_ids:
                    seen_ids.append(m.id)
            med_briefs = []
            for mid in seen_ids[:3]:
                m = med_by_id.get(mid)
                if m is not None:
                    med_briefs.append({"id": m.id, "name": m.name, "route": m.route})
            day_items.append(
                {
                    "date": d.isoformat(),
                    "day": d.day,
                    "taken": taken_cnt,
                    "missed": missed_cnt,
                    "total": total_cnt,
                    "marker": marker,
                    "meds": med_briefs,
                }
            )

    return {
        "year": year,
        "month": month,
        "today": today_date.isoformat(),
        "is_current_month": year == today_date.year and month == today_date.month,
        "remaining_doses": remaining_doses,
        "taken_doses": taken_doses,
        "planned_doses": planned_doses,
        "days": day_items,
    }


def history(db: Session, med: Medication, days: int = 7) -> list[MedicationDose]:
    """这个药最近几天的服药记录，按时间先后。"""
    since = cn_day_start(cn_today() - timedelta(days=days - 1))
    return list(
        db.scalars(
            select(MedicationDose)
            .where(MedicationDose.medication_id == med.id, MedicationDose.due_at >= since)
            .order_by(MedicationDose.due_at)
        )
    )


# ---- 电话里的称呼和念法（A5-37）----

COMPOUND_SURNAMES = (
    "欧阳", "司马", "诸葛", "上官", "东方", "皇甫", "尉迟", "公孙", "慕容", "令狐", "长孙", "宇文", "夏侯", "端木", "南宫", "独孤",
)  # fmt: skip
CN_DIGITS = "零一二三四五六七八九"
HALF_UNITS = ("片", "粒", "袋", "支", "贴")  # 能说「半片」「一袋半」的；毫升、克这些念小数


def surname(name: str) -> str:
    name = name.strip()
    return name[:2] if name[:2] in COMPOUND_SURNAMES else name[:1]


def call_name(name: str, gender: str, age: int | None, custom: str = "") -> str:
    """电话和消息里怎么称呼（规则「电话里的称呼」）：自己填了用填的；知道性别按年龄叫「王奶奶」「张阿姨」；不知道性别叫全名。"""
    if custom.strip():
        return custom.strip()
    if gender not in ("female", "male"):
        return name.strip()
    age = rules.CALL_NAME_UNKNOWN_AGE if age is None else age
    for least, female, male in rules.CALL_NAMES:
        if age >= least:
            return surname(name) + (female if gender == "female" else male)
    raise ValueError(f"称呼规则没有覆盖 {age} 岁")


def spoken_int(n: int) -> str:
    """0～99 念成汉字：十二、二十、九十九；更大的照阿拉伯数字（TTS 会念）。"""
    if not 0 <= n < 100:
        return str(n)
    if n < 10:
        return CN_DIGITS[n]
    tens, ones = divmod(n, 10)
    return ("" if tens == 1 else CN_DIGITS[tens]) + "十" + (CN_DIGITS[ones] if ones else "")


def spoken_count(n: int) -> str:
    """量词前的数：2 念「两」（两片、两点）。"""
    return "两" if n == 2 else spoken_int(n)


def spoken_dose(dose: float | None, unit: str) -> str:
    """一片、半片、一片半、两粒、七点五毫升；外用适量的念「适量」。"""
    if dose is None:
        return "适量"
    unit = rules.DOSE_UNIT_SPOKEN.get(unit, unit)
    whole = int(dose)
    frac = round(dose - whole, 3)
    if frac == 0:
        return spoken_count(whole) + unit
    if frac == 0.5 and unit in HALF_UNITS:
        return f"半{unit}" if whole == 0 else f"{spoken_count(whole)}{unit}半"
    decimals = f"{dose:g}".split(".")[1]
    return f"{spoken_int(whole)}点{''.join(CN_DIGITS[int(c)] for c in decimals)}{unit}"


def spoken_time(at: str) -> str:
    """08:00 → 早上八点，12:30 → 中午十二点半，20:05 → 晚上八点零五分。"""
    hour, minute = map(int, at.split(":"))
    period = (
        "夜里" if hour < 5 else "早上" if hour < 9 else "上午" if hour < 12 else "中午" if hour < 13 else "下午"
        if hour < 18 else "晚上"
    )  # fmt: skip
    h12 = hour if hour <= 12 else hour - 12
    h12 = 12 if h12 == 0 else h12
    tail = "" if minute == 0 else "半" if minute == 30 else f"{'零' if minute < 10 else ''}{spoken_int(minute)}分"
    return f"{period}{spoken_count(h12)}点{tail}"


@dataclass
class SlotItem:
    name: str
    dose: float | None
    dose_unit: str
    timing: str


def voice_script(call: str, at: str, items: list[SlotItem]) -> str:
    """提醒电话里念的话（规则「电话里的念法」）：句子短，先叫人，再说几点、吃什么、吃多少，最后说按键。"""
    lines = [f"{call}，您好。", "我是社区的用药提醒。", f"现在{spoken_time(at)}了。", "该吃药了。"]
    for it in items:
        lines.append(f"{it.name}，吃{spoken_dose(it.dose, it.dose_unit)}。")
        if it.timing:
            lines.append(f"要{rules.TIMINGS[it.timing]}吃。")
    lines += ["吃好了，请按1。", "等一会儿再吃，请按2。"]
    return "".join(lines)


def dose_text(dose: float | None, unit: str) -> str:
    return "适量" if dose is None else f"{dose:g}{unit}"


def message_text(call: str, at: str, items: list[SlotItem]) -> str:
    """到点的公众号消息、站内信：一句话说清几点、哪几样、每样多少。"""
    meds = "；".join(
        f"{it.name} {dose_text(it.dose, it.dose_unit)}{f'（{rules.TIMINGS[it.timing]}）' if it.timing else ''}"
        for it in items
    )
    return (
        f"{call}，{at} 该吃药了：{meds}。吃好了点开记一下，没记的话 {rules.CALL_AFTER_MINUTES} 分钟后会打电话提醒您。"
    )


def profile_of(db: Session, patient: Resident) -> MedicationProfile | None:
    return db.scalar(select(MedicationProfile).where(MedicationProfile.resident_id == patient.id))


def age_of(db: Session, patient: Resident) -> int | None:
    elder = elders.elder_of(db, patient.id)
    return elder.age if elder else None


def call_name_of(db: Session, patient: Resident) -> str:
    p = profile_of(db, patient)
    return call_name(patient.name, p.gender if p else "", age_of(db, patient), p.call_name if p else "")


def voice_out(db: Session, patient: Resident) -> dict:
    """「电话提醒」页：现在怎么称呼、选的性别和自己填的称呼、示例话术、语速。"""
    p = profile_of(db, patient)
    call = call_name_of(db, patient)
    slots: dict[str, list[SlotItem]] = {}
    for med, plans in medications(db, patient):
        for pl in plans:
            slots.setdefault(pl.at, []).append(SlotItem(med.name, pl.dose, med.dose_unit, med.timing))
    at = min(slots, default="08:00")
    sample = slots.get(at) or [SlotItem("降压药", 1, "片", "after_meal")]
    return {
        "gender": p.gender if p else "",
        "custom": p.call_name if p else "",
        "age": age_of(db, patient),
        "call_name": call,
        "phone_tail": patient.phone[-4:],
        "sample": voice_script(call, at, sample),
        "speech_rate": rules.VOICE_SPEECH_RATE,
        "play_count": rules.VOICE_PLAY_COUNT,
        "genders": rules.GENDERS,
    }


def set_voice(db: Session, me: Resident, patient: Resident, gender: str, custom: str) -> None:
    """改电话里的称呼：本人和能帮着改的家人都能改（patient 已经过 patient_of 核对）。"""
    if gender not in rules.GENDERS:
        raise HTTPException(400, "性别选女、男或不说")
    custom = custom.strip()
    if len(custom) > rules.CALL_NAME_MAX:
        raise HTTPException(400, f"称呼不超过 {rules.CALL_NAME_MAX} 个字")
    p = profile_of(db, patient)
    if p is None:
        p = MedicationProfile(resident_id=patient.id)
        db.add(p)
    p.gender, p.call_name, p.updated_at = gender, custom, utcnow()
    if me.id != patient.id:
        notify.send(
            db,
            biz=SERVICE,
            title="家人改了用药提醒的称呼",
            body=f"{me.name}把提醒电话里对您的称呼改成了「{call_name_of(db, patient)}」。",
            link="/s/medication/voice",
            resident=patient,
        )
    db.commit()


# ---- 到点提醒、打电话、记没吃、告诉家属（A4-36～A4-38）----


def _cn_hm(now: datetime) -> str:
    return (now + timedelta(hours=8)).strftime("%H:%M")


def quiet(now: datetime) -> bool:
    """22:00～7:00 只发消息不打电话（北京时间）。"""
    hm = _cn_hm(now)
    return hm >= rules.QUIET_START or hm < rules.QUIET_END


def _consented(db: Session) -> set[int]:
    return set(
        db.scalars(select(MedicationConsent.resident_id).where(MedicationConsent.version == rules.CONSENT_VERSION))
    )


def make_doses(db: Session, now: datetime) -> int:
    """今天已经到点的提醒时间建服药记录（等着吃）。只建计划建好以后的时间，已有的（提前点了吃了的）不重复建。"""
    day = cn_date(now)
    rows = db.execute(
        select(MedicationPlan, Medication)
        .join(Medication, MedicationPlan.medication_id == Medication.id)
        .where(
            MedicationPlan.active,
            Medication.stopped_at.is_(None),
            Medication.as_needed.is_(False),
            Medication.start_date <= day,
            or_(Medication.end_date.is_(None), Medication.end_date >= day),
        )
    ).all()
    agreed = _consented(db)
    start, end = cn_day_start(day), cn_day_start(day + timedelta(days=1))
    have = set(
        db.execute(
            select(MedicationDose.medication_id, MedicationDose.due_at).where(
                MedicationDose.due_at >= start, MedicationDose.due_at < end
            )
        ).all()
    )
    made = 0
    for plan, med in rows:
        due = due_at(day, plan.at)
        if med.resident_id not in agreed or due > now or (med.id, due) in have:
            continue
        if plan.created_at is not None and due < plan.created_at:
            continue
        db.add(MedicationDose(plan_id=plan.id, medication_id=med.id, resident_id=med.resident_id, due_at=due))
        have.add((med.id, due))
        made += 1
    db.flush()
    return made


def _slots(doses: list[MedicationDose]) -> dict[tuple[int, datetime], list[MedicationDose]]:
    """按（人、提醒时间）分组：同一个时间的几样药合成一条消息、一通电话。"""
    out: dict[tuple[int, datetime], list[MedicationDose]] = {}
    for d in doses:
        out.setdefault((d.resident_id, d.due_at), []).append(d)
    return out


def _items(db: Session, doses: list[MedicationDose]) -> list[SlotItem]:
    items = []
    for d in doses:
        med = db.get(Medication, d.medication_id)
        plan = db.get(MedicationPlan, d.plan_id)
        items.append(SlotItem(med.name, plan.dose if plan else med.dose, med.dose_unit, med.timing))
    return items


def _hm(due: datetime) -> str:
    return _cn_hm(due)


def send_reminders(db: Session, now: datetime) -> int:
    """到点发公众号消息和站内信，同一次只发一回；到点超过 REMIND_LATE_MAX 的不补发。"""
    doses = db.scalars(
        select(MedicationDose).where(
            MedicationDose.status == PENDING,
            MedicationDose.reminded_at.is_(None),
            MedicationDose.due_at <= now,
            MedicationDose.due_at > now - timedelta(minutes=rules.REMIND_LATE_MAX_MINUTES),
        )
    ).all()
    sent = 0
    for (resident_id, due), group in _slots(list(doses)).items():
        patient = db.get(Resident, resident_id)
        notify.send(
            db,
            biz=SERVICE,
            title="该吃药了",
            body=message_text(call_name_of(db, patient), _hm(due), _items(db, group)),
            link="/s/medication",
            channels=rules.REMIND_CHANNELS,
            resident=patient,
        )
        for d in group:
            d.reminded_at = now
        sent += 1
    db.flush()
    return sent


def calls_of(db: Session, resident_id: int, due: datetime) -> list[MedicationCall]:
    return list(
        db.scalars(
            select(MedicationCall)
            .where(MedicationCall.resident_id == resident_id, MedicationCall.due_at == due)
            .order_by(MedicationCall.id)
        )
    )


def place_calls(db: Session, now: datetime) -> int:
    """发了消息 30 分钟还没吃的打电话；按 2 或没接 10 分钟后再打，最多 2 次；夜里不打。"""
    if quiet(now):
        return 0
    doses = db.scalars(
        select(MedicationDose).where(
            MedicationDose.status == PENDING,
            MedicationDose.reminded_at.is_not(None),
            MedicationDose.reminded_at <= now - timedelta(minutes=rules.CALL_AFTER_MINUTES),
            MedicationDose.due_at > now - timedelta(minutes=rules.MISSED_AFTER_MINUTES),
        )
    ).all()
    placed = 0
    for (resident_id, due), group in _slots(list(doses)).items():
        calls = calls_of(db, resident_id, due)
        if len(calls) >= rules.CALL_MAX:
            continue
        if calls:
            last = calls[-1]
            if last.key == "1" or now < (last.answered_at or last.called_at) + timedelta(
                minutes=rules.CALL_RETRY_MINUTES
            ):
                continue
        patient = db.get(Resident, resident_id)
        if not patient.phone:
            continue
        script = voice_script(call_name_of(db, patient), _hm(due), _items(db, group))
        notify.send(db, biz=SERVICE, title="用药提醒电话", body=script, channels=("voice",), resident=patient)
        db.add(
            MedicationCall(
                resident_id=resident_id,
                due_at=due,
                phone=patient.phone,
                script=script,
                speech_rate=rules.VOICE_SPEECH_RATE,
                called_at=now,
            )
        )
        placed += 1
    db.flush()
    return placed


def missed_streak(db: Session, resident_id: int) -> int:
    """最近连着几次没吃：按提醒时间从近到远数，一个时间有一样记了没吃就算这次没吃，碰到吃了的停。还没到时候的不算。"""
    doses = db.scalars(
        select(MedicationDose)
        .where(MedicationDose.resident_id == resident_id, MedicationDose.status != PENDING)
        .order_by(MedicationDose.due_at.desc())
        .limit(40)
    ).all()
    streak = 0
    for _, group in _slots(list(doses)).items():  # dict 保持插入顺序：从近到远
        if not any(d.status == MISSED for d in group):
            break
        streak += 1
    return streak


def tell_family(db: Session, patient: Resident, streak: int) -> int:
    """连着没吃告诉家属（D-108）：老人档案里登记的家属联系人，绑定过的发站内信和公众号消息，没绑定的发短信；
    没登记家属联系人的发给同户成员。返回发了几个人。"""
    title = f"{patient.name}连着 {streak} 次没吃药"
    body = (
        f"{patient.name}最近连着 {streak} 次到点提醒吃药，都没记吃了。方便的话打个电话问问，"
        "也可能是吃了忘了记。这条只告诉家人，不会通知物业。"
    )
    link = f"/s/medication?p={patient.id}"
    contacts = elders.family_contacts(db, patient.id)
    told = 0
    if contacts:
        for c in contacts:
            r = db.scalars(
                select(Resident).where(Resident.phone == c.phone, Resident.activated).order_by(Resident.id)
            ).first()
            if r is not None and r.id != patient.id:
                can = can_see(db, r, patient)
                notify.send(
                    db,
                    biz=SERVICE,
                    title=title,
                    body=body,
                    link=link if can else "",
                    channels=rules.FAMILY_CHANNELS,
                    resident=r,
                )
            else:
                notify.send(
                    db, biz=SERVICE, title=title, body=body, channels=rules.FAMILY_UNBOUND_CHANNELS, phone=c.phone
                )
            told += 1
        return told
    for r in household.members(db, patient):
        if r.id != patient.id:
            notify.send(db, biz=SERVICE, title=title, body=body, link=link, channels=rules.FAMILY_CHANNELS, resident=r)
            told += 1
    return told


def close_missed(db: Session, now: datetime) -> tuple[int, int]:
    """到点 2 小时还没记吃了的记「没吃」；这次记完刚好凑够连着 2 次的告诉家属。返回（记了几条、告诉了几个人）。"""
    doses = db.scalars(
        select(MedicationDose).where(
            MedicationDose.status == PENDING,
            MedicationDose.due_at <= now - timedelta(minutes=rules.MISSED_AFTER_MINUTES),
        )
    ).all()
    new_slots: dict[int, set[datetime]] = {}
    for d in doses:
        d.status, d.recorded_at = MISSED, now
        new_slots.setdefault(d.resident_id, set()).add(d.due_at)
    db.flush()
    told = 0
    for resident_id, slots in new_slots.items():
        streak = missed_streak(db, resident_id)
        if streak >= rules.MISSED_STREAK > streak - len(slots):
            told += tell_family(db, db.get(Resident, resident_id), streak)
    return len(doses), told


@jobs.every("medication.remind", minutes=1)
def remind(db: Session, now: datetime) -> int | str:
    """用药到点提醒：建服药记录、发消息、没吃打电话、过时记没吃并告诉家属（A4-36～A4-38）。"""
    made = make_doses(db, now)
    sent = send_reminders(db, now)
    called = place_calls(db, now)
    missed, told = close_missed(db, now)
    if not (made or sent or called or missed):
        return 0
    return f"到点 {made} 条，发消息 {sent} 次，打电话 {called} 通，记没吃 {missed} 条，告诉家属 {told} 人"


# ---- 服药打卡（A4-37）----


def _mark_taken(d: MedicationDose, by: int, method: str, now: datetime) -> bool:
    if d.status == TAKEN:
        return False
    d.status, d.recorded_at, d.recorded_by, d.method = TAKEN, now, by, method
    return True


def take(db: Session, me: Resident, patient: Resident, at: str, now: datetime | None = None) -> int:
    """在用药页点「已经吃了」：今天这个时间要吃的几样药一起记上（还没到点也行，记了就不再提醒；记成没吃的当天还能改）。
    本人点的记「自己点的」，家人点的记「家人帮着记」。返回新记了几样。"""
    now = now or utcnow()
    if not TIME.match(at):
        raise HTTPException(400, f"时间要写成 08:00 这样：{at}")
    day = cn_date(now)
    due = due_at(day, at)
    slot = [(m, p) for m, plans in medications(db, patient, day) for p in plans if p.at == at]
    if not slot:
        raise HTTPException(404, f"今天 {at} 没有要吃的药")
    have = {
        d.medication_id: d
        for d in db.scalars(
            select(MedicationDose).where(MedicationDose.resident_id == patient.id, MedicationDose.due_at == due)
        )
    }
    method = "button" if me.id == patient.id else "family"
    marked = 0
    for med, plan in slot:
        d = have.get(med.id)
        if d is None:
            d = MedicationDose(plan_id=plan.id, medication_id=med.id, resident_id=patient.id, due_at=due)
            db.add(d)
        marked += _mark_taken(d, me.id, method, now)
    if me.id != patient.id and marked:
        notify.send(
            db,
            biz=SERVICE,
            title="家人帮您记了吃药",
            body=f"{me.name}帮您记上了 {at} 的药已经吃了。",
            link="/s/medication",
            resident=patient,
        )
    db.commit()
    return marked


def call_key(db: Session, call_id: int, key: str, now: datetime | None = None) -> MedicationCall:
    """外呼服务商回调（A4-37）：按 1 记吃了，按 2 或没接（none）10 分钟后再打（定时任务按 answered_at 排）。
    同一通电话只认第一次回调；同样的再来一次照旧返回（服务商重试）。"""
    now = now or utcnow()
    if key not in (*rules.CALL_KEYS, "none"):
        raise HTTPException(400, "按键只认 1（已经吃了）、2（等一会儿再吃）或 none（没接）")
    call = db.get(MedicationCall, call_id)
    if call is None:
        raise HTTPException(404, "没有这通电话")
    if call.key:
        if call.key != key:
            raise HTTPException(409, f"这通电话已经回调过了（{call.key}）")
        return call
    call.key, call.answered_at = key, now
    if key == "1":
        doses = db.scalars(
            select(MedicationDose).where(
                MedicationDose.resident_id == call.resident_id,
                MedicationDose.due_at == call.due_at,
                MedicationDose.status != TAKEN,
            )
        ).all()
        for d in doses:
            _mark_taken(d, call.resident_id, "phone", now)
    db.commit()
    return call


# ---- 续药提醒（A5-38）----


def supply(med: Medication, day: date) -> tuple[float, int] | None:
    """还剩多少、还能吃几天（规则「续药提醒」）。算不出来（必要时吃、规格看不出一盒多少、单位对不上）返回 None。"""
    if med.as_needed or med.dose is None or not med.times_per_day:
        return None
    daily = med.dose * med.times_per_day
    if med.stock is not None and med.stock_date is not None:
        base, since = med.stock, med.stock_date
    else:
        amount = box_amount(med.spec)
        if amount is None or amount[1] != med.dose_unit:
            return None
        base, since = amount[0], med.start_date
    left = max(0.0, base - daily * max(0, (day - since).days))
    return left, math.floor(left / daily + 1e-9)


def needs_refill(med: Medication, day: date) -> int | None:
    """快吃完了要续药的返回还能吃几天，不用提醒的返回 None：还够吃、算不出来、疗程结束前就够吃（含「吃完这盒」）。"""
    s = supply(med, day)
    if s is None or s[1] > rules.REFILL_DAYS:
        return None
    if med.end_date is not None and day + timedelta(days=s[1]) >= med.end_date:
        return None
    return s[1]


@jobs.daily("medication.refill", rules.REFILL_AT)
def refill(db: Session, now: datetime) -> int:
    """续药提醒：还能吃 5 天及以下的，每买一次药提醒一次（A5-38）。"""
    day = cn_date(now)
    agreed = _consented(db)
    sent = 0
    for patient in db.scalars(select(Resident).where(Resident.id.in_(agreed))):
        for med in taking(db, patient, day):
            left = needs_refill(med, day)
            since = med.stock_date or med.start_date
            if left is None or (med.refill_reminded_on is not None and med.refill_reminded_on >= since):
                continue
            when = "今天就吃完了" if left == 0 else f"大约还能吃 {left} 天"
            notify.send(
                db,
                biz=SERVICE,
                title=f"{med.name}快吃完了",
                body=f"{call_name_of(db, patient)}，{med.name}{when}，记得去医院或药店续上。续上了在用药页点「续上药了」。",
                link=f"/s/medication/med/{med.id}",
                channels=rules.REFILL_CHANNELS,
                resident=patient,
            )
            med.refill_reminded_on = day
            sent += 1
    return sent


def restock(db: Session, me: Resident, med_id: int, boxes: int | None, left: float | None) -> Medication:
    """续上药了：又买了几盒（加在现在估的余量上），或者直接点数还剩多少，从今天重新算。"""
    med = medication_of(db, me, med_id)
    if med.stopped_at is not None:
        raise HTTPException(400, "这个药已经停用了")
    if med.as_needed or med.dose is None or not med.times_per_day:
        raise HTTPException(400, "必要时吃、用量是适量的药不用算还剩多少")
    day = cn_today()
    if left is not None:
        if left < 0:
            raise HTTPException(400, "还剩多少不能是负数")
        stock = left
    else:
        if boxes is None or not 1 <= boxes <= 20:
            raise HTTPException(400, "买了几盒填 1～20")
        amount = box_amount(med.spec)
        if amount is None or amount[1] != med.dose_unit:
            raise HTTPException(400, "从规格里看不出一盒有多少，请直接填还剩多少")
        now_left = supply(med, day)
        stock = (now_left[0] if now_left else 0) + boxes * amount[0]
    med.stock, med.stock_date = stock, day
    db.commit()
    return med


def supply_out(med: Medication) -> dict | None:
    day = cn_today()
    s = supply(med, day)
    if s is None:
        return None
    return {"left": round(s[0], 2), "days_left": s[1], "refill": needs_refill(med, day) is not None}


# ---- 管家对话里说要加药（A4-39，D-121）----


@dataclass
class Draft:
    """管家听居民说的药：只记成草稿，本人在页面核对确认才生效（D-108、D-121）。"""

    name: str
    dose: float | None = None
    dose_unit: str = ""
    times_per_day: int | None = None
    timing: str = ""
    as_needed: bool = False
    note: str = ""


def draft(db: Session, me: Resident, patient: Resident, d: Draft) -> MedicationScan:
    """记一条待核对的草稿（识别记录 source=chat），返回的编号让页面预填确认表单。"""
    name = d.name.strip()
    if not name or len(name) > rules.NAME_MAX:
        raise HTTPException(400, f"药名要填，不超过 {rules.NAME_MAX} 个字")
    if d.dose_unit and d.dose_unit not in rules.DOSE_UNITS:
        raise HTTPException(400, f"用量单位选{'、'.join(rules.DOSE_UNITS)}中的一个")
    if d.times_per_day is not None and not 1 <= d.times_per_day <= rules.TIMES_PER_DAY_MAX:
        raise HTTPException(400, f"一天几次填 1～{rules.TIMES_PER_DAY_MAX}")
    if d.timing not in rules.TIMINGS:
        raise HTTPException(400, "什么时候吃选不限、饭前、随餐、饭后、空腹、睡前中的一个")
    usage = Usage(
        dose_min=d.dose,
        dose_max=d.dose,
        unit=d.dose_unit,
        times_min=d.times_per_day,
        times_max=d.times_per_day,
        timing=rules.TIMINGS[d.timing] if d.timing else "",
    )
    result = Recognized(
        readable=True, name=name, usages=[usage], as_needed=d.as_needed, usage_text=d.note.strip()[:200]
    )
    row = MedicationScan(resident_id=patient.id, scanned_by=me.id, result=asdict(result), source="chat")
    db.add(row)
    db.commit()
    return row


def scan_of(db: Session, me: Resident, scan_id: int) -> MedicationScan:
    """按编号取一条识别记录或草稿给确认页预填；看不了的、已经确认过的 404。"""
    row = db.get(MedicationScan, scan_id)
    if row is None or row.medication_id is not None:
        raise HTTPException(404, "没有这条待核对的药，可能已经加过了")
    patient_of(db, me, row.resident_id)
    return row


# ---- 识别评测（A2-52）----

DASHES = str.maketrans({"～": "~", "〜": "~", "－": "-", "*": "×", "x": "×", "X": "×", "：": ":"})
UNITS = (("毫克", "mg"), ("毫升", "ml"), ("克", "g"))


def normalize(text: str) -> str:
    """比较前统一写法：全角转半角（NFKC，Ⅱ 也变成 II）、去空白、统一乘号和波浪号、毫克毫升克写成 mg ml g、小写。"""
    text = unicodedata.normalize("NFKC", text).translate(DASHES)
    text = re.sub(r"\s", "", text).lower()
    for zh, en in UNITS:
        text = text.replace(zh, en)
    return text


def _usage_key(u: dict) -> tuple:
    return (
        u.get("dose_min"),
        u.get("dose_max"),
        normalize(u.get("unit") or ""),
        u.get("times_min"),
        u.get("times_max"),
    )


def judge(expected: dict, got: Recognized) -> list[str]:
    """和标准答案比，返回错了哪几项（空列表 = 判对）。时机（timing）和人群（who）不算分，只在报告里列出来。"""
    wrong = []
    if normalize(expected["name"]) != normalize(got.name):
        wrong.append("药名")
    if normalize(expected["spec"]) != normalize(got.spec):
        wrong.append("规格")
    want = [_usage_key({**Usage().__dict__, **u}) for u in expected.get("usages", [])]
    have = [_usage_key(asdict(u)) for u in got.usages]
    if want != have:
        wrong.append("用法用量")
    if expected.get("as_needed", False) != got.as_needed:
        wrong.append("必要时")
    if expected.get("see_leaflet", False) != got.see_leaflet:
        wrong.append("详见说明书")
    return wrong


def usage_text(usages: list[dict]) -> str:
    """「一次1～2片，一日2～3次（餐中或餐后）」，给报告看。"""

    def span(lo, hi, unit=""):
        if lo is None:
            return "?"
        lo, hi = (int(v) if v is not None and float(v).is_integer() else v for v in (lo, hi))
        return f"{lo}{unit}" if hi in (None, lo) else f"{lo}～{hi}{unit}"

    parts = []
    for u in usages:
        dose = "适量" if u.get("dose_min") is None else span(u["dose_min"], u.get("dose_max"), u.get("unit") or "")
        times = "" if u.get("times_min") is None else f"，一日{span(u['times_min'], u.get('times_max'))}次"
        who = f"{u['who']}：" if u.get("who") else ""
        timing = f"（{u['timing']}）" if u.get("timing") else ""
        parts.append(f"{who}一次{dose}{times}{timing}")
    return "；".join(parts) or "—"


def box_eval(http: httpx.Client, db: Session, folder: Path = BOXES_DIR) -> list[dict]:
    rows = []
    for item in tomllib.loads((folder / "boxes.toml").read_text(encoding="utf-8"))["box"]:
        try:
            got, cost = recognize(http, db, [folder / item["file"]], caller="medication-box-eval")
        except (RecognizeError, AiError) as e:
            rows.append({**item, "wrong": ["没认出来"], "got": str(e)[:120], "cost": 0.0})
            continue
        flags = "".join(f for f, on in (("〔必要时〕", got.as_needed), ("〔详见说明书〕", got.see_leaflet)) if on)
        text = f"{got.name}｜{got.spec}｜{usage_text([asdict(u) for u in got.usages])}{flags}"
        rows.append({**item, "wrong": judge(item, got), "got": text, "cost": cost})
    return rows


def report(rows: list[dict]) -> str:
    passed = sum(not r["wrong"] for r in rows)
    fields = ["药名", "规格", "用法用量"]
    per_field = {f: sum(f not in r["wrong"] for r in rows) for f in fields}
    lines = [
        "# 药盒识别评测报告",
        "",
        f"- 照片：`agents/evals/medication/`（{len(rows)} 张生成的模拟照片，见 boxes.toml 文件头）",
        f"- 模型：{vision.VISION_MODEL}；费用合计约 {sum(r['cost'] for r in rows):.3f} 元",
        f"- 正确：{passed} / {len(rows)} = {passed / len(rows):.0%}（目标 ≥ {rules.EVAL_TARGET_PERCENT}%；"
        "判对：药名、规格、每种用法的每次用量和一天几次、「必要时」「详见说明书」全对）",
        "- 分项：" + "，".join(f"{f} {n} / {len(rows)}" for f, n in per_field.items()),
        "",
        "| 编号 | 难点 | 对 | 错在 | 识别结果 |",
        "|---|---|---|---|---|",
    ]
    for r in rows:
        got = r["got"].replace("|", "｜").replace("\n", " ")
        lines.append(
            f"| {r['id']} | {r['hard']} | {'✓' if not r['wrong'] else '✗'} | {'、'.join(r['wrong'])} | {got} |"
        )
    return "\n".join(lines) + "\n"


def main() -> None:
    from ..db import SessionLocal

    parser = argparse.ArgumentParser(prog="python -m app.services.medication", description="用药提醒：药盒识别评测")
    parser.add_argument("what", choices=["boxes"])
    parser.add_argument("--out", type=Path, help="报告写到这里（Markdown），不写就只打印")
    args = parser.parse_args()
    with httpx.Client(timeout=120) as http, SessionLocal() as db:
        text = report(box_eval(http, db))
    if args.out:
        args.out.write_text(text, encoding="utf-8", newline="\n")
    print(text)


if __name__ == "__main__":
    main()
