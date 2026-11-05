"""政策库（B2-38～B2-41）：条目校验、结构化条件校验、上下架条件、Excel 导入。

后台录入和 Excel 导入走同一套校验：都先把一条政策整理成「表头 → 文字」，再用 `clean_policy`、`check_condition`、
`check_material`、`check_channel` 检查。格式见 docs/policy.md，取值见 docs/rules/policy.md。
"""

import hashlib
import io
import re
import zipfile
from dataclasses import dataclass, field
from datetime import date, datetime

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils.exceptions import InvalidFileException
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..models.policy import Policy, PolicyChannel, PolicyCondition, PolicyMaterial
from ..rules.policy import (
    AUDIENCES,
    CHANNEL_MODES,
    FIELDS,
    IMPORT_MAX_MB,
    OPS,
    PAYOUTS,
    PUBLISHED,
    REGIONS,
    SOURCES,
    STATUS_FLOW,
    TOPICS,
)
from ..timeutil import cn_today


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
