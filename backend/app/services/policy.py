"""政策库（B2-38～B2-41）：条目校验、结构化条件校验、上下架条件、Excel 导入；后半是惠民政策助手（B3-44～B5-44，D-217）。

后台录入和 Excel 导入走同一套校验：都先把一条政策整理成「表头 → 文字」，再用 `clean_policy`、`check_condition`、
`check_material`、`check_channel` 检查。格式见 docs/policy.md，取值见 docs/rules/policy.md。
"""

import hashlib
import io
import re
import zipfile
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils.exceptions import InvalidFileException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from ..models.elders import Elder
from ..models.houses import Resident
from ..models.policy import (
    Policy,
    PolicyApplication,
    PolicyChannel,
    PolicyCondition,
    PolicyConsent,
    PolicyLinkCheck,
    PolicyMaterial,
    PolicyPush,
)
from ..models.staff import Staff
from ..rules.policy import (
    APPLICATION_DONE,
    AUDIENCES,
    CHANNEL_MODES,
    FIELDS,
    FILL_ONLY,
    FORMS,
    IMPORT_MAX_MB,
    JOB_TIMES,
    LINK_CHECK_DAYS,
    LINK_FAIL_WEEKS,
    LINK_NO_AUTO_HOSTS,
    LINK_RESULTS,
    LINK_TIMEOUT_SECONDS,
    MATERIAL_ALWAYS,
    NONE_VALUE,
    NONLOCAL,
    OPS,
    PAYOUTS,
    PROFILE_FIELDS,
    PUBLISHED,
    PUSH_RESULTS,
    REGIONS,
    SOURCES,
    STATUS_FLOW,
    TOPICS,
    UNKNOWN_VALUES,
)
from ..timeutil import cn_date, cn_today, iso, utcnow
from . import jobs, notify


@dataclass(frozen=True)
class Column:
    title: str  # Excel 表头，即 docs/policy.md 第 2 节的字段名
    key: str  # 表里的列名
    max_len: int = 0  # 与 models/policy.py 的列宽一致；0 = 不限或不是文字
    required: bool = False


POLICY_COLUMNS = [
    Column("编号", "code", 5, True),
    Column("名称", "name", 40, True),
    Column("对象", "audience", 0, True),
    Column("主题", "topic", 0, True),
    Column("一句话", "summary", 40, True),
    Column("对象条件", "eligibility", 0, True),
    Column("不能同时享受", "exclusive"),
    Column("补贴标准", "benefit", 0, True),
    Column("金额（元）", "amount"),
    Column("发放方式", "payout"),
    Column("办理时限", "time_limit", 100),
    Column("生效日期", "effective_from", 0, True),
    Column("失效日期", "effective_to"),
    Column("申报开始", "apply_from"),
    Column("申报截止", "apply_to"),
    Column("区域", "region", 0, True),
    Column("发文机关", "issuer", 60, True),
    Column("文号", "doc_no", 60),
    Column("来源", "source", 0, True),
    Column("原文链接", "url", 500, True),
    Column("有效性依据", "validity", 0, True),
    Column("整理人", "compiled_by", 20, True),
    Column("整理日期", "compiled_on", 0, True),
    Column("核对", "review", 200),
    Column("状态", "status", 0, True),
]
CONDITION_COLUMNS = [
    Column("编号", "code", 5, True),
    Column("组", "group_no", 10),
    Column("字段", "field", 20, True),
    Column("比较", "op", 10, True),
    Column("值", "value", 200),
    Column("说明", "note", 200),
]
MATERIAL_COLUMNS = [
    Column("编号", "code", 5, True),
    Column("名称", "name", 100, True),
    Column("份数", "copies", 40),
    Column("说明", "note", 200),
    Column("何时需要", "needed_when", 60),
]
CHANNEL_COLUMNS = [
    Column("编号", "code", 5, True),
    Column("方式", "mode", 0, True),
    Column("名称", "name", 120, True),
    Column("地址或链接", "address", 300),
    Column("电话", "phone", 40),
]
SHEETS = {"政策": POLICY_COLUMNS, "条件": CONDITION_COLUMNS, "材料": MATERIAL_COLUMNS, "渠道": CHANNEL_COLUMNS}
DATE_KEYS = ("effective_from", "effective_to", "apply_from", "apply_to", "compiled_on")
NUMBER = re.compile(r"\d+(\.\d+)?")
AGE_RANGE = re.compile(r"\d+—\d+(周岁)?")
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _check_columns(columns: list[Column], values: dict[str, str], skip: tuple[str, ...] = ()) -> list[str]:
    errors = []
    for col in columns:
        if col.key in skip:
            continue
        value = values.get(col.key, "")
        if col.required and not value:
            errors.append(f"{col.title}没填")
        elif col.max_len and len(value) > col.max_len:
            errors.append(f"{col.title}超过 {col.max_len} 个字")
    return errors


def _date(title: str, text: str, errors: list[str]) -> date | None:
    if not text:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        errors.append(f"{title}「{text}」要写成 2026-03-01 这样")
        return None


