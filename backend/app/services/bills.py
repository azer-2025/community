"""物业账单导入（A2-59，D-107、D-130）：物业收费软件导出的 Excel → 逐行校验 → 预览 → 确认后写库。

- 按「楼栋-单元-房号」对 B 的房屋台账：「1栋」「1」「1号楼」都认成 1 栋，「0302」「302」「302室」都认成 302；
  房号也可以整个写在「房号」一列里，如「1-2-302」「1栋2单元0302」。对不上的行列出来、不导入。
- 一笔账单 = 一套房 × 一种费用 × 一个计费周期。系统里已有：待缴的按新表更新金额、到期日；已缴的不改。
- 「已收」等于「应收」的是在物业前台交过的，记成前台已缴；部分已收的，居民只需缴剩下的。
- 表里同时有面积和单价时核对「应收 = 面积 × 单价 × 月数」。
"""

import csv
import hashlib
import io
import re
import zipfile
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils.exceptions import InvalidFileException
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..models.bills import Bill, BillImport
from ..models.houses import House
from ..models.staff import Staff
from ..rules.bills import AMOUNT_MAX_YUAN, FEE_TYPES, PERIOD_MAX_MONTHS
from ..timeutil import cn_day_start, utcnow

IMPORT_MAX_MB = 5
IMPORT_MAX_ROWS = 5000  # 一次导入的行数上限（技术上限：试点 1 千多户，每户几种费用）
TEMPLATE_NAME = "物业账单导入模板.xlsx"

# (表头, 字段, 必填, 说明)；表头也认 ALIASES 里的写法（物业收费软件导出的叫法）
COLUMNS = [
    ("楼栋", "building", False, "如 1栋、1；房号整个写在「房号」里时可以不填"),
    ("单元", "unit", False, "如 2、2单元"),
    ("房号", "room", True, "如 0302、302；也可以整个写成 1-2-302 或 1栋2单元0302"),
    ("费用类型", "fee_type", False, f"{' / '.join(FEE_TYPES)}；不填按导入时选的"),
    ("计费起月", "start", True, "如 2026-10、2026年10月；也可以写一列「计费起止月」：2026-10~2026-12"),
    ("计费止月", "end", False, "只有一个月的可以不填"),
    ("面积", "area", False, "平方米；和单价一起填时核对金额"),
    ("单价", "price", False, "元/㎡·月"),
    ("应收", "amount", True, "元，两位小数"),
    ("已收", "paid", False, "元；在物业前台已经交了的，等于应收就记成前台已缴"),
    ("收款日期", "paid_on", False, "前台收款的日期"),
    ("到期日", "due", False, "如 2026-11-30；不填按导入时选的"),
]
ALIASES = {
    "楼号": "楼栋",
    "楼宇": "楼栋",
    "单元号": "单元",
    "房间号": "房号",
    "房屋": "房号",
    "收费项目": "费用类型",
    "费用名称": "费用类型",
    "起始月": "计费起月",
    "开始月份": "计费起月",
    "结束月份": "计费止月",
    "建筑面积": "面积",
    "应收金额": "应收",
    "已收金额": "已收",
    "实收": "已收",
    "截止日期": "到期日",
}
SPAN_HEADER = "计费起止月"
REQUIRED = [title for title, _, required, _ in COLUMNS if required]


def _text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d")
    return str(value).strip()


@dataclass
class RawRow:
    line: int
    values: dict[str, object]  # 字段 → 单元格原值（日期可能是 datetime）


