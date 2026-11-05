"""房屋居民导入（B2-12～B2-15）：Excel 模板、读表、逐行校验、写入。

预览和确认走同一套校验（`ImportPlan`）；确认时按那一刻的数据库重新算一遍，预览之后别人新登记的居民也不会重复导入。
规则见 docs/rules/houses.md。
"""

import csv
import hashlib
import io
import re
import zipfile
from dataclasses import dataclass, field

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils.exceptions import InvalidFileException
from openpyxl.worksheet.datavalidation import DataValidation
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..models.houses import Building, House, Resident
from ..rules.houses import AREA_MAX, IMPORT_MAX_MB, IMPORT_MAX_ROWS, RELATIONS

# 表头、字段、最长字数（与 models/houses.py 的列宽一致）、模板列宽、填写要求
COLUMNS = [
    ("楼栋", "building", 40, 10, "必填，如 1栋（只写数字时自动补「栋」）"),
    ("单元", "unit", 10, 8, "必填，如 1（写成「1单元」也行）"),
    ("房号", "room", 10, 10, "必填，如 0301；开头的 0 要保留，模板里这一列已设成文本"),
    ("面积", "area", 0, 10, f"选填，建筑面积，单位 ㎡，不超过 {AREA_MAX}"),
    ("姓名", "name", 40, 12, "和手机号一起填；只登记空房屋时两项都不填"),
    ("手机号", "phone", 0, 14, "11 位、1 开头；居民用它在居民端登录绑定房屋"),
    ("关系", "relation", 0, 8, f"{' / '.join(RELATIONS)}；不填时房屋第一位居民算业主，其余算家属"),
]
HEADER = [c[0] for c in COLUMNS]
HEADER_ALIASES = {"手机": "手机号", "电话": "手机号", "联系电话": "手机号", "面积（㎡）": "面积", "面积(㎡)": "面积"}
TEMPLATE_ROWS = 5000  # 模板里预设文本格式和下拉框的行数
EXAMPLE = [
    ["1栋", "1", "0301", "89.5", "张三", "13800000000", "业主"],
    ["1栋", "1", "0301", "", "李四", "13900000000", "家属"],
    ["1栋", "1", "0302", "105.6", "", "", ""],
]
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def build_template() -> bytes:
    """第一张表填数据（只有表头，防止示例被一起导入）；第二张表是填写说明和示例。"""
    wb = Workbook()
    ws = wb.active
    ws.title = "房屋居民"
    head_font = Font(bold=True)
    head_fill = PatternFill("solid", fgColor="EEF1F5")
    ws.append(HEADER)
    for i, (_, key, _, width, _) in enumerate(COLUMNS, start=1):
        cell = ws.cell(row=1, column=i)
        cell.font, cell.fill = head_font, head_fill
        cell.alignment = Alignment(horizontal="center")
        letter = cell.column_letter
        ws.column_dimensions[letter].width = width
        if key in ("unit", "room", "phone"):  # 不设成文本，Excel 会把 0301 变成 301、手机号变成科学计数
            for row in range(2, TEMPLATE_ROWS + 2):
                ws.cell(row=row, column=i).number_format = "@"
    relation = DataValidation(type="list", formula1=f'"{",".join(RELATIONS)}"', allow_blank=True)
    relation.error, relation.errorTitle = f"关系只能选 {' / '.join(RELATIONS)}", "关系不对"
    ws.add_data_validation(relation)
    relation.add(f"G2:G{TEMPLATE_ROWS + 1}")
    ws.freeze_panes = "A2"

    guide = wb.create_sheet("填写说明")
    guide.column_dimensions["A"].width = 10
    guide.column_dimensions["B"].width = 64
    guide.append(["列", "填写要求"])
    for name, _, _, _, rule in COLUMNS:
        guide.append([name, rule])
    guide.append([])
    guide.append(["说明", f"在「房屋居民」表里每行填一位居民，一户有几位居民就填几行；一次最多 {IMPORT_MAX_ROWS} 行。"])
    guide.append(["", "上传后先看预览，确认无误再导入；系统里已登记过的居民（同一房屋同一手机号）会跳过。"])
    guide.append([])
    guide.append(["示例"])
    guide.append(HEADER)
    for row in EXAMPLE:
        guide.append(row)
    for row in (1, len(COLUMNS) + 6):
        for cell in guide[row]:
            cell.font, cell.fill = head_font, head_fill
    for row in guide.iter_rows(min_row=2, max_row=len(COLUMNS) + 4):
        row[1].alignment = Alignment(wrap_text=True, vertical="top")
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