def clean_policy(values: dict[str, str]) -> tuple[dict, list[str]]:
    """一条政策（表头对应的列名 → 文字）→ 能直接写进 Policy 的值和错误列表。条件、材料、渠道另查。"""
    errors = _check_columns(POLICY_COLUMNS, values)
    v = dict(values)
    code, audience = v.get("code", ""), v.get("audience", "")
    if audience and audience not in AUDIENCES:
        errors.append(f"对象「{audience}」只能是 {' / '.join(AUDIENCES)}")
    elif audience and code and not re.fullmatch(rf"{AUDIENCES[audience]}\d{{4}}", code):
        errors.append(f"编号「{code}」不对：{audience}政策是 {AUDIENCES[audience]} 加 4 位数字")
    if audience in TOPICS and v.get("topic") and v["topic"] not in TOPICS[audience]:
        errors.append(f"主题「{v['topic']}」不在{audience}政策的主题里：{'、'.join(TOPICS[audience])}")
    for key, title, allowed in (
        ("payout", "发放方式", PAYOUTS),
        ("region", "区域", REGIONS),
        ("source", "来源", SOURCES),
        ("status", "状态", tuple(STATUS_FLOW)),
    ):
        if v.get(key) and v[key] not in allowed:
            errors.append(f"{title}「{v[key]}」只能是 {'、'.join(allowed)}")
    if v.get("url") and not re.match(r"https?://", v["url"]):
        errors.append("原文链接要以 http:// 或 https:// 开头")
    amount = v.get("amount", "")
    if amount and not amount.isdigit():
        errors.append(f"金额「{amount}」要写成整数（元），写不成一个数的留空")
    out: dict = {k: v.get(k, "") for k in (c.key for c in POLICY_COLUMNS)}
    out["amount"] = int(amount) if amount.isdigit() else None
    titles = {c.key: c.title for c in POLICY_COLUMNS}
    for key in DATE_KEYS:
        out[key] = _date(titles[key], v.get(key, ""), errors)
    if out["effective_from"] and out["effective_to"] and out["effective_to"] < out["effective_from"]:
        errors.append("失效日期早于生效日期")
    if bool(v.get("apply_from")) != bool(v.get("apply_to")):
        errors.append("申报开始和申报截止要么都填，要么都不填")
    elif out["apply_from"] and out["apply_to"] and out["apply_to"] < out["apply_from"]:
        errors.append("申报截止早于申报开始")
    return out, errors


def check_condition(audience: str, v: dict[str, str]) -> list[str]:
    """一行结构化条件（B2-41）：字段要是这类政策的字段，比较方式和值要合这个字段的类型。"""
    errors = _check_columns(CONDITION_COLUMNS, v, skip=("code",))
    if errors or audience not in FIELDS:
        return errors
    name, op, value = v["field"], v["op"], v.get("value", "")
    spec = FIELDS[audience].get(name)
    if not spec:
        return [f"字段「{name}」不是{audience}政策能比对的字段：{'、'.join(FIELDS[audience])}"]
    if op not in OPS:
        return [f"比较「{op}」只能是 {'、'.join(OPS)}"]
    if op not in spec.ops:
        return [f"「{name}」不能用「{op}」比较，只能用 {'、'.join(spec.ops)}"]
    parts = [p.strip() for p in value.split("、")] if value else []
    if op in ("有", "没有"):
        if spec.kind == "数字":
            if value and not AGE_RANGE.fullmatch(value):
                return [f"「{name}」{op}的值要么空，要么写年龄段，如 0—15周岁"]
            return []
        if len(parts) > 1:
            return [f"「{op}」只能写一个值，几个值里有一个就行的用「在其中」"]
    elif not value:
        return [f"「{name} {op}」后面要写值"]
    elif spec.kind == "数字":
        if not NUMBER.fullmatch(value):
            return [f"「{name}」的值要写数字（单位是{spec.values}），现在是「{value}」"]
        return []
    elif op in ("=", "≠") and len(parts) > 1:
        return [f"「{op}」只能写一个值，几个值用「在其中」"]
    if spec.options:
        wrong = [p for p in parts if p not in spec.options]
        if wrong:
            return [f"「{name}」没有「{'、'.join(wrong)}」这个值，只能是 {spec.values}"]
    return []


def check_material(v: dict[str, str]) -> list[str]:
    return _check_columns(MATERIAL_COLUMNS, v, skip=("code",))


def check_channel(v: dict[str, str]) -> list[str]:
    errors = _check_columns(CHANNEL_COLUMNS, v, skip=("code",))
    if v.get("mode") and v["mode"] not in CHANNEL_MODES:
        errors.append(f"方式「{v['mode']}」只能是 {' / '.join(CHANNEL_MODES)}")
    return errors


def publish_problems(review: str, channels: int, effective_to: date | None) -> list[str]:
    """上架前要满足的条件（docs/rules/policy.md「状态」）。"""
    problems = []
    if not review.strip():
        problems.append("还没填核对情况（谁、哪天核对的）")
    if channels == 0:
        problems.append("还没有办理渠道")
    if effective_to and effective_to < cn_today():
        problems.append(f"已过失效日期 {effective_to.isoformat()}")
    return problems


def status_problem(current: str, target: str) -> str | None:
    if target not in STATUS_FLOW:
        return f"状态只能是 {'、'.join(STATUS_FLOW)}"
    if target not in STATUS_FLOW[current]:
        allowed = "、".join(STATUS_FLOW[current])
        return f"「{current}」的政策只能改成「{allowed}」，不能直接改成「{target}」"
    return None


def apply_policy(
    policy: Policy, values: dict, conditions: list[dict], materials: list[dict], channels: list[dict]
) -> None:
    """把整理好的值写到政策上；条件、材料、渠道整组替换。"""
    for key, value in values.items():
        setattr(policy, key, value)
    policy.conditions = [
        PolicyCondition(**{k: c.get(k, "") for k in ("group_no", "field", "op", "value", "note")}) for c in conditions
    ]
    policy.materials = [
        PolicyMaterial(**{k: m.get(k, "") for k in ("name", "copies", "note", "needed_when")}) for m in materials
    ]
    policy.channels = [
        PolicyChannel(**{k: c.get(k, "") for k in ("mode", "name", "address", "phone")}) for c in channels
    ]


# ---------- Excel 模板与导入（B2-39） ----------


