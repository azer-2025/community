"""AI 店长 · 销售数据导入（B2-56，docs/rules/shop.md、docs/shop-data.md 第 3 节）。

读文件（.xlsx / .csv）→ 在前几行找表头、定格式 → 按列名取各字段 → 跳过合计行 → 按统计期分组。
认不出商品报表时再认收款流水（饿了么、收钱码账单，docs/rules/shop.md「收款流水」）：一笔一行，按天算营业额、笔数和按小时的单数。
预览和确认导入用同一个 plan()：预览只算不写，确认时带上预览返回的文件指纹，保证导入的就是预览过的那个文件。
文件后半是周边好店订单（D-215）：居民下单、商户接单、商户端经营页的汇总。
"""

import csv
import hashlib
import io
import re
import zipfile
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from fastapi import HTTPException
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from ..models.houses import Resident
from ..models.merchant import MerchantStore
from ..models.shop import (
    ShopHourlyOrders,
    ShopOrder,
    ShopOrderItem,
    ShopProduct,
    ShopSale,
    ShopSalesPeriod,
    ShopStock,
)
from ..rules.merchant import STATUS
from ..rules.shop import (
    CANCEL_REASON_MAX,
    FIELDS,
    FORMATS,
    HEADER_SEARCH_ROWS,
    IMPORT_MAX_MB,
    IMPORT_MAX_ROWS,
    LEDGER_FIELDS,
    LEDGER_HEADER_ROWS,
    LEDGER_INCOME,
    LEDGER_SKIP,
    LEDGERS,
    MERCHANT_ACTIONS,
    ORDER_LINES_MAX,
    ORDER_MODES,
    ORDER_NOTE_MAX,
    ORDER_QTY_MAX,
    ORDER_STATUS,
    RESIDENT_CANCEL_FROM,
    SKIP_NAMES,
    SOURCES,
)
from ..timeutil import CN, cn_today, utcnow
from . import payments, shop_coupon, shop_money

REQUIRED = [k for k, (_, required, _) in FIELDS.items() if required]
LEDGER_REQUIRED = [k for k, (_, required, _) in LEDGER_FIELDS.items() if required]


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


def _match(rows: list[list], formats, fields: dict, required: list[str], search: int) -> Header | None:
    """在前 search 行里找表头：哪一行同时有某种格式的全部必填列，那一行就是表头，按它定格式。"""
    for i, row in enumerate(rows[:search]):
        names = [_text(v) for v in row]
        for fmt in formats:
            columns: dict[str, list[int]] = {}
            for key, (_, _, aliases) in fields.items():
                # 按别名的先后排：同时有「条码」「货号」时先取条码
                cols = [j for alias in aliases.get(fmt, ()) for j, n in enumerate(names) if n == alias]
                if cols:
                    columns[key] = cols
            if all(k in columns for k in required):
                used = {j for cols in columns.values() for j in cols}
                return Header(i + 1, fmt, columns, [n for j, n in enumerate(names) if n and j not in used])
    return None


