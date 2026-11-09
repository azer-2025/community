"""AI 店长 · 销售数据导入（B2-56，docs/rules/shop.md、docs/shop-data.md 第 3 节）。

读文件（.xlsx / .csv）→ 在前几行找表头、定格式 → 按列名取各字段 → 跳过合计行 → 按统计期分组。
预览和确认导入用同一个 plan()：预览只算不写，确认时带上预览返回的文件指纹，保证导入的就是预览过的那个文件。
"""

import csv
import hashlib
import io
import zipfile
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from fastapi import HTTPException
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.merchant import MerchantStore
from ..models.shop import ShopProduct, ShopSale, ShopSalesPeriod, ShopStock
from ..rules.shop import FIELDS, FORMATS, HEADER_SEARCH_ROWS, IMPORT_MAX_MB, IMPORT_MAX_ROWS, SKIP_NAMES

REQUIRED = [k for k, (_, required, _) in FIELDS.items() if required]


def digest(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def read_table(raw: bytes, filename: str) -> list[list]:
    """文件 → 一行一个列表。xlsx 取第一个工作表；csv 先按 UTF-8 读，不行再按 GBK（Excel 存的中文 CSV 常是 GBK）。"""
    if len(raw) > IMPORT_MAX_MB * 1024 * 1024:
        raise HTTPException(400, f"文件不能超过 {IMPORT_MAX_MB} MB")
    name = filename.lower()
    if name.endswith(".xlsx"):
        try:
            sheet = load_workbook(io.BytesIO(raw), read_only=True, data_only=True).worksheets[0]
        except (zipfile.BadZipFile, InvalidFileException, KeyError, ValueError) as e:  # 不是 xlsx、文件损坏
            raise HTTPException(400, "这个 Excel 打不开，请从收银系统重新导出一次") from e
        return [list(r) for r in sheet.iter_rows(values_only=True)]
    if name.endswith(".csv"):
        for encoding in ("utf-8-sig", "gbk"):
            try:
                return list(csv.reader(io.StringIO(raw.decode(encoding))))
            except UnicodeDecodeError:
                continue
        raise HTTPException(400, "CSV 的文字编码认不出，请另存为 UTF-8 或直接导出 Excel")
    raise HTTPException(400, "只支持 .xlsx 和 .csv；老的 .xls 请在 Excel 里另存为 .xlsx")


def _text(v) -> str:
    return "" if v is None else str(v).strip()


@dataclass
class Header:
    line: int  # 表头在第几行（从 1 数）
    format: str
    columns: dict[str, list[int]]  # 平台字段 → 列号，按别名先后（分类可能有大类、小类两列）
    ignored: list[str]


def find_header(rows: list[list]) -> Header:
    for i, row in enumerate(rows[:HEADER_SEARCH_ROWS]):
        names = [_text(v) for v in row]
        for fmt in FORMATS:
            columns: dict[str, list[int]] = {}
            for key, (_, _, aliases) in FIELDS.items():
                # 按别名的先后排：同时有「条码」「货号」时先取条码
                cols = [j for alias in aliases.get(fmt, ()) for j, n in enumerate(names) if n == alias]
                if cols:
                    columns[key] = cols
            if all(k in columns for k in REQUIRED):
                used = {j for cols in columns.values() for j in cols}
                return Header(i + 1, fmt, columns, [n for j, n in enumerate(names) if n and j not in used])
    seen = "、".join(n for n in (_text(v) for v in (rows[0] if rows else [])) if n) or "（空）"
    need = "、".join(FIELDS[k][0] for k in REQUIRED)
    raise HTTPException(
        400,
        f"没认出这是哪种收银系统的报表：前 {HEADER_SEARCH_ROWS} 行里没找到同时有{need}的表头。第一行是：{seen}",
    )


def _number(v, what: str, line: int) -> Decimal:
    try:
        return Decimal(_text(v).replace(",", "").replace("¥", "").replace("￥", "") or "0")
    except InvalidOperation as e:
        raise HTTPException(400, f"第 {line} 行的{what}「{_text(v)}」不是数字") from e


def _date(v, line: int) -> date:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    try:
        return date.fromisoformat(_text(v).replace("/", "-"))
    except ValueError as e:
        raise HTTPException(400, f"第 {line} 行的日期「{_text(v)}」看不懂，请写成 2026-11-08") from e


@dataclass
class Line:
    line: int
    name: str
    code: str
    category: str
    quantity: int
    amount_fen: int
    price_fen: int | None
    stock: int | None
    day: date | None
    rounded: bool = False


def parse(rows: list[list]) -> tuple[Header, list[Line]]:
    header = find_header(rows)
    cols = header.columns

    def cell(row: list, key: str):
        for j in cols.get(key, []):
            if j < len(row) and _text(row[j]):
                return row[j]
        return None

    lines = []
    for i, row in enumerate(rows[header.line :], start=header.line + 1):
        name = _text(cell(row, "name"))
        if not name or name in SKIP_NAMES:
            continue
        qty = _number(cell(row, "quantity"), "销量", i)
        amount = _number(cell(row, "amount"), "销售金额", i)
        price, stock = cell(row, "price"), cell(row, "stock")
        category = "/".join(_text(row[j]) for j in cols.get("category", []) if j < len(row) and _text(row[j]))
        q = int(qty.to_integral_value(ROUND_HALF_UP))
        lines.append(
            Line(
                line=i,
                name=name[:80],
                code=_text(cell(row, "code"))[:40],
                category=category[:40],
                quantity=q,
                amount_fen=int((amount * 100).to_integral_value(ROUND_HALF_UP)),
                price_fen=int((_number(price, "单价", i) * 100).to_integral_value(ROUND_HALF_UP)) if price else None,
                stock=int(_number(stock, "库存", i).to_integral_value(ROUND_HALF_UP)) if stock is not None else None,
                day=_date(cell(row, "date"), i) if "date" in cols else None,
                rounded=q != qty,
            )
        )
    if not lines:
        raise HTTPException(400, "表头下面没有商品行")
    if len(lines) > IMPORT_MAX_ROWS:
        raise HTTPException(400, f"一次最多导入 {IMPORT_MAX_ROWS} 行，这个文件有 {len(lines)} 行，请分几次导出")
    return header, lines


@dataclass
class Period:
    start: date
    end: date
    lines: list[Line] = field(default_factory=list)
    replaces: ShopSalesPeriod | None = None


def plan(db: Session, store: MerchantStore, raw: bytes, filename: str, start: date | None, end: date | None):
    """算出要导入什么：(表头, 统计期列表, 要新建的商品名, 提示)。不写库。"""
    header, lines = parse(read_table(raw, filename))
    if header.format == "template":
        if any(x.day is None for x in lines):
            bad = next(x.line for x in lines if x.day is None)
            raise HTTPException(400, f"第 {bad} 行没写日期：标准模板每行都要写是哪天的")
        days = sorted({x.day for x in lines})
        periods = [Period(d, d, [x for x in lines if x.day == d]) for d in days]
    else:
        if not start or not end:
            raise HTTPException(400, f"{FORMATS[header.format]}的报表是一段时间的汇总，请选这份文件是哪天到哪天的")
        if end < start:
            raise HTTPException(400, "结束日期不能早于开始日期")
        periods = [Period(start, end, lines)]
    source = header.format
    for p in periods:
        p.replaces = db.scalar(
            select(ShopSalesPeriod).where(
                ShopSalesPeriod.store_id == store.id,
                ShopSalesPeriod.start_date == p.start,
                ShopSalesPeriod.end_date == p.end,
                ShopSalesPeriod.source == source,
            )
        )
    products = db.scalars(select(ShopProduct).where(ShopProduct.store_id == store.id)).all()
    known_codes = {p.barcode for p in products if p.barcode}
    known_names = {p.name for p in products}
    new = sorted({x.name for x in lines if not (x.code and x.code in known_codes) and x.name not in known_names})
    notes = []
    if rounded := [x.line for x in lines if x.rounded]:
        notes.append(
            f"有 {len(rounded)} 行销量不是整数（如按斤卖的），已四舍五入：第 {'、'.join(map(str, rounded[:5]))} 行"
        )
    if header.ignored:
        notes.append(f"这些列用不上，没导入：{'、'.join(header.ignored)}")
    return header, periods, new, notes


def apply(
    db: Session, store: MerchantStore, header: Header, periods: list[Period], user_id: int
) -> list[ShopSalesPeriod]:
    """按 plan() 的结果写库：同一统计期之前导入的先删掉（覆盖），商品没有的新建，库存记在统计期最后一天。"""
    products = {p.name: p for p in db.scalars(select(ShopProduct).where(ShopProduct.store_id == store.id))}
    by_code = {p.barcode: p for p in products.values() if p.barcode}
    created = []
    for p in periods:
        if p.replaces:
            db.execute(ShopStock.__table__.delete().where(ShopStock.period_id == p.replaces.id))
            db.delete(p.replaces)
            db.flush()
        period = ShopSalesPeriod(
            store_id=store.id, start_date=p.start, end_date=p.end, source=header.format, uploaded_by=user_id
        )
        db.add(period)
        db.flush()
        for x in p.lines:
            product = (by_code.get(x.code) if x.code else None) or products.get(x.name)
            if not product:
                product = ShopProduct(
                    store_id=store.id, name=x.name, barcode=x.code, category=x.category, price_fen=x.price_fen
                )
                db.add(product)
                db.flush()
                products[x.name] = product
                if x.code:
                    by_code[x.code] = product
            else:
                if x.price_fen is not None:
                    product.price_fen = x.price_fen
                if x.code and not product.barcode:  # 按名称对上的老商品，补上条码，下次按条码对
                    product.barcode = x.code
                    by_code[x.code] = product
                if x.category and not product.category:
                    product.category = x.category
            period.sales.append(ShopSale(product_id=product.id, quantity=x.quantity, amount_fen=x.amount_fen))
            if x.stock is not None:
                stock = db.scalar(
                    select(ShopStock).where(ShopStock.product_id == product.id, ShopStock.on_date == p.end)
                )
                if stock:
                    stock.quantity, stock.period_id = x.stock, period.id
                else:
                    db.add(ShopStock(product_id=product.id, on_date=p.end, quantity=x.stock, period_id=period.id))
        created.append(period)
    return created