def build_template() -> bytes:
    """导入模板：4 个工作表只有表头，格式说明见 docs/policy.md 第 2～4 节。"""
    wb = Workbook()
    wb.remove(wb.active)
    for name, columns in SHEETS.items():
        ws = wb.create_sheet(name)
        ws.append([c.title for c in columns])
        for i, col in enumerate(columns, start=1):
            cell = ws.cell(row=1, column=i)
            cell.font = Font(bold=True, color="C00000" if col.required else "000000")
            cell.fill = PatternFill("solid", fgColor="EEF1F5")
            ws.column_dimensions[cell.column_letter].width = 24 if col.max_len == 0 or col.max_len > 40 else 12
            for row in range(2, 502):
                ws.cell(row=row, column=i).number_format = "@"  # 日期、编号按文字填，不让 Excel 改格式
        ws.freeze_panes = "A2"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def read_workbook(filename: str, raw: bytes) -> dict[str, list[tuple[int, dict[str, str]]]]:
    """读政策 Excel：工作表名 → [(行号, 列名 → 文字)]。「政策」表必须有，其余三张没有就当没有条目。"""
    if len(raw) > IMPORT_MAX_MB * 1024 * 1024:
        raise HTTPException(400, f"文件超过 {IMPORT_MAX_MB} MB")
    if not filename.lower().endswith(".xlsx"):
        raise HTTPException(400, "只能导入 .xlsx 文件，请用下载的模板（旧版 .xls 请另存为 .xlsx）")
    try:
        wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except (zipfile.BadZipFile, InvalidFileException, KeyError, ValueError, OSError) as e:
        raise HTTPException(400, "读不了这个文件，请用下载的模板填好后保存为 .xlsx 再上传") from e
    if "政策" not in wb.sheetnames:
        wb.close()
        raise HTTPException(400, f"文件里没有「政策」工作表，现在的工作表是：{'、'.join(wb.sheetnames)}")
    sheets = {}
    for name, columns in SHEETS.items():
        if name not in wb.sheetnames:
            sheets[name] = []
            continue
        cells = [list(r) for r in wb[name].iter_rows(values_only=True)]
        header = [_text(h) for h in cells[0]] if cells else []
        missing = [c.title for c in columns if c.title not in header]
        if missing:
            wb.close()
            raise HTTPException(400, f"「{name}」工作表的表头缺少「{'」「'.join(missing)}」，请用下载的模板")
        index = {c.key: header.index(c.title) for c in columns}
        rows = []
        for line, row in enumerate(cells[1:], start=2):
            values = {key: _text(row[i]) if i < len(row) else "" for key, i in index.items()}
            if any(values.values()):
                rows.append((line, values))
        sheets[name] = rows
    wb.close()
    if not sheets["政策"]:
        raise HTTPException(400, "「政策」工作表里没有数据")
    return sheets


def digest(raw: bytes) -> str:
    """文件指纹：确认导入时带上预览返回的指纹，保证导入的就是预览过的那个文件。"""
    return hashlib.sha256(raw).hexdigest()


@dataclass
class Problem:
    sheet: str
    line: int
    message: str


@dataclass
class Item:
    code: str
    line: int
    values: dict
    conditions: list[dict] = field(default_factory=list)
    materials: list[dict] = field(default_factory=list)
    channels: list[dict] = field(default_factory=list)
    problems: list[Problem] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    existing: Policy | None = None

    @property
    def action(self) -> str:
        return "error" if self.problems else "replace" if self.existing else "new"

    def out(self) -> dict:
        return {
            "code": self.code,
            "line": self.line,
            "name": self.values.get("name", ""),
            "audience": self.values.get("audience", ""),
            "topic": self.values.get("topic", ""),
            "status": self.values.get("status", ""),
            "action": self.action,
            "conditions": len(self.conditions),
            "materials": len(self.materials),
            "channels": len(self.channels),
            "problems": [{"sheet": p.sheet, "line": p.line, "message": p.message} for p in self.problems],
            "notes": self.notes,
        }


class PolicyImport:
    """一次导入的逐条结果：按编号把四张表归到一起，整条检查；`write` 写入新增和覆盖的。"""

    def __init__(self, db: Session, sheets: dict[str, list[tuple[int, dict[str, str]]]]):
        existing = {
            p.code: p
            for p in db.scalars(
                select(Policy).options(
                    selectinload(Policy.conditions), selectinload(Policy.materials), selectinload(Policy.channels)
                )
            ).all()
        }
        self.items: dict[str, Item] = {}
        self.orphans: list[Problem] = []  # 条件、材料、渠道里编号在政策表里找不到的行
        for line, raw in sheets["政策"]:
            code = raw.get("code", "")
            values, errors = clean_policy(raw)
            if code in self.items:
                first = self.items[code]
                first.problems.append(Problem("政策", line, f"编号 {code} 和第 {first.line} 行重复"))
                continue
            item = Item(code or f"第{line}行", line, values, existing=existing.get(code))
            item.problems += [Problem("政策", line, e) for e in errors]
            self.items[item.code] = item
        for sheet, key, check in (
            ("条件", "conditions", None),
            ("材料", "materials", check_material),
            ("渠道", "channels", check_channel),
        ):
            for line, raw in sheets[sheet]:
                item = self.items.get(raw.get("code", ""))
                if not item:
                    self.orphans.append(Problem(sheet, line, f"编号「{raw.get('code', '')}」在政策表里没有"))
                    continue
                errors = check_condition(item.values["audience"], raw) if check is None else check(raw)
                item.problems += [Problem(sheet, line, e) for e in errors]
                getattr(item, key).append(raw)
        for item in self.items.values():
            v = item.values
            if v["status"] == PUBLISHED and not item.problems:
                for p in publish_problems(v["review"], len(item.channels), v["effective_to"]):
                    item.problems.append(Problem("政策", item.line, f"状态写的上架，但{p}"))
            if item.existing and item.existing.status != v["status"] and not item.problems:
                item.notes.append(f"系统里现在是「{item.existing.status}」，导入后改成「{v['status']}」")
            if not item.channels and not item.problems:
                item.notes.append("没有办理渠道，补上才能上架")

    def summary(self) -> dict:
        items = list(self.items.values())
        return {
            "total": len(items),
            "new": sum(i.action == "new" for i in items),
            "replace": sum(i.action == "replace" for i in items),
            "errors": sum(i.action == "error" for i in items),
            "orphans": [{"sheet": p.sheet, "line": p.line, "message": p.message} for p in self.orphans],
        }

    def write(self, db: Session) -> None:
        for item in self.items.values():
            if item.action == "error":
                continue
            policy = item.existing or Policy()
            apply_policy(policy, item.values, item.conditions, item.materials, item.channels)
            if not item.existing:
                db.add(policy)


# ====================================================================================================
# 惠民政策助手（居民端，B3-44～B5-44，D-217）：画像授权、匹配引擎、为我推荐、材料清单、协助填表、上架推送、
# 我的申请、原文链接巡检、到期下架。规则见 docs/rules/policy.md「画像授权字段」起的几节。
# ====================================================================================================


# ---------- 画像授权（B3-44） ----------