def read_table(filename: str, raw: bytes) -> list[RawRow]:
    """读 .xlsx / .csv，按表头名取列（顺序随意，多出的列不管），跳过整行空白。"""
    if len(raw) > IMPORT_MAX_MB * 1024 * 1024:
        raise HTTPException(413, f"文件超过 {IMPORT_MAX_MB} MB，请分成几个文件导入")
    name = filename.lower()
    if name.endswith(".xls"):
        raise HTTPException(415, "不支持旧版 .xls 文件，请在 Excel 或 WPS 里「另存为」.xlsx 后再上传")
    if name.endswith(".xlsx"):
        try:
            wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        except (zipfile.BadZipFile, InvalidFileException, KeyError, ValueError, OSError) as e:
            raise HTTPException(400, "读不了这个文件，请保存为 .xlsx 再上传") from e
        cells = [list(r) for r in wb.worksheets[0].iter_rows(values_only=True)]
        wb.close()
    elif name.endswith(".csv"):
        for encoding in ("utf-8-sig", "gbk"):
            try:
                text = raw.decode(encoding)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise HTTPException(400, "CSV 文件的编码认不出，请保存为 UTF-8 或用 Excel 模板")
        cells = list(csv.reader(io.StringIO(text)))
    else:
        raise HTTPException(415, "只能导入 .xlsx 或 .csv 文件")
    if not cells:
        raise HTTPException(400, "文件是空的")

    header = [ALIASES.get(_text(h), _text(h)) for h in cells[0]]
    missing = [h for h in REQUIRED if h not in header and not (h == "计费起月" and SPAN_HEADER in header)]
    if missing:
        raise HTTPException(400, f"表头缺少「{'」「'.join(missing)}」，第一行是表头，可以下载模板对照")
    index = {key: header.index(title) for title, key, *_ in COLUMNS if title in header}
    if SPAN_HEADER in header:
        index["span"] = header.index(SPAN_HEADER)

    rows = []
    for line, row in enumerate(cells[1:], start=2):
        values = {key: row[i] if i < len(row) else None for key, i in index.items()}
        if any(_text(v) for v in values.values()):
            rows.append(RawRow(line, values))
    if not rows:
        raise HTTPException(400, "表里没有数据，第一行表头下面从第二行开始填")
    if len(rows) > IMPORT_MAX_ROWS:
        raise HTTPException(400, f"一次最多导入 {IMPORT_MAX_ROWS} 行，这个文件有 {len(rows)} 行，请分成几个文件")
    return rows


def digest(raw: bytes) -> str:
    """文件指纹：确认导入时带上预览返回的指纹，保证导入的就是预览过的那个文件。"""
    return hashlib.sha256(raw).hexdigest()


# ---- 单元格 → 值 ----

MONTH = re.compile(r"(\d{4})\s*(?:年|-|/|\.)?\s*(\d{1,2})\s*月?")


def month_of(value) -> date | None:
    """2026-10、2026/10、2026年10月、202610、Excel 日期 → 那个月的 1 号；认不出返回 None。"""
    if isinstance(value, datetime | date):
        return date(value.year, value.month, 1)
    day = day_of(value)  # 写成了某一天（2026-10-01）的，取那个月
    if day:
        return date(day.year, day.month, 1)
    match = MONTH.fullmatch(_text(value))
    if not match or not 1 <= int(match.group(2)) <= 12:
        return None
    return date(int(match.group(1)), int(match.group(2)), 1)


def span_of(value) -> tuple[date | None, date | None]:
    """计费起止月写在一列：2026-10~2026-12、2026年10–12月、2026-10至2026-12。"""
    text = _text(value)
    short = re.fullmatch(r"(\d{4})年(\d{1,2})\s*[–—~\-至]\s*(\d{1,2})月", text)
    if short:
        y, a, b = map(int, short.groups())
        return (date(y, a, 1) if 1 <= a <= 12 else None), (date(y, b, 1) if 1 <= b <= 12 else None)
    parts = re.split(r"\s*(?:~|～|—|–|至|到)\s*", text)
    if len(parts) == 1:
        return month_of(text), month_of(text)
    return month_of(parts[0]), month_of(parts[1])


def day_of(value) -> date | None:
    if isinstance(value, datetime | date):
        return date(value.year, value.month, value.day)
    match = re.fullmatch(r"(\d{4})\s*(?:年|-|/|\.)\s*(\d{1,2})\s*(?:月|-|/|\.)\s*(\d{1,2})\s*日?", _text(value))
    if not match:
        return None
    try:
        return date(*map(int, match.groups()))
    except ValueError:
        return None


def yuan_to_fen(value) -> int | None:
    """「483.84」「¥483.84」「1,234.5」→ 分；认不出或超过两位小数返回 None。"""
    text = _text(value).replace(",", "").replace("，", "").removeprefix("¥").removeprefix("￥").removesuffix("元")
    try:
        amount = Decimal(text)
    except InvalidOperation:
        return None
    fen = amount * 100
    return int(fen) if fen == fen.to_integral_value() else None