def find_header(rows: list[list]) -> Header:
    """先认商品报表（美团收银、银豹、标准模板），认不出再认收款流水（饿了么、收钱码账单）。"""
    header = _match(rows, FORMATS, FIELDS, REQUIRED, HEADER_SEARCH_ROWS) or _match(
        rows, LEDGERS, LEDGER_FIELDS, LEDGER_REQUIRED, LEDGER_HEADER_ROWS
    )
    if header:
        return header
    seen = "、".join(n for n in (_text(v) for v in (rows[0] if rows else [])) if n) or "（空）"
    need = "、".join(FIELDS[k][0] for k in REQUIRED)
    need_ledger = "、".join(LEDGER_FIELDS[k][0] for k in LEDGER_REQUIRED)
    raise HTTPException(
        400,
        f"没认出这是哪种收银系统的报表：前 {HEADER_SEARCH_ROWS} 行里没找到同时有{need}的表头，"
        f"前 {LEDGER_HEADER_ROWS} 行里也没有带{need_ledger}的账单表头。第一行是：{seen}",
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


_TIME = re.compile(r"(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})日?\s*(\d{1,2})?:?(\d{2})?")


def _time(v, line: int) -> datetime:
    """账单里的交易时间（北京时间）：Excel 的日期时间，或「2026-11-08 12:30:45」「2026/11/8 12:30」这样的文字。"""
    if isinstance(v, datetime):
        return v.replace(tzinfo=CN)
    m = _TIME.match(_text(v))
    if not m:
        raise HTTPException(400, f"第 {line} 行的时间「{_text(v)}」看不懂")
    y, mo, d, h, mi = (int(x) if x else 0 for x in m.groups())
    try:
        return datetime(y, mo, d, h, mi, tzinfo=CN)
    except ValueError as e:
        raise HTTPException(400, f"第 {line} 行的时间「{_text(v)}」看不懂") from e


@dataclass
class Payment:
    """收款流水里算数的一笔。"""

    line: int
    at: datetime  # 账单上的时间（北京时间）
    amount_fen: int
    status: str


def parse_ledger(rows: list[list], header: Header) -> tuple[list[Payment], int]:
    """取算数的收款：有「收/支」列的只要收入，状态里有退款、关闭……的不要。返回 (收款, 跳过了几行)。"""
    cols = header.columns

    def cell(row: list, key: str):
        for j in cols.get(key, []):
            if j < len(row) and _text(row[j]):
                return row[j]
        return None

    out, skipped = [], 0
    for i, row in enumerate(rows[header.line :], start=header.line + 1):
        when = cell(row, "time")
        if when is None or not _TIME.match(_text(when)) and not isinstance(when, datetime):
            continue  # 空行、账单末尾的说明行
        direction, status = _text(cell(row, "direction")), _text(cell(row, "status"))
        if ("direction" in cols and direction != LEDGER_INCOME) or any(w in status for w in LEDGER_SKIP):
            skipped += 1
            continue
        amount = _number(cell(row, "amount"), "金额", i)
        fen = int((amount * 100).to_integral_value(ROUND_HALF_UP))
        if fen <= 0:
            skipped += 1
            continue
        out.append(Payment(i, _time(when, i), fen, status))
    if not out:
        raise HTTPException(400, "账单里没有算数的收款（只算收入、成功的；退款、关闭的不算）")
    if len(out) > IMPORT_MAX_ROWS:
        raise HTTPException(400, f"一次最多导入 {IMPORT_MAX_ROWS} 笔，这个文件有 {len(out)} 笔，请分几次导出")
    return out, skipped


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
    # 收款流水才有：这一天的营业额、笔数，按小时 {时: (笔数, 金额)}
    revenue_fen: int | None = None
    orders: int | None = None
    hours: dict[int, tuple[int, int]] = field(default_factory=dict)


def _ledger_periods(payments: list[Payment]) -> list[Period]:
    by_day: dict[date, Period] = {}
    for x in payments:
        d = x.at.date()
        p = by_day.setdefault(d, Period(d, d, revenue_fen=0, orders=0))
        p.revenue_fen += x.amount_fen
        p.orders += 1
        n, fen = p.hours.get(x.at.hour, (0, 0))
        p.hours[x.at.hour] = (n + 1, fen + x.amount_fen)
    return [by_day[d] for d in sorted(by_day)]


def plan(db: Session, store: MerchantStore, raw: bytes, filename: str, start: date | None, end: date | None):
    """算出要导入什么：(表头, 统计期列表, 要新建的商品名, 提示)。不写库。收款流水按交易时间分天，不用选日期。"""
    rows = read_table(raw, filename)
    header = find_header(rows)
    if header.format in LEDGERS:
        payments, skipped = parse_ledger(rows, header)
        periods = _ledger_periods(payments)
        _replaces(db, store, header.format, periods)
        notes = [f"{LEDGERS[header.format]}导出的是收款流水，没有商品明细：只算营业额、笔数，爆品和补货建议用不上"]
        if skipped:
            notes.append(f"有 {skipped} 行是支出、退款、关闭或没付成功的，不算")
        days = [p.start for p in periods]
        others = db.scalars(
            select(ShopSalesPeriod.source)
            .where(
                ShopSalesPeriod.store_id == store.id,
                ShopSalesPeriod.start_date <= days[-1],
                ShopSalesPeriod.end_date >= days[0],
                ShopSalesPeriod.source != header.format,
            )
            .distinct()
        ).all()
        if others:
            names = "、".join(SOURCES[x] for x in sorted(others))
            notes.append(f"这几天已经有{names}的数，营业额会加在一起；同一笔钱别两边都导")
        return header, periods, [], notes
    header, lines = parse(rows)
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
    _replaces(db, store, header.format, periods)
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


def _replaces(db: Session, store: MerchantStore, source: str, periods: list[Period]) -> None:
    """同一家门店、同一个统计期、同一个来源之前导入过的，这次导入会覆盖。"""
    for p in periods:
        p.replaces = db.scalar(
            select(ShopSalesPeriod).where(
                ShopSalesPeriod.store_id == store.id,
                ShopSalesPeriod.start_date == p.start,
                ShopSalesPeriod.end_date == p.end,
                ShopSalesPeriod.source == source,
            )
        )


def apply(db: Session, store: MerchantStore, source: str, periods: list[Period], user_id: int) -> list[ShopSalesPeriod]:
    """按 plan() 的结果写库（手工录入也用它，source 是 manual）：同一统计期之前导入的先删掉（覆盖），商品没有的新建，
    库存记在统计期最后一天。"""
    products = {p.name: p for p in db.scalars(select(ShopProduct).where(ShopProduct.store_id == store.id))}
    by_code = {p.barcode: p for p in products.values() if p.barcode}
    created = []
    for p in periods:
        if p.replaces:
            db.execute(ShopStock.__table__.delete().where(ShopStock.period_id == p.replaces.id))
            db.delete(p.replaces)
            db.flush()
        period = ShopSalesPeriod(
            store_id=store.id,
            start_date=p.start,
            end_date=p.end,
            source=source,
            uploaded_by=user_id,
            revenue_fen=p.revenue_fen,
            orders=p.orders,
        )
        db.add(period)
        db.flush()
        if source in LEDGERS:  # 按小时的单数（排班建议用）：这个来源这一天的整天换掉
            db.execute(
                ShopHourlyOrders.__table__.delete().where(
                    ShopHourlyOrders.store_id == store.id,
                    ShopHourlyOrders.on_date == p.start,
                    ShopHourlyOrders.source == source,
                )
            )
            db.add_all(
                ShopHourlyOrders(store_id=store.id, on_date=p.start, hour=h, orders=n, amount_fen=fen, source=source)
                for h, (n, fen) in sorted(p.hours.items())
            )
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


# ---------- 周边好店订单（D-215，docs/rules/shop.md「订单状态」「商户操作」「下单」） ----------

HOURS = re.compile(r"(\d{1,2}):(\d{2})\s*[–—~\-至到]\s*(\d{1,2}):(\d{2})")


def open_now(store: MerchantStore, now: datetime | None = None) -> bool:
    """能不能下单：没暂停营业，并且现在在营业时间里；营业时间认不出来时只看是否暂停营业。跨夜的（18:00–02:00）也认。"""
    if not store.is_open:
        return False
    m = HOURS.search(store.hours or "")
    if not m:
        return True
    start, end = int(m[1]) * 60 + int(m[2]), int(m[3]) * 60 + int(m[4])
    t = (now or datetime.now(CN)).astimezone(CN)
    minute = t.hour * 60 + t.minute
    return start <= minute < end if start < end else minute >= start or minute < end


def usable_store(store: MerchantStore | None) -> bool:
    """居民能看到、能下单的门店：商户已通过审核。"""
    return bool(store) and STATUS[store.merchant.status][2]


def products_for_sale(db: Session, store_id: int) -> list[ShopProduct]:
    """上架并标了单价的商品，按分类排。"""
    return list(
        db.scalars(
            select(ShopProduct)
            .where(ShopProduct.store_id == store_id, ShopProduct.active, ShopProduct.price_fen.is_not(None))
            .order_by(ShopProduct.category, ShopProduct.id)
        )
    )


def place_order(
    db: Session, resident: Resident, store: MerchantStore, lines: list[tuple[int, int]], mode: str, note: str
) -> ShopOrder:
    """居民下单：校验门店在营业、商品在卖、数量和备注在规则范围里；金额按现在的单价算好记下。"""
    if not store.is_open:
        raise HTTPException(400, "这家店暂停营业了，过会儿再来看看")
    if not open_now(store):
        raise HTTPException(400, f"这家店现在没营业，营业时间 {store.hours}")
    if mode not in ORDER_MODES:
        raise HTTPException(400, "请选到店自提还是送货上门")
    note = note.strip()
    if len(note) > ORDER_NOTE_MAX:
        raise HTTPException(400, f"备注不能超过 {ORDER_NOTE_MAX} 字")
    qty: dict[int, int] = {}
    for pid, n in lines:
        qty[pid] = qty.get(pid, 0) + n
    if not qty:
        raise HTTPException(400, "还没选商品")
    if len(qty) > ORDER_LINES_MAX:
        raise HTTPException(400, f"一单最多 {ORDER_LINES_MAX} 种商品")
    if any(n < 1 or n > ORDER_QTY_MAX for n in qty.values()):
        raise HTTPException(400, f"每种商品要买 1～{ORDER_QTY_MAX} 件")
    sale = {p.id: p for p in products_for_sale(db, store.id)}
    missing = [pid for pid in qty if pid not in sale]
    if missing:
        gone = db.get(ShopProduct, missing[0])
        name = gone.name if gone and gone.store_id == store.id else "有的商品"
        raise HTTPException(400, f"「{name}」已经下架了，请刷新后重新选")
    day = cn_today()
    last = db.scalar(select(func.max(ShopOrder.day_no)).where(ShopOrder.store_id == store.id, ShopOrder.day == day))
    order = ShopOrder(
        store_id=store.id,
        resident_id=resident.id,
        day=day,
        day_no=(last or 0) + 1,
        mode=mode,
        note=note,
        total_fen=sum(sale[pid].price_fen * n for pid, n in qty.items()),
        items=[
            ShopOrderItem(product_id=pid, name=sale[pid].name, price_fen=sale[pid].price_fen, quantity=n)
            for pid, n in qty.items()
        ],
    )
    shop_coupon.apply(db, order, resident, store)
    db.add(order)
    db.flush()
    # 门店开了线上支付的，下单同时建支付单（D-235，docs/rules/shop.md「线上支付」）
    shop_money.open_payment(db, order, store, f"{store.name} {order.pay_fen / 100:g} 元")
    return order


def merchant_act(order: ShopOrder, action: str, reason: str) -> None:
    """商户接单、备好、完成、取消（docs/rules/shop.md「商户操作」）：状态不对、取消没写原因时 400。"""
    if action not in MERCHANT_ACTIONS:
        raise HTTPException(400, "不认识的订单操作")
    label, allowed, to = MERCHANT_ACTIONS[action]
    if order.status not in allowed:
        raise HTTPException(400, f"这单现在是「{ORDER_STATUS[order.status]}」，不能{label}")
    # 线上付款的门店，钱没到不能接单（D-235）：别备了货居民又不付
    if action == "accept" and order.pay_status == "unpaid":
        raise HTTPException(400, "这单还没付款，居民付了再接")
    now = utcnow()
    if to == "cancelled":
        reason = reason.strip()
        if not reason:
            raise HTTPException(400, "请写明取消原因，居民会看到")
        if len(reason) > CANCEL_REASON_MAX:
            raise HTTPException(400, f"原因不能超过 {CANCEL_REASON_MAX} 字")
        order.cancel_reason, order.cancelled_by, order.cancelled_at = reason, "merchant", now
    elif to == "making":
        order.accepted_at = now
    elif to == "ready":
        order.ready_at = now
    elif to == "done":
        order.done_at = now
    order.status = to


def resident_cancel(order: ShopOrder) -> None:
    if order.status not in RESIDENT_CANCEL_FROM:
        raise HTTPException(400, "商户已经接单了，要取消请联系商户")
    order.status, order.cancelled_by, order.cancelled_at = "cancelled", "resident", utcnow()


def cancel_side_effects(db: Session, order: ShopOrder, by: str) -> None:
    """取消一单之后要办的事（D-235）：线上付过钱的原路全额退；还没付的支付单关掉，订单跟着不计钱。
    微信单先查单 / 关单：如果钱刚好到了，就按已付退款，不能把已付的单当未付取消。
    券不用单独管：券算不算用掉看「有没有没取消的单挂着它」，取消了自然退回（docs/rules/shop.md「优惠券」）。"""
    if order.pay_status == "unpaid" and order.pay_no:
        pay = payments.by_no(db, order.pay_no)
        if pay is not None:
            payments.close(db, pay)
            db.refresh(pay)
            db.refresh(order)
            if order.pay_status == "unpaid" and pay.status == "paid":
                order.pay_status, order.paid_fen, order.paid_at = "paid", pay.amount_fen, pay.paid_at
        if order.pay_status == "unpaid":
            order.pay_status = "none"
    shop_money.refund_order(db, order, f"订单取消（{order.cancel_reason or by}）", by)


def board(db: Session, store_ids: list[int]) -> dict:
    """商户端经营页、接单管理、接单分析、日报用的一份数：今天的订单、近 7 天每天的单数和营业额、今天的汇总。
    营业额、单数不算已取消的单；接单用时是下单到接单的平均分钟数；和昨天比是和昨天同一时刻以前的单数比（今天还没过完）。"""
    today = cn_today()
    first = today - timedelta(days=6)
    orders = list(
        db.scalars(
            select(ShopOrder)
            .where(ShopOrder.store_id.in_(store_ids), ShopOrder.day >= first)
            .options(selectinload(ShopOrder.items))
            .order_by(ShopOrder.created_at.desc())
        )
    )
    todays = [o for o in orders if o.day == today]
    valid = [o for o in todays if o.status != "cancelled"]
    revenue = sum(o.pay_fen for o in valid)
    week = []
    for i in range(7):
        d = first + timedelta(days=i)
        days = [o for o in orders if o.day == d and o.status != "cancelled"]
        week.append({"day": d.isoformat(), "orders": len(days), "revenue_fen": sum(o.pay_fen for o in days)})
    sold: dict[str, list[int]] = {}
    for o in valid:
        for x in o.items:
            v = sold.setdefault(x.name, [0, 0])
            v[0] += x.quantity
            v[1] += x.quantity * x.price_fen
    top = sorted(sold.items(), key=lambda kv: (-kv[1][0], -kv[1][1]))[:3]
    waits = [(o.accepted_at - o.created_at).total_seconds() / 60 for o in todays if o.accepted_at]
    hours: dict[int, int] = {}
    for o in valid:
        h = o.created_at.replace(tzinfo=UTC).astimezone(CN).hour
        hours[h] = hours.get(h, 0) + 1
    same_time = utcnow() - timedelta(days=1)
    yesterday = sum(
        1
        for o in orders
        if o.day == today - timedelta(days=1) and o.status != "cancelled" and o.created_at <= same_time
    )
    return {
        "orders": todays,
        "week": week,
        "stats": {
            "orders": len(valid),
            "revenue_fen": revenue,
            "avg_fen": round(revenue / len(valid)) if valid else 0,
            "cancelled": len(todays) - len(valid),
            "delivery": sum(o.mode == "delivery" for o in valid),
            "accept_minutes": round(sum(waits) / len(waits), 1) if waits else None,
            "peak_hour": max(hours, key=lambda h: (hours[h], -h)) if hours else None,
            "top": [{"name": k, "qty": v[0], "revenue_fen": v[1]} for k, v in top],
            "vs_yesterday": round((len(valid) - yesterday) / yesterday * 100) if yesterday else None,
        },
    }