BIRTH = re.compile(r"(19|20)\d{2}-(0[1-9]|1[0-2])")
EXTRA_KEYS = ("性别", "身份证号", "开户银行", "银行卡号", "代办人姓名", "代办人电话")  # 生成申请表时临时填，不落库


def _parts(value: str) -> list[str]:
    return [p.strip() for p in value.split("、") if p.strip()] if value else []


def age_on(birth: str, today: date) -> int:
    """出生年月 1946-03 → 今天的周岁。只知道月份：到了出生那个月就算过了生日。"""
    year, month = (int(x) for x in birth.split("-"))
    return today.year - year - (1 if today.month < month else 0)


def clean_value(field_name: str, raw: str, today: date) -> str:
    """居民填的一项画像 → 存进库的值；不合规则抛 ValueError（中文，原样给居民看）。"""
    value = raw.strip()
    if field_name not in PROFILE_FIELDS:
        raise ValueError(f"没有「{field_name}」这一项，能授权的是：{'、'.join(PROFILE_FIELDS)}")
    if field_name in FILL_ONLY:
        return ""  # 取自绑定的居民档案，不另存
    spec = FIELDS["居民"][field_name]
    if field_name == "年龄":
        if not BIRTH.fullmatch(value):
            raise ValueError("出生年月要写成 1950-03 这样")
        if not 0 <= age_on(value, today) <= 120 or value > today.isoformat()[:7]:
            raise ValueError("出生年月不对，请再看一下")
        return value
    if field_name in ("家里有老人", "家里有孩子", "身份") and value == NONE_VALUE:
        return value
    if field_name == "家里有老人":
        if not value.isdigit() or not 50 <= int(value) <= 120:
            raise ValueError("家里有老人填同住人里最大的年龄（50～120 周岁），没有老人选「无」")
        return str(int(value))
    if field_name == "家里有孩子":
        ages = _parts(value)
        if not ages or not all(a.isdigit() and 0 <= int(a) < 18 for a in ages):
            raise ValueError("家里有孩子填未满 18 周岁孩子的年龄，几个孩子用「、」隔开，如 2、7；没有孩子选「无」")
        return "、".join(str(int(a)) for a in sorted(ages, key=int))
    if field_name == "身份":
        picked = _parts(value)
        wrong = [p for p in picked if p not in spec.options]
        if not picked or wrong:
            raise ValueError(f"身份只能从这些里选：{spec.values}；都没有选「无」")
        return "、".join(o for o in spec.options if o in picked)  # 按规则里的顺序存
    if value not in spec.options:
        raise ValueError(f"「{field_name}」只能是 {spec.values}")
    return value


def active_consents(db: Session, resident_id: int) -> list[PolicyConsent]:
    return list(
        db.scalars(
            select(PolicyConsent)
            .where(PolicyConsent.resident_id == resident_id, PolicyConsent.revoked_at.is_(None))
            .order_by(PolicyConsent.id)
        )
    )


def address_of(resident: Resident) -> str:
    h = resident.house
    return f"汉阳澍社区 {h.building.name}{h.unit}单元{h.room}"


def profile_of(db: Session, resident: Resident) -> dict[str, str]:
    """居民授权了的画像：字段 → 值。姓名、联系电话、住址授权了才有，值取绑定的居民档案。"""
    values = {c.field: c.value for c in active_consents(db, resident.id)}
    basic = {"姓名": resident.name, "联系电话": resident.phone, "住址": address_of(resident)}
    for key in FILL_ONLY:
        if key in values:
            values[key] = basic[key]
    return values


def grant(db: Session, resident: Resident, field_name: str, raw: str) -> PolicyConsent:
    """授权（或改）一项。值没变的不另起一行。不 commit。"""
    try:
        value = clean_value(field_name, raw, cn_today())
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    current = {c.field: c for c in active_consents(db, resident.id)}
    if field_name == "残疾等级" and "身份" in current and "残疾" not in _parts(current["身份"].value):
        raise HTTPException(400, "身份里没有选「残疾」，残疾等级就不用填了")
    old = current.get(field_name)
    if old and old.value == value:
        return old
    if old:
        old.revoked_at, old.value = utcnow(), ""
    row = PolicyConsent(resident_id=resident.id, field=field_name, value=value)
    db.add(row)
    if field_name == "身份" and "残疾" not in _parts(value) and "残疾等级" in current:
        _revoke(current["残疾等级"])  # 身份里去掉了残疾，残疾等级一起撤回
    db.flush()
    return row


def _revoke(row: PolicyConsent) -> None:
    row.revoked_at, row.value = utcnow(), ""  # 撤回就清掉值，只留「哪天授权、哪天撤回」


def revoke(db: Session, resident: Resident, field_name: str) -> None:
    rows = [c for c in active_consents(db, resident.id) if c.field == field_name]
    if not rows:
        raise HTTPException(404, f"「{field_name}」没有授权过，不用撤回")
    for row in rows:
        _revoke(row)
    if field_name == "身份":
        for row in active_consents(db, resident.id):
            if row.field == "残疾等级":
                _revoke(row)
    db.flush()


def profile_hints(db: Session, resident: Resident) -> dict[str, str]:
    """填画像时的提示：房屋登记、老人档案里已有的信息（只提示，不自动授权）。"""
    hints = {"姓名": resident.name, "联系电话": resident.phone, "住址": address_of(resident)}
    elders = db.scalars(select(Elder).where(Elder.house_id == resident.house_id)).all()
    me = next((e for e in elders if e.resident_id == resident.id), None)
    if me:
        hints["年龄"] = f"老人档案里登记的是 {me.age} 岁，请填出生年月"
    others = [e.age for e in elders if e.resident_id != resident.id]
    if others:
        hints["家里有老人"] = f"老人档案里这户有 {max(others)} 岁的老人"
    return hints


# ---------- 匹配引擎（B3-45） ----------

OK, NO, MISSING = "满足", "不满足", "缺信息"
AGE_SPAN = re.compile(r"(\d+)—(\d+)")