def months_between(start: date, end: date) -> int:
    return (end.year - start.year) * 12 + end.month - start.month + 1


def period_label(start: date, end: date) -> str:
    """2026年10月 / 2026年10–12月 / 2026年11月–2027年1月。"""
    if start == end:
        return f"{start.year}年{start.month}月"
    if start.year == end.year:
        return f"{start.year}年{start.month}–{end.month}月"
    return f"{start.year}年{start.month}月–{end.year}年{end.month}月"


def money(fen: int) -> str:
    return f"{fen / 100:,.2f}"


# ---- 房号 ----


def _num(text: str) -> str:
    """去掉后缀和前导 0：「1栋」「1号楼」→ 1，「0302」「302室」→ 302；不是数字的原样（如「联调楼」）。"""
    text = re.sub(r"(栋|幢|号楼|楼|单元|室|号)$", "", text.strip())
    return str(int(text)) if text.isdigit() else text


def house_key(building: str, unit: str, room: str) -> tuple[str, str, str]:
    return (_num(building), _num(unit), _num(room))


WHOLE_ROOM = [
    re.compile(r"(?P<b>[^-]+?)-(?P<u>[^-]+?)-(?P<r>[^-]+)"),  # 1-2-302
    re.compile(r"(?P<b>.+?(?:栋|幢|号楼))(?P<u>\d+)单元(?P<r>\d+)室?"),  # 1栋2单元0302
]


def split_room(text: str) -> tuple[str, str, str] | None:
    for pattern in WHOLE_ROOM:
        match = pattern.fullmatch(text.strip())
        if match:
            return match["b"], match["u"], match["r"]
    return None


# ---- 一行 ----


@dataclass
class Row:
    line: int
    house_text: str = ""
    house_id: int | None = None
    fee_type: str = ""
    start: date | None = None
    end: date | None = None
    amount_fen: int = 0
    paid_fen: int = 0
    paid_on: date | None = None
    due: date | None = None
    calc: str = ""
    status: str = "add"  # add 新账单 / update 更新待缴账单 / skip 不变 / error 有错不导入
    errors: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    @property
    def key(self) -> tuple:
        return (self.house_id, self.fee_type, self.start, self.end)

    def out(self) -> dict:
        return {
            "line": self.line,
            "house": self.house_text,
            "fee_type": self.fee_type,
            "period": period_label(self.start, self.end) if self.start and self.end else "",
            "amount": money(self.amount_fen),
            "paid": money(self.paid_fen),
            "due_date": self.due.isoformat() if self.due else None,
            "status": self.status,
            "errors": self.errors,
            "notes": self.notes,
        }