@dataclass
class RawRow:
    line: int
    values: dict[str, str]
    room_was_number: bool = False


def _text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def read_table(filename: str, raw: bytes) -> list[RawRow]:
    """读上传的 .xlsx / .csv，按表头名取列（列的顺序可以和模板不同，多出的列不管），跳过整行空白。"""
    if len(raw) > IMPORT_MAX_MB * 1024 * 1024:
        raise HTTPException(400, f"文件超过 {IMPORT_MAX_MB} MB，请分成几个文件导入")
    name = filename.lower()
    if name.endswith(".xls"):
        raise HTTPException(400, "不支持旧版 .xls 文件，请在 Excel 或 WPS 里「另存为」.xlsx 后再上传")
    if name.endswith(".xlsx"):
        try:
            wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        except (zipfile.BadZipFile, InvalidFileException, KeyError, ValueError, OSError) as e:
            raise HTTPException(400, "读不了这个文件，请用下载的模板填好后保存为 .xlsx 再上传") from e
        cells = [list(r) for r in wb.worksheets[0].iter_rows(values_only=True)]
        wb.close()
    elif name.endswith(".csv"):
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            try:
                text = raw.decode("gbk")
            except UnicodeDecodeError as e:
                raise HTTPException(400, "CSV 文件的编码认不出，请保存为 UTF-8 或用 Excel 模板") from e
        cells = list(csv.reader(io.StringIO(text)))
    else:
        raise HTTPException(400, "只能导入 .xlsx 或 .csv 文件，请用下载的模板")

    if not cells:
        raise HTTPException(400, "文件是空的")
    header = [HEADER_ALIASES.get(_text(h), _text(h)) for h in cells[0]]
    missing = [h for h in HEADER if h not in header]
    if missing:
        raise HTTPException(400, f"表头缺少「{'」「'.join(missing)}」，请用下载的模板，第一行是表头")
    index = {key: header.index(title) for title, key, *_ in COLUMNS}

    def pick(cells_row: list, key: str):
        i = index[key]
        return cells_row[i] if i < len(cells_row) else None

    rows: list[RawRow] = []
    for line, cells_row in enumerate(cells[1:], start=2):
        values = {key: _text(pick(cells_row, key)) for key in index}
        if not any(values.values()):
            continue
        rows.append(RawRow(line, values, isinstance(pick(cells_row, "room"), int | float)))
    if not rows:
        raise HTTPException(400, "表里没有数据，第一行表头下面从第二行开始填")
    if len(rows) > IMPORT_MAX_ROWS:
        raise HTTPException(400, f"一次最多导入 {IMPORT_MAX_ROWS} 行，这个文件有 {len(rows)} 行，请分成几个文件")
    return rows


def digest(raw: bytes) -> str:
    """文件指纹：确认导入时带上预览返回的指纹，保证导入的就是预览过的那个文件。"""
    return hashlib.sha256(raw).hexdigest()


@dataclass
class Row:
    line: int
    building: str
    unit: str
    room: str
    area: float | None
    name: str
    phone: str
    relation: str
    status: str = "add"  # add 导入 / skip 跳过（已登记或重复的空房屋行）/ error 有错不导入
    new_house: bool = False
    errors: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    @property
    def key(self) -> tuple[str, str, str]:
        return (self.building, self.unit, self.room)

    def out(self) -> dict:
        return {
            "line": self.line,
            "building": self.building,
            "unit": self.unit,
            "room": self.room,
            "area": self.area,
            "name": self.name,
            "phone": self.phone,
            "relation": self.relation,
            "status": self.status,
            "new_house": self.new_house,
            "errors": self.errors,
            "notes": self.notes,
        }


def _normalize(raw: RawRow) -> Row:
    v = raw.values
    building, unit, room = v["building"], re.sub(r"单元$", "", v["unit"]), re.sub(r"室$", "", v["room"])
    phone = re.sub(r"[\s-]", "", v["phone"])
    if len(phone) == 13 and phone.startswith("86"):
        phone = phone[2:]
    if phone.startswith("+86"):
        phone = phone[3:]
    row = Row(raw.line, building, unit, room, None, v["name"], phone, v["relation"])
    if building.isdigit():
        row.building = f"{building}栋"
    for title, key, max_len, *_ in COLUMNS:
        value = getattr(row, key)
        if key in ("building", "unit", "room") and not value:
            row.errors.append(f"{title}没填")
        elif max_len and isinstance(value, str) and len(value) > max_len:
            row.errors.append(f"{title}超过 {max_len} 个字")
    if v["area"]:
        try:
            row.area = float(v["area"].removesuffix("㎡").removesuffix("平方米").strip())
        except ValueError:
            row.errors.append(f"面积「{v['area']}」不是数字")
        else:
            if not 0 < row.area <= AREA_MAX:
                row.errors.append(f"面积 {v['area']} 不在 0～{AREA_MAX} ㎡ 之间")
    if row.name and not row.phone:
        row.errors.append("填了姓名没填手机号")
    elif row.phone and not row.name:
        row.errors.append("填了手机号没填姓名")
    elif row.phone and not re.fullmatch(r"1\d{10}", row.phone):
        row.errors.append(f"手机号「{v['phone']}」不对，要 11 位、1 开头")
    if row.relation and row.relation not in RELATIONS:
        row.errors.append(f"关系「{row.relation}」只能是 {' / '.join(RELATIONS)}")
    if raw.room_was_number and not row.errors:
        row.notes.append("房号在表里是数字格式，开头的 0 可能被 Excel 去掉了，请核对")
    return row