def condition_text(field_name: str, op: str, value: str) -> str:
    """一行条件读成人话：「年满 80 周岁」「户籍是汉阳区或武汉市其他区」「家里有 3 周岁及以下的孩子」。"""
    either = "或".join(_parts(value))
    if field_name == "年龄":
        return {
            "≥": f"年满 {value} 周岁",
            "≤": f"不超过 {value} 周岁",
            "=": f"{value} 周岁",
            "≠": f"不是 {value} 周岁",
        }[op]
    if field_name == "家里有老人":
        return f"家里有 {value} 周岁以上的老人" if op == "≥" else f"家里老人不超过 {value} 周岁"
    if field_name == "家里有孩子":
        span = f" {value.replace('周岁', '')} 周岁的" if value else "未成年的"
        return {
            "≥": f"家里有 {value} 周岁以上的孩子",
            "≤": f"家里有 {value} 周岁及以下的孩子",
            "有": f"家里有{span}孩子",
            "没有": f"家里没有{span}孩子",
        }[op]
    if op in ("有", "没有"):
        return f"{field_name}{op}{value or '任意一项'}"
    if op == "在其中":
        return f"{field_name}是{either}" if field_name != "身份" else f"身份有{either}"
    if op in ("=", "≠"):
        return f"{field_name}{'是' if op == '=' else '不是'}{value}"
    return f"{field_name} {op} {value}"


def _compare(op: str, actual: float, target: float) -> bool:
    return {"≥": actual >= target, "≤": actual <= target, "=": actual == target, "≠": actual != target}[op]


def check_row(field_name: str, op: str, value: str, profile: dict[str, str], today: date) -> tuple[str, str]:
    """一行条件 → (满足 / 不满足 / 缺信息, 居民的情况)。"""
    have = profile.get(field_name)
    if field_name == "残疾等级" and have is None and "身份" in profile and "残疾" not in _parts(profile["身份"]):
        return NO, "您的身份里没有残疾"
    if have is None:
        return MISSING, f"您还没授权「{field_name}」"
    if have in UNKNOWN_VALUES:
        return MISSING, f"您填的是「{have}」"
    parts = _parts(value)
    if field_name == "年龄":
        age = age_on(have, today)
        return (OK if _compare(op, age, float(value)) else NO), f"您 {age} 周岁"
    if field_name == "家里有老人":
        if have == NONE_VALUE:
            return NO, "您家里没有老人"
        return (OK if _compare(op, int(have), float(value)) else NO), f"家里老人 {have} 周岁"
    if field_name == "家里有孩子":
        ages = [] if have == NONE_VALUE else [int(a) for a in _parts(have)]
        mine = f"家里孩子 {'、'.join(map(str, ages))} 周岁" if ages else "家里没有未成年的孩子"
        if op in ("≥", "≤"):
            hit = any(_compare(op, a, float(value)) for a in ages)
        else:
            span = AGE_SPAN.search(value)
            low, high = (int(span.group(1)), int(span.group(2))) if span else (0, 17)
            hit = any(low <= a <= high for a in ages)
            hit = hit if op == "有" else not hit
        return (OK if hit else NO), mine
    if field_name == "身份":
        mine_set = set() if have == NONE_VALUE else set(_parts(have))
        mine = f"您的身份：{have}" if mine_set else "您没有填特殊身份"
        if op == "在其中":
            hit = bool(mine_set & set(parts))
        else:
            hit = (parts[0] in mine_set) if parts else bool(mine_set)
            hit = hit if op == "有" else not hit
        return (OK if hit else NO), mine
    mine = f"您填的{field_name}：{have}"
    hit = {"=": have == value, "≠": have != value, "在其中": have in parts}[op]
    return (OK if hit else NO), mine


@dataclass
class Match:
    result: str  # docs/rules/policy.md「匹配结果」
    reason: str  # 一句话理由，列表上显示
    missing: list[str]  # 还缺哪几项信息
    rows: list[dict]  # 每行条件：text、note、group_no、result、mine
    satisfied: int  # 满足的条（组）数

    def out(self) -> dict:
        return {
            "result": self.result,
            "reason": self.reason,
            "missing": self.missing,
            "rows": self.rows,
            "satisfied": self.satisfied,
        }


def match(conditions: list, profile: dict[str, str], today: date) -> Match:
    """逐条比对一条政策的结构化条件。没组号的每行都要满足；同组号的几行满足一行就行（docs/rules/policy.md「比较方式」）。"""
    if not conditions:
        return Match("请自己确认", "这条政策的条件没法自动比对，请对照原文看看", [], [], 0)
    rows = []
    clauses: dict[str, list[dict]] = {}
    for i, c in enumerate(conditions):
        result, mine = check_row(c.field, c.op, c.value, profile, today)
        row = {
            "field": c.field,
            "text": condition_text(c.field, c.op, c.value),
            "note": c.note,
            "group_no": c.group_no,
            "result": result,
            "mine": mine,
        }
        rows.append(row)
        clauses.setdefault(c.group_no or f"#{i}", []).append(row)
    outcomes = []
    for group in clauses.values():
        results = [r["result"] for r in group]
        outcomes.append((OK if OK in results else MISSING if MISSING in results else NO, group))
    failed = [g for res, g in outcomes if res == NO]
    missing_rows = [r for res, g in outcomes if res == MISSING for r in g if r["result"] == MISSING]
    missing = list(dict.fromkeys(r["field"] for r in missing_rows))
    satisfied = sum(res == OK for res, _ in outcomes)
    if failed:
        first = failed[0]
        text = "，或".join(r["text"] for r in first)  # 「或者」组：满足一项就行
        mine = "，".join(dict.fromkeys(r["mine"] for r in first))
        return Match("不符合", f"要求{text}，{mine}", missing, rows, satisfied)
    if not missing:
        mine = [next(r for r in g if r["result"] == OK)["mine"] for _, g in outcomes]
        return Match("符合", "，".join(dict.fromkeys(mine)), [], rows, satisfied)
    result = "可能符合" if satisfied else "缺信息"
    return Match(result, f"还要知道：{'、'.join(missing)}", missing, rows, satisfied)


def published_for_residents(db: Session) -> list[Policy]:
    """居民端能看到的政策：居民政策、上架、没过失效日期。"""
    today = cn_today()
    return list(
        db.scalars(
            select(Policy)
            .where(
                Policy.audience == "居民",
                Policy.status == PUBLISHED,
                or_(Policy.effective_to.is_(None), Policy.effective_to >= today),
            )
            .options(selectinload(Policy.conditions), selectinload(Policy.materials), selectinload(Policy.channels))
            .order_by(Policy.code)
        )
    )