class ImportPlan:
    """一次导入的逐行结果；`write` 按结果写库。fee_type、due 是导入时选的默认值，表里有就用表里的。"""

    def __init__(self, db: Session, raw_rows: list[RawRow], fee_type: str, due: date):
        if fee_type not in FEE_TYPES:
            raise HTTPException(400, f"费用类型只能是 {' / '.join(FEE_TYPES)}")
        houses = db.scalars(select(House).options(selectinload(House.building))).all()
        self.houses: dict[tuple, House] = {}
        ambiguous: set[tuple] = set()
        for h in houses:
            key = house_key(h.building.name, h.unit, h.room)
            if key in self.houses:
                ambiguous.add(key)
            self.houses[key] = h
        for key in ambiguous:  # 去掉前导 0 后撞了的（如台账里同时有 0302 和 302），只认原样写法
            del self.houses[key]
        self.exact = {(h.building.name, h.unit, h.room): h for h in houses}
        self.existing = {(b.house_id, b.fee_type, b.period_start, b.period_end): b for b in db.scalars(select(Bill))}
        self.rows = [self._row(r, fee_type, due) for r in raw_rows]
        seen: dict[tuple, int] = {}
        for row in self.rows:
            if not row.errors:
                if row.key in seen:
                    row.errors.append(f"和第 {seen[row.key]} 行是同一套房、同一种费用、同一个周期")
                else:
                    seen[row.key] = row.line
                    self._compare(row)
            if row.errors:
                row.status = "error"

    def _house(self, row: Row, v: dict) -> None:
        building, unit, room = _text(v.get("building")), _text(v.get("unit")), _text(v.get("room"))
        if room and not building and not unit:
            parts = split_room(room)
            if not parts:
                row.house_text = room
                row.errors.append("房号要写成「1-2-302」「1栋2单元0302」，或者分开填楼栋、单元、房号")
                return
            building, unit, room = parts
        row.house_text = "-".join(x for x in (building, unit, room) if x)
        if not (building and unit and room):
            row.errors.append("楼栋、单元、房号要填全")
            return
        house = self.exact.get((building, unit, room)) or self.houses.get(house_key(building, unit, room))
        if house is None:
            row.errors.append("房屋台账里找不到这套房，先在房屋台账里补上或改对房号")
            return
        row.house_id, row.house_text = house.id, house.label

    def _row(self, raw: RawRow, fee_type: str, due: date) -> Row:
        v = raw.values
        row = Row(raw.line)
        self._house(row, v)

        row.fee_type = _text(v.get("fee_type")) or fee_type
        if row.fee_type not in FEE_TYPES:
            row.errors.append(f"费用类型「{row.fee_type}」只能是 {' / '.join(FEE_TYPES)}")

        if "span" in v and not _text(v.get("start")):
            row.start, row.end = span_of(v["span"])
            if not row.start or not row.end:
                row.errors.append(f"计费起止月「{_text(v['span'])}」看不懂，要写成 2026-10~2026-12")
        else:
            row.start = month_of(v.get("start"))
            row.end = month_of(v.get("end")) if _text(v.get("end")) else row.start
            if not row.start:
                row.errors.append(f"计费起月「{_text(v.get('start'))}」看不懂，要写成 2026-10")
            elif not row.end:
                row.errors.append(f"计费止月「{_text(v.get('end'))}」看不懂，要写成 2026-12")
        months = 0
        if row.start and row.end:
            months = months_between(row.start, row.end)
            if months < 1:
                row.errors.append("计费止月早于起月")
            elif months > PERIOD_MAX_MONTHS:
                row.errors.append(f"一笔账单最长 {PERIOD_MAX_MONTHS} 个月，这行是 {months} 个月")

        amount = yuan_to_fen(v.get("amount"))
        if amount is None:
            row.errors.append(f"应收「{_text(v.get('amount'))}」不是金额")
        elif not 0 < amount <= AMOUNT_MAX_YUAN * 100:
            row.errors.append(f"应收要大于 0、不超过 {AMOUNT_MAX_YUAN} 元")
        else:
            row.amount_fen = amount
        paid = yuan_to_fen(v.get("paid")) if _text(v.get("paid")) else 0
        if paid is None:
            row.errors.append(f"已收「{_text(v.get('paid'))}」不是金额")
        elif paid < 0 or (row.amount_fen and paid > row.amount_fen):
            row.errors.append("已收不能是负数，也不能多于应收")
        else:
            row.paid_fen = paid
        if _text(v.get("paid_on")):
            row.paid_on = day_of(v.get("paid_on"))
            if not row.paid_on:
                row.errors.append(f"收款日期「{_text(v.get('paid_on'))}」看不懂，要写成 2026-11-03")

        row.due = day_of(v.get("due")) if _text(v.get("due")) else due
        if not row.due:
            row.errors.append(f"到期日「{_text(v.get('due'))}」看不懂，要写成 2026-11-30")

        area, price = _text(v.get("area")).removesuffix("㎡"), _text(v.get("price"))
        if area and price and months > 0 and row.amount_fen:
            try:
                expect = Decimal(area) * Decimal(price) * months
            except InvalidOperation:
                row.errors.append(f"面积「{area}」或单价「{price}」不是数字")
            else:
                if abs(expect * 100 - row.amount_fen) >= 1:
                    row.errors.append(
                        f"应收 {money(row.amount_fen)} 元，和面积 × 单价 × {months} 个月 = {expect:.2f} 元对不上"
                    )
                else:
                    row.calc = f"{area}㎡ × {price} 元/㎡·月 × {months} 个月 = {money(row.amount_fen)} 元"
        if 0 < row.paid_fen < row.amount_fen:
            row.notes.append(f"前台已收 {money(row.paid_fen)} 元，居民还要缴 {money(row.amount_fen - row.paid_fen)} 元")
        if row.amount_fen and row.paid_fen == row.amount_fen:
            row.notes.append("已在前台收齐，记成前台已缴")
        return row

    def _compare(self, row: Row) -> None:
        bill = self.existing.get(row.key)
        if bill is None:
            return
        if bill.status == "paid":
            row.status = "skip"
            row.notes = [f"已经{'线上' if bill.paid_via == 'online' else '前台'}缴了，不改"]
            return
        changes = []
        if bill.amount_fen != row.amount_fen:
            changes.append(f"应收 {money(bill.amount_fen)} → {money(row.amount_fen)}")
        if bill.counter_paid_fen != row.paid_fen:
            changes.append(f"前台已收 {money(bill.counter_paid_fen)} → {money(row.paid_fen)}")
        if bill.due_date != row.due:
            changes.append(f"到期日 {bill.due_date:%m-%d} → {row.due:%m-%d}")
        if changes:
            row.status = "update"
            row.notes.insert(0, "已导入过，更新：" + "；".join(changes))
        else:
            row.status = "skip"
            row.notes = ["已导入过，没有变化"]

    def summary(self) -> dict:
        count = {s: sum(r.status == s for r in self.rows) for s in ("add", "update", "skip", "error")}
        return {
            "total": len(self.rows),
            "added": count["add"],
            "updated": count["update"],
            "skipped": count["skip"],
            "failed": count["error"],
            "houses": len({r.house_id for r in self.rows if r.status in ("add", "update")}),
        }

    def write(self, db: Session, staff: Staff, filename: str, file_digest: str) -> BillImport:
        s = self.summary()
        record = BillImport(
            filename=filename[:200],
            digest=file_digest,
            staff_id=staff.id,
            total=s["total"],
            added=s["added"],
            updated=s["updated"],
            skipped=s["skipped"],
            failed=s["failed"],
            problems=[
                {"line": r.line, "house": r.house_text, "reasons": r.errors} for r in self.rows if r.status == "error"
            ],
        )
        db.add(record)
        db.flush()
        now = utcnow()
        for row in self.rows:
            if row.status == "add":
                bill = Bill(house_id=row.house_id, fee_type=row.fee_type, period_start=row.start, period_end=row.end)
                db.add(bill)
            elif row.status == "update":
                bill = self.existing[row.key]
            else:
                continue
            bill.amount_fen, bill.counter_paid_fen, bill.due_date = row.amount_fen, row.paid_fen, row.due
            bill.calc = row.calc or bill.calc or ""
            bill.import_id, bill.updated_at = record.id, now
            if row.paid_fen == row.amount_fen:
                bill.status, bill.paid_via = "paid", "counter"
                bill.paid_at = cn_day_start(row.paid_on) if row.paid_on else now
        return record


