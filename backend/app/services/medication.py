"""AI 用药提醒（A2-49～A2-52，规则见 docs/rules/medication.md，范围见 D-108）。

拍药盒加药：申请直传表单（POST /api/medication/uploads）→ 浏览器把 1～2 张照片直传到存储 → 识别
（`scan`：千问看图模型认药名、规格、用法用量，存成一条识别记录，照片随即删掉）→ 居民核对、改好后确认
（`confirm`：建药和提醒计划）。识别结果只是草稿，没确认的不建药、不建提醒。

识别准不准用 agents/evals/medication/ 的 20 盒照片测，在 backend 下（要 DASHSCOPE_API_KEY，数据库先迁移）：

    python -m app.services.medication boxes --out ../agents/evals/reports/medication-boxes.md
"""

import argparse
import json
import re
import tempfile
import tomllib
import unicodedata
from dataclasses import asdict, dataclass, field
from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..ai import vision
from ..ai.client import AiError
from ..config import AGENTS_DIR
from ..models.houses import Resident
from ..models.medication import Medication, MedicationConsent, MedicationPlan, MedicationScan
from ..models.storage import StoredFile
from ..rules import medication as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_today, utcnow
from . import household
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


def patient_of(db: Session, me: Resident, resident_id: int | None) -> Resident:
    """给谁加药：不填是自己；别人要是同户成员（D-109），别的户和不存在一样 404。还要那个人自己同意过。

    不同户的授权家属（D-102，B 的老人档案接口）等接口好了再接。
    """
    if resident_id is None or resident_id == me.id:
        patient = me
    else:
        patient = next((r for r in household.members(db, me) if r.id == resident_id), None)
        if patient is None:
            raise HTTPException(404, "没有这位居民")
    if not consented(db, patient):
        who = "您" if patient.id == me.id else patient.name
        hint = "" if patient.id == me.id else f"，要{patient.name}本人在自己手机上打开用药提醒点一次同意"
        raise HTTPException(403, f"{who}还没同意使用用药提醒{hint}")
    return patient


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
    """居民核对后提交的用法。dose 是一个数（range 的居民自己定），times 不传按规则排默认时间。"""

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


TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def plan_times(c: Confirmed) -> list[str]:
    """提醒时间：居民填了用居民的（去重排好），没填按一天几次排默认时间；一天一次睡前吃的用睡前时间。"""
    if c.times:
        bad = [t for t in c.times if not TIME.match(t)]
        if bad:
            raise HTTPException(400, f"提醒时间要写成 08:00 这样：{bad[0]}")
        times = sorted(set(c.times))
        if len(times) != c.times_per_day:
            raise HTTPException(400, f"一天 {c.times_per_day} 次，提醒时间要填 {c.times_per_day} 个")
        return times
    if c.times_per_day == 1 and c.timing == "bedtime":
        return [rules.BEDTIME]
    return list(rules.DEFAULT_TIMES[c.times_per_day])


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
    if c.as_needed:
        c.times_per_day, c.times = None, None  # 必要时吃的不建定时提醒
    elif c.times_per_day is None or not 1 <= c.times_per_day <= rules.TIMES_PER_DAY_MAX:
        raise HTTPException(400, f"一天几次填 1～{rules.TIMES_PER_DAY_MAX}；不是定时吃的选「必要时吃」")
    return c


def confirm(db: Session, me: Resident, patient: Resident, c: Confirmed, scan_id: int | None) -> Medication:
    """居民确认：建药和提醒计划。从识别来的记下是哪次识别，同一次识别只能确认一次。"""
    c = check(c)
    times = [] if c.as_needed else plan_times(c)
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
        start_date=cn_today(),
    )
    db.add(med)
    db.flush()
    db.add_all(MedicationPlan(medication_id=med.id, at=t, dose=c.dose) for t in times)
    if row is not None:
        row.medication_id = med.id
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


def medications(db: Session, patient: Resident) -> list[tuple[Medication, list[MedicationPlan]]]:
    """在吃的药（没停的），新加的在前，带提醒计划。"""
    meds = db.scalars(
        select(Medication)
        .where(Medication.resident_id == patient.id, Medication.stopped_at.is_(None))
        .order_by(Medication.id.desc())
    ).all()
    plans = db.scalars(
        select(MedicationPlan)
        .where(MedicationPlan.medication_id.in_([m.id for m in meds]), MedicationPlan.active)
        .order_by(MedicationPlan.at)
    ).all()
    return [(m, [p for p in plans if p.medication_id == m.id]) for m in meds]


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