def match_all(db: Session, resident: Resident) -> list[tuple[Policy, Match]]:
    profile, today = profile_of(db, resident), cn_today()
    return [(p, match(p.conditions, profile, today)) for p in published_for_residents(db)]


# ---------- 政策检索（MCP search_policy，B3-47） ----------

STOP_GRAMS = {
    "什么",
    "怎么",
    "哪些",
    "可以",
    "能不",
    "不能",
    "我家",
    "我们",
    "有没",
    "没有",
    "多少",
    "请问",
    "一下",
    "这个",
}
STOP_GRAMS |= {"那个", "是不", "不是", "有什", "能领", "么补", "申请", "政策", "我想", "想问", "问一", "家里", "的人"}
GENERIC_GRAMS = {"补贴", "津贴", "补助", "优惠", "待遇", "领取", "办理", "多少", "每月", "一年", "钱吗"}
PUNCT = re.compile(r"[\s,，。.？?！!、；;：:（）()「」“”\"']+")


def rank(policies: list[Policy], query: str, topic: str = "", top_n: int = 5) -> list[Policy]:
    """关键词检索：问题拆成两个字一组，按在名称、一句话、主题、条件、标准里出现的次数打分。政策库不大，不用向量。

    「补贴」「津贴」这类哪条政策都有的词只加分、不单独算命中：问「宠物补贴」不能因为「补贴」两个字返回一堆政策。
    """
    pieces = [p for p in PUNCT.split(query) if p]
    grams = {piece[i : i + 2] for piece in pieces for i in range(max(len(piece) - 1, 1))} - STOP_GRAMS
    key = grams - GENERIC_GRAMS
    scored = []
    for p in policies:
        if topic and p.topic != topic:
            continue
        weighted = ((p.name, 4), (p.summary, 3), (p.topic, 2), (p.eligibility, 1), (p.benefit, 1))
        hits = {g for g in grams for text, _ in weighted if text and g in text}
        if key and not hits & key:
            continue
        score = sum(w * text.count(g) for g in grams for text, w in weighted if text)
        if score or (topic and not grams):
            scored.append((score, p.code, p))
    scored.sort(key=lambda x: (-x[0], x[1]))
    return [p for _, _, p in scored[:top_n]]


# ---------- 材料清单（B4-38） ----------

NEED, NO_NEED, MAYBE = "要", "不要", "看情况"


def material_need(when: str, profile: dict[str, str], proxy: bool) -> tuple[str, str]:
    """一项材料要不要带：(要 / 不要 / 看情况, 为什么)。"""
    when = when.strip()
    if not when or when in MATERIAL_ALWAYS:
        return NEED, ""
    if "代办" in when:
        return (NEED, "请人代办要带") if proxy else (NO_NEED, "本人去办不用带")
    if "外地户籍" in when:
        hukou = profile.get("户籍")
        if hukou is None or hukou in UNKNOWN_VALUES:
            return MAYBE, f"{when}要带（户籍没授权，自己看一下）"
        return (NEED, f"您的户籍是{hukou}") if hukou in NONLOCAL else (NO_NEED, "本市户籍不用带")
    return MAYBE, when


def materials_for(policy: Policy, profile: dict[str, str], proxy: bool) -> list[dict]:
    out = []
    for m in policy.materials:
        need, why = material_need(m.needed_when, profile, proxy)
        out.append(
            {"name": m.name, "copies": m.copies, "note": m.note, "needed_when": m.needed_when, "need": need, "why": why}
        )
    return out


# ---------- 协助填表（B4-39） ----------

# 每种表的格子：(标签, 取值)。取值是画像字段名、EXTRA_KEYS 里临时填的，或下面 _derived 算出来的；"" = 一律让本人填
FORM_ROWS: dict[str, list[tuple[tuple[str, str], ...]]] = {
    "高龄津贴申请表": [
        (("老人姓名", "姓名"), ("性别", "性别")),
        (("出生年月", "出生年月"), ("年龄", "周岁")),
        (("身份证号", "身份证号"), ("户籍", "户籍")),
        (("现住址", "住址"),),
        (("联系电话", "联系电话"), ("代办人及电话", "代办人")),
        (("开户银行", "开户银行"), ("银行卡号", "银行卡号")),
        (("社区意见", ""),),
    ],
    "残疾人两项补贴申请表": [
        (("申请人姓名", "姓名"), ("性别", "性别")),
        (("出生年月", "出生年月"), ("身份证号", "身份证号")),
        (("残疾等级", "残疾等级"), ("残疾证号", "")),
        (("户籍", "户籍"), ("是否享受低保", "低保")),
        (("现住址", "住址"),),
        (("联系电话", "联系电话"), ("代办人及电话", "代办人")),
        (("申请项目", "申请项目"),),
        (("开户银行", "开户银行"), ("银行卡号", "银行卡号")),
        (("街道审核意见", ""),),
    ],
    "育儿补贴申请表": [
        (("申请人（父亲或母亲）", "姓名"), ("身份证号", "身份证号")),
        (("联系电话", "联系电话"), ("户籍", "户籍")),
        (("现住址", "住址"),),
        (("婴幼儿姓名", ""), ("婴幼儿出生日期", "")),
        (("家里 3 周岁以下的孩子", "三岁以下"), ("婴幼儿身份证号", "")),
        (("开户银行", "开户银行"), ("银行卡号", "银行卡号")),
    ],
}
FORM_NOTE = (
    "本表由汉阳澍社区惠民政策助手按社区整理的参考样式生成，只预填了您授权过的信息；空着的格子请本人填写。"
    "以办理窗口提供的正式表格和审核为准。"
)


def form_of(policy: Policy) -> str | None:
    return next((name for name, codes in FORMS.items() if policy.code in codes), None)