def build_template() -> bytes:
    """账单导入模板：第一张表填数据（带两行示例），第二张表是每列的说明。"""
    wb = Workbook()
    ws = wb.active
    ws.title = "账单"
    ws.append([title for title, *_ in COLUMNS])
    ws.append(["1栋", "2", "0302", "物业服务费", "2026-10", "2026-12", 89.6, 1.8, 483.84, 0, None, "2026-11-30"])
    ws.append(["1栋", "2", "0302", "公摊水电", "2026-10", None, None, None, 23.56, 23.56, "2026-11-03", "2026-11-15"])
    bold = Font(bold=True)
    fill = PatternFill("solid", fgColor="EBF1FF")
    for cell in ws[1]:
        cell.font, cell.fill = bold, fill
    for col, width in zip("ABCDEFGHIJKL", [8, 6, 8, 12, 10, 10, 8, 8, 10, 10, 12, 12], strict=True):
        ws.column_dimensions[col].width = width
    for row in ws.iter_rows(min_row=2):
        for cell in row[:3]:
            cell.number_format = "@"  # 房号按文本，开头的 0 不丢
    info = wb.create_sheet("填写说明")
    info.append(["列", "必填", "说明"])
    for title, _, required, note in COLUMNS:
        info.append([title, "必填" if required else "", note])
    for cell in info[1]:
        cell.font, cell.fill = bold, fill
    info.column_dimensions["A"].width, info.column_dimensions["C"].width = 12, 60
    for row in info.iter_rows(min_row=2):
        row[2].alignment = Alignment(wrap_text=True)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