class ImportPlan:
    """一次导入的逐行结果；`write` 按结果写库。"""

    def __init__(self, db: Session, raw_rows: list[RawRow]):
        self.buildings = {b.name: b for b in db.scalars(select(Building)).all()}
        self.houses = {
            (h.building.name, h.unit, h.room): h
            for h in db.scalars(
                select(House).options(selectinload(House.building), selectinload(House.residents))
            ).all()
        }
        self.rows = [_normalize(r) for r in raw_rows]
        first_area: dict[tuple, tuple[float, int]] = {}  # 房屋 → 表里第一次写的面积、行号
        first_line: dict[tuple, int] = {}  # 房屋 → 表里第一次出现的行号
        seen_phone: dict[tuple, int] = {}  # (房屋, 手机号) → 行号
        resident_count: dict[tuple, int] = {k: len(h.residents) for k, h in self.houses.items()}
        for row in self.rows:
            if row.errors:
                row.status = "error"
                continue
            house = self.houses.get(row.key)
            if row.area is not None:
                if row.key in first_area and abs(first_area[row.key][0] - row.area) > 0.01:
                    area, line = first_area[row.key]
                    row.errors.append(f"和第 {line} 行是同一房屋，面积不一样（第 {line} 行写的 {area:g} ㎡）")
                elif house and house.area and abs(house.area - row.area) > 0.01:
                    row.notes.append(f"系统里这户面积是 {house.area:g} ㎡，不会改")
            if row.phone:
                existing = next((r for r in house.residents if r.phone == row.phone), None) if house else None
                if (row.key, row.phone) in seen_phone:
                    row.errors.append(f"和第 {seen_phone[(row.key, row.phone)]} 行重复（同一房屋同一手机号）")
                elif existing:
                    row.status = "skip"
                    same = existing.name == row.name
                    row.notes.append("系统里已登记，跳过" + ("" if same else f"（登记的姓名是「{existing.name}」）"))
            elif house:
                row.status = "skip"
                row.notes.append("系统里已有这户，跳过")
            elif row.key in first_line:
                row.status = "skip"
                row.notes.append(f"和第 {first_line[row.key]} 行是同一房屋，跳过")
            if row.errors:
                row.status = "error"
                continue
            if row.area is not None:
                first_area.setdefault(row.key, (row.area, row.line))
            if row.phone:
                seen_phone[(row.key, row.phone)] = row.line
            if row.status == "add":
                row.new_house = house is None and row.key not in first_line
                if row.phone:
                    if not row.relation:
                        row.relation = "业主" if resident_count.get(row.key, 0) == 0 else "家属"
                        row.notes.append(f"关系没填，按{row.relation}登记")
                    resident_count[row.key] = resident_count.get(row.key, 0) + 1
            first_line.setdefault(row.key, row.line)

    def summary(self) -> dict:
        add = [r for r in self.rows if r.status == "add"]
        return {
            "total": len(self.rows),
            "houses": sum(r.new_house for r in add),
            "residents": sum(bool(r.phone) for r in add),
            "skipped": sum(r.status == "skip" for r in self.rows),
            "errors": sum(r.status == "error" for r in self.rows),
        }

    def write(self, db: Session) -> None:
        for row in self.rows:
            if row.status != "add":
                continue
            house = self.houses.get(row.key)
            if not house:
                building = self.buildings.get(row.building)
                if not building:
                    building = self.buildings[row.building] = Building(name=row.building)
                    db.add(building)
                house = self.houses[row.key] = House(
                    building=building, unit=row.unit, room=row.room, area=row.area or 0
                )
                db.add(house)
            if row.phone:
                house.residents.append(Resident(name=row.name, phone=row.phone, relation=row.relation))