def _derived(key: str, policy: Policy, profile: dict[str, str], extra: dict[str, str], today: date) -> str:
    if key in EXTRA_KEYS:
        return extra.get(key, "")
    if key == "代办人":
        return " ".join(x for x in (extra.get("代办人姓名", ""), extra.get("代办人电话", "")) if x)
    if key == "出生年月":
        birth = profile.get("年龄", "")
        return f"{birth[:4]} 年 {int(birth[5:])} 月" if birth else ""
    if key == "周岁":
        return f"{age_on(profile['年龄'], today)} 周岁" if profile.get("年龄") else ""
    if key == "低保":
        if "身份" not in profile:
            return ""
        return "是" if "低保" in _parts(profile["身份"]) else "否"
    if key == "申请项目":
        return policy.name
    if key == "三岁以下":
        kids = profile.get("家里有孩子")
        if not kids:
            return ""
        small = [a for a in _parts(kids) if a.isdigit() and int(a) <= 3]
        return f"{len(small)} 个（{'、'.join(small)} 周岁）" if small else "无"
    return profile.get(key, "") if key else ""


def form_rows(name: str, policy: Policy, profile: dict[str, str], extra: dict[str, str]) -> list[list[dict]]:
    """申请表的每一行：[{label, value, source}]。source：profile（授权信息）/ extra（刚填的）/ blank（本人填）。"""
    today = cn_today()
    out = []
    for row in FORM_ROWS[name]:
        cells = []
        for label, key in row:
            value = _derived(key, policy, profile, extra, today)
            source = "blank" if not value else "extra" if key in EXTRA_KEYS or key == "代办人" else "profile"
            cells.append({"label": label, "value": value, "source": source})
        out.append(cells)
    return out


def clean_extra(raw: dict[str, str]) -> dict[str, str]:
    """生成申请表时临时填的：身份证号、银行卡号等。只用来生成这一份文件，不保存、不记日志（D-203）。"""
    extra = {k: (raw.get(k) or "").strip() for k in EXTRA_KEYS}
    if extra["性别"] and extra["性别"] not in ("男", "女"):
        raise HTTPException(400, "性别填男或女")
    if extra["身份证号"] and not re.fullmatch(r"\d{17}[\dXx]", extra["身份证号"]):
        raise HTTPException(400, "身份证号是 18 位，最后一位可以是 X")
    if extra["银行卡号"] and not re.fullmatch(r"\d{12,23}", extra["银行卡号"].replace(" ", "")):
        raise HTTPException(400, "银行卡号是 12～23 位数字")
    if extra["代办人电话"] and not re.fullmatch(r"1\d{10}", extra["代办人电话"]):
        raise HTTPException(400, "代办人电话填 11 位手机号")
    for key in ("开户银行", "代办人姓名"):
        if len(extra[key]) > 30:
            raise HTTPException(400, f"{key}最多 30 个字")
    extra["身份证号"] = extra["身份证号"].upper()
    extra["银行卡号"] = extra["银行卡号"].replace(" ", "")
    return extra


def build_form(name: str, policy: Policy, profile: dict[str, str], extra: dict[str, str]) -> bytes:
    """生成 Word 申请表：表头、说明、两列一组的表格、签字栏。"""
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Pt, RGBColor

    doc = Document()
    style = doc.styles["Normal"]
    style.font.name, style.font.size = "宋体", Pt(11)
    style.element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")
    title = doc.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = title.add_run(name)
    run.bold, run.font.size = True, Pt(18)
    sub = doc.add_paragraph()
    sub.alignment = WD_ALIGN_PARAGRAPH.CENTER
    sub.add_run(f"{policy.code} {policy.name} · {policy.issuer.split('、')[0]}").font.size = Pt(10)
    note = doc.add_paragraph().add_run(FORM_NOTE)
    note.font.size, note.font.color.rgb = Pt(9), RGBColor(0x6E, 0x6E, 0x73)

    rows = form_rows(name, policy, profile, extra)
    table = doc.add_table(rows=len(rows), cols=4)
    table.style = "Table Grid"
    for r, cells in enumerate(rows):
        line = table.rows[r].cells
        for c, cell in enumerate(cells):
            label, value = line[c * 2], line[c * 2 + 1]
            if len(cells) == 1:  # 一行只有一格：值占满后三列
                value = value.merge(line[3])
            label.text = cell["label"]
            label.paragraphs[0].runs[0].bold = True
            shade = OxmlElement("w:shd")
            shade.set(qn("w:val"), "clear")
            shade.set(qn("w:fill"), "F2F2F5")
            label._tc.get_or_add_tcPr().append(shade)
            value.text = cell["value"]
        table.rows[r].height = Pt(30)
    doc.add_paragraph()
    doc.add_paragraph("申请人（签字）：____________　　　　日期：______ 年 ____ 月 ____ 日")
    doc.add_paragraph("代办人（签字）：____________　　　　与申请人关系：____________")
    tail = doc.add_paragraph().add_run(f"生成日期：{cn_today().isoformat()}。原文：{policy.url}")
    tail.font.size, tail.font.color.rgb = Pt(8), RGBColor(0x8E, 0x8E, 0x93)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


# ---------- 上架推送（B4-40） ----------


def push_policy(db: Session, policy: Policy) -> int:
    """新政策上架：推送给匹配结果是「符合」「可能符合」、授权过信息的居民，同一户只推一次。返回推了几位。不 commit。"""
    if policy.audience != "居民" or policy.status != PUBLISHED or not policy.conditions:
        return 0
    pushed = set(db.scalars(select(PolicyPush.resident_id).where(PolicyPush.policy_id == policy.id)))
    ids = db.scalars(select(PolicyConsent.resident_id).where(PolicyConsent.revoked_at.is_(None)).distinct()).all()
    today, count = cn_today(), 0
    for rid in sorted(set(ids) - pushed):
        resident = db.get(Resident, rid)
        if not resident or not resident.activated:
            continue
        m = match(policy.conditions, profile_of(db, resident), today)
        if m.result not in PUSH_RESULTS:
            continue
        body = f"{policy.summary}。" + (
            "按您授权的信息看，您符合条件" if m.result == "符合" else f"您可能符合，{m.reason}"
        )
        notify.send(
            db,
            biz="policy",
            title=f"新政策：{policy.name}",
            body=f"{body}。点开看条件和材料，以原文和窗口为准。",
            link=f"/s/policy/p/{policy.code}",
            channels=("app",),
            resident=resident,
        )
        db.add(PolicyPush(policy_id=policy.id, resident_id=rid, result=m.result))
        count += 1
    db.flush()
    return count


# ---------- 到期下架（B5-43） ----------


@jobs.daily("policy.expire", JOB_TIMES["policy.expire"])
def expire(db: Session, now: datetime) -> int:
    """过了失效日期的上架政策自动下架（docs/policy.md 第 5 节）。已在「我的申请」里的保留，显示已下架。"""
    today = cn_date(now)
    rows = db.scalars(select(Policy).where(Policy.status == PUBLISHED, Policy.effective_to < today)).all()
    for p in rows:
        p.status = "下架"
        p.review = (f"{today.isoformat()} 过了失效日期自动下架；" + p.review)[:200]
    return len(rows)


# ---------- 我的申请提醒（B5-44） ----------


@jobs.daily("policy.remind", JOB_TIMES["policy.remind"])
def remind(db: Session, now: datetime) -> int:
    """到了提醒日期、还没结果的申请发站内信，一个日期只提醒一次。"""
    today = cn_date(now)
    rows = db.scalars(
        select(PolicyApplication).where(
            PolicyApplication.remind_on <= today,
            PolicyApplication.reminded_at.is_(None),
            PolicyApplication.status.not_in(APPLICATION_DONE),
        )
    ).all()
    for a in rows:
        resident = db.get(Resident, a.resident_id)
        notify.send(
            db,
            biz="policy",
            title=f"该看看「{a.policy.name}」的申请了",
            body=f"您记的进度是「{a.status}」" + (f"，备注：{a.note}" if a.note else "") + "。办完了记得更新一下。",
            link=f"/s/policy/p/{a.policy.code}",
            channels=("app",),
            resident=resident,
        )
        a.reminded_at = now
    return len(rows)


# ---------- 原文链接巡检（B3-48） ----------

LINK_TRANSPORT: httpx.BaseTransport | None = None  # 测试里换成 httpx.MockTransport


def check_url(http: httpx.Client, url: str) -> tuple[str, int | None, str]:
    """打开一次原文链接：(正常 / 链接失效 / 无法自动检查, HTTP 状态码, 说明)。"""
    host = urlparse(url).hostname or ""
    if host in LINK_NO_AUTO_HOSTS:
        return "无法自动检查", None, "这个网站不让脚本访问（412），请人用浏览器打开确认"
    try:
        r = http.get(url, follow_redirects=True)
    except httpx.TimeoutException:
        return "链接失效", None, f"{LINK_TIMEOUT_SECONDS} 秒没打开"
    except httpx.HTTPError as e:  # 连不上本身就是巡检结果，记下来
        return "链接失效", None, f"连不上：{type(e).__name__}"
    if r.status_code == 412:
        return "无法自动检查", 412, "网站对脚本返回 412，请人用浏览器打开确认"
    if r.status_code < 400:
        return "正常", r.status_code, ""
    return "链接失效", r.status_code, f"返回 {r.status_code}"


def latest_checks(db: Session) -> dict[int, list[PolicyLinkCheck]]:
    """政策编号 → 巡检记录（新的在前）。"""
    out: dict[int, list[PolicyLinkCheck]] = {}
    for c in db.scalars(select(PolicyLinkCheck).order_by(PolicyLinkCheck.id.desc())):
        out.setdefault(c.policy_id, []).append(c)
    return out


def fail_streak(checks: list[PolicyLinkCheck]) -> int:
    n = 0
    for c in checks:
        if c.result != "链接失效":
            break
        n += 1
    return n


@jobs.daily("policy.links", JOB_TIMES["policy.links"])
def check_links(db: Session, now: datetime) -> int:
    """每条上架政策每 7 天查一次原文链接；新查出失效的给政策库管理员发站内信，不自动下架。"""
    history = latest_checks(db)
    due = [
        p
        for p in db.scalars(select(Policy).where(Policy.status == PUBLISHED).order_by(Policy.code))
        if p.url and (p.id not in history or history[p.id][0].checked_at <= now - timedelta(days=LINK_CHECK_DAYS))
    ]
    broken = []
    with httpx.Client(transport=LINK_TRANSPORT, timeout=LINK_TIMEOUT_SECONDS) as http:
        for p in due:
            result, status, detail = check_url(http, p.url)
            db.add(
                PolicyLinkCheck(
                    policy_id=p.id, url=p.url, checked_at=now, result=result, http_status=status, detail=detail
                )
            )
            if result == "链接失效":
                broken.append(p)
    if broken:
        names = "、".join(f"{p.code} {p.name}" for p in broken[:5]) + (
            f" 等 {len(broken)} 条" if len(broken) > 5 else ""
        )
        for s in db.scalars(select(Staff).where(Staff.role == "manager", Staff.active)):
            notify.send(
                db,
                biz="policy",
                title=f"政策原文链接打不开：{len(broken)} 条",
                body=f"{names}。不会自动下架，请到「政策库 › 链接巡检」看看。",
                link="/policies?links=1",
                channels=("app",),
                staff=s,
            )
    return len(due)


def link_report(db: Session) -> dict:
    """后台「链接巡检」：每条上架政策最近一次结果，失效的在前。"""
    history = latest_checks(db)
    items = []
    for p in db.scalars(select(Policy).where(Policy.status == PUBLISHED).order_by(Policy.code)):
        checks = history.get(p.id, [])
        last = checks[0] if checks else None
        streak = fail_streak(checks)
        items.append(
            {
                "id": p.id,
                "code": p.code,
                "name": p.name,
                "url": p.url,
                "result": last.result if last else "还没查",
                "http_status": last.http_status if last else None,
                "detail": last.detail if last else "",
                "checked_at": iso(last.checked_at) if last else None,
                "fail_streak": streak,
                "confirm": streak >= LINK_FAIL_WEEKS,
            }
        )
    order = {"链接失效": 0, "无法自动检查": 1, "还没查": 2, "正常": 3}
    items.sort(key=lambda x: (order[x["result"]], -x["fail_streak"], x["code"]))
    counts = {k: sum(i["result"] == k for i in items) for k in (*LINK_RESULTS, "还没查")}
    return {"counts": counts, "items": items, "every_days": LINK_CHECK_DAYS}
