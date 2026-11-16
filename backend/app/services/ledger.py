"""家庭账本（D-131，docs/rules/ledger.md）：记一笔、拍小票识别、导入微信 / 支付宝账单、月度分析、节省建议。

账本按户共享（D-109）：同一套房、同一住户组的成员看同一本账，别的户和不存在一样 404。
看图用百炼千问 VL（ai/vision.py），节省建议用 DeepSeek（agent/llm.py）；模型调用由路由传进来，测试里换成假的。
"""

import csv
import io
import json
import re
import tempfile
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass, field
from datetime import date, timedelta
from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..ai import vision
from ..ai.client import AiError
from ..models.houses import Resident
from ..models.ledger import LedgerAdvice, LedgerEntry, LedgerReceipt
from ..models.storage import StoredFile
from ..rules import ledger as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_today, utcnow
from . import household
from . import storage as uploads

SERVICE = "ledger"
Complete = Callable[[list[dict], list[dict]], Awaitable[dict]]


class ModelError(RuntimeError):
    """模型没按要求回（不是 JSON、条数不对）。"""


def uploader_of(me: Resident) -> str:
    return f"resident:{me.id}"


def home_of(me: Resident) -> tuple[int, str]:
    """一本账 = 一套房 + 一个住户组（D-109）。"""
    return me.house_id, household.group_of(me)


def _mine(me: Resident):
    house_id, group = home_of(me)
    return (LedgerEntry.house_id == house_id) & (LedgerEntry.house_group == group)


def parse_json(text: str) -> dict:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict):
        raise ModelError(f"模型没有按 JSON 回：{(text or '')[:200]}")
    return data


# ---- 月份 ----


MONTH = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")


def month_range(month: str | None) -> tuple[str, date, date]:
    """「2026-11」→ (2026-11, 11 月 1 日, 12 月 1 日)；不传是北京时间这个月。"""
    if not month:
        month = cn_today().strftime("%Y-%m")
    m = MONTH.match(month)
    if not m:
        raise HTTPException(400, "月份要写成 2026-11 这样")
    start = date(int(m.group(1)), int(m.group(2)), 1)
    end = (start + timedelta(days=32)).replace(day=1)
    return month, start, end


def prev_month(month: str) -> str:
    _, start, _ = month_range(month)
    return (start - timedelta(days=1)).strftime("%Y-%m")


# ---- 记一笔 ----


@dataclass
class EntryIn:
    kind: str
    amount_fen: int
    category: str
    spent_on: date
    merchant: str = ""
    note: str = ""


def check(body: EntryIn) -> EntryIn:
    if body.kind not in rules.KINDS:
        raise HTTPException(400, "要选是支出还是收入")
    allowed = rules.EXPENSE_CATEGORIES if body.kind == "expense" else rules.INCOME_CATEGORIES
    if body.category not in allowed:
        raise HTTPException(400, f"{rules.KINDS[body.kind]}没有这个分类")
    if not 0 < body.amount_fen <= rules.AMOUNT_MAX_FEN:
        raise HTTPException(400, f"金额要大于 0、不超过 {rules.AMOUNT_MAX_FEN // 100} 元")
    today = cn_today()
    if body.spent_on > today:
        raise HTTPException(400, "日期不能是明天以后")
    if body.spent_on < today - timedelta(days=rules.BACKDATE_DAYS):
        raise HTTPException(400, f"最早只能记到 {rules.BACKDATE_DAYS} 天前")
    body.merchant = body.merchant.strip()
    body.note = body.note.strip()
    if len(body.merchant) > rules.MERCHANT_MAX:
        raise HTTPException(400, f"商家不超过 {rules.MERCHANT_MAX} 个字")
    if len(body.note) > rules.NOTE_MAX:
        raise HTTPException(400, f"备注不超过 {rules.NOTE_MAX} 个字")
    return body


def add(db: Session, me: Resident, body: EntryIn, receipt_id: int | None = None) -> LedgerEntry:
    body = check(body)
    receipt = receipt_of(db, me, receipt_id) if receipt_id else None
    if receipt and receipt.entry_id:
        raise HTTPException(400, "这张小票已经记过了")
    house_id, group = home_of(me)
    entry = LedgerEntry(
        house_id=house_id,
        house_group=group,
        created_by=me.id,
        source="receipt" if receipt else "manual",
        **asdict(body),
    )
    db.add(entry)
    db.flush()
    if receipt:
        receipt.entry_id = entry.id
    db.commit()
    return entry


def entry_of(db: Session, me: Resident, entry_id: int) -> LedgerEntry:
    entry = db.get(LedgerEntry, entry_id)
    if entry is None or (entry.house_id, entry.house_group) != home_of(me):
        raise HTTPException(404, "没有这笔账")
    return entry


def update(db: Session, me: Resident, entry_id: int, body: EntryIn) -> LedgerEntry:
    entry = entry_of(db, me, entry_id)
    for k, v in asdict(check(body)).items():
        setattr(entry, k, v)
    db.commit()
    return entry


def remove(db: Session, me: Resident, entry_id: int) -> None:
    entry = entry_of(db, me, entry_id)
    for r in db.scalars(select(LedgerReceipt).where(LedgerReceipt.entry_id == entry.id)):
        r.entry_id = None
    db.delete(entry)
    db.commit()


def entries(db: Session, me: Resident, start: date, end: date) -> list[LedgerEntry]:
    stmt = (
        select(LedgerEntry)
        .where(_mine(me), LedgerEntry.spent_on >= start, LedgerEntry.spent_on < end)
        .order_by(LedgerEntry.spent_on.desc(), LedgerEntry.id.desc())
    )
    return list(db.scalars(stmt))


# ---- 月度分析 ----


def _totals(rows: list[LedgerEntry]) -> tuple[int, int, dict[str, int]]:
    income = sum(e.amount_fen for e in rows if e.kind == "income")
    spent = sum(e.amount_fen for e in rows if e.kind == "expense")
    by_cat: dict[str, int] = {}
    for e in rows:
        if e.kind == "expense":
            by_cat[e.category] = by_cat.get(e.category, 0) + e.amount_fen
    return income, spent, by_cat


def summary(db: Session, me: Resident, month: str | None) -> dict:
    """本月收入、支出、各分类占比，和上个月比。"""
    month, start, end = month_range(month)
    last, last_start, _ = month_range(prev_month(month))
    rows = entries(db, me, start, end)
    income, spent, by_cat = _totals(rows)
    _, last_spent, last_cat = _totals(entries(db, me, last_start, start))
    cats = [
        {
            "category": k,
            "name": rules.EXPENSE_CATEGORIES[k],
            "fen": v,
            "percent": round(v * 100 / spent, 1) if spent else 0,
            "last_fen": last_cat.get(k, 0),
        }
        for k, v in sorted(by_cat.items(), key=lambda kv: -kv[1])
    ]
    return {
        "month": month,
        "last_month": last,
        "income_fen": income,
        "expense_fen": spent,
        "balance_fen": income - spent,
        "count": len(rows),
        "expense_count": sum(1 for e in rows if e.kind == "expense"),
        "last_expense_fen": last_spent,
        "change_percent": round((spent - last_spent) * 100 / last_spent, 1) if last_spent else None,
        "categories": cats,
    }


# ---- 拍小票 ----

RECEIPT_PROMPT = (
    "这是一张购物小票、外卖单或发票的照片。请认出：商家名、实付总金额（元）、消费日期、属于哪一类消费、买了哪几样。"
    f"分类只能从这里选一个：{'、'.join(rules.EXPENSE_CATEGORIES.values())}。"
    "只回一个 JSON，不要别的文字："
    '{"readable": true, "merchant": "商家", "amount": 12.5, "date": "2026-11-12", "category": "买菜", '
    '"items": ["青菜", "鸡蛋"]}。'
    "看不清或不是小票时 readable 填 false；认不出金额 amount 填 null，认不出日期 date 填 null，不要猜。"
)


@dataclass
class Receipt:
    readable: bool = False
    merchant: str = ""
    amount_fen: int | None = None
    spent_on: str | None = None  # ISO 日期
    category: str = "other"
    items: list[str] = field(default_factory=list)


def parse_receipt(text: str) -> Receipt:
    data = parse_json(text)
    amount = data.get("amount")
    try:
        fen = round(float(amount) * 100) if amount not in (None, "") else None
    except (TypeError, ValueError):
        fen = None
    if fen is not None and not 0 < fen <= rules.AMOUNT_MAX_FEN:
        fen = None
    day = None
    raw = str(data.get("date") or "").strip()
    m = re.match(r"(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})", raw)
    if m:
        try:
            got = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            got = None
        today = cn_today()
        if got and today - timedelta(days=rules.BACKDATE_DAYS) <= got <= today:
            day = got.isoformat()
    by_name = {v: k for k, v in rules.EXPENSE_CATEGORIES.items()}
    items = [str(i).strip()[:20] for i in data.get("items") or [] if str(i).strip()][:10]
    return Receipt(
        readable=bool(data.get("readable", True)),
        merchant=str(data.get("merchant") or "").strip()[: rules.MERCHANT_MAX],
        amount_fen=fen,
        spent_on=day,
        category=by_name.get(str(data.get("category") or "").strip(), "other"),
        items=items,
    )


def scan_receipt(http: httpx.Client, db: Session, me: Resident, file_id: int) -> LedgerReceipt:
    """读传上来的小票 → 看图识别 → 存草稿 → 照片从存储删掉。"""
    f = uploads.finish_upload(db, file_id, uploader_of(me), SERVICE)
    bucket = BUCKETS[SERVICE]
    try:
        with tempfile.TemporaryDirectory(prefix="ledger-") as tmp:
            path = Path(tmp) / f"receipt.{f.key.rsplit('.', 1)[-1]}"
            path.write_bytes(storage.read(bucket, f.key))
            try:
                result = vision.describe(http, db, path, RECEIPT_PROMPT, caller="ledger-receipt")
                got = parse_receipt(result.text)
            except AiError as e:
                raise HTTPException(502, "识别服务暂时连不上，请稍后再试，或者手动记一笔") from e
            except ModelError as e:
                raise HTTPException(502, "这张没认出来，请重拍一张清楚的，或者手动记一笔") from e
    finally:
        storage.delete(bucket, f.key)
        db.delete(db.get(StoredFile, f.id))
        db.commit()
    house_id, group = home_of(me)
    row = LedgerReceipt(
        house_id=house_id, house_group=group, scanned_by=me.id, result=asdict(got), cost_yuan=result.cost_yuan
    )
    db.add(row)
    db.commit()
    return row


def receipt_of(db: Session, me: Resident, receipt_id: int) -> LedgerReceipt:
    row = db.get(LedgerReceipt, receipt_id)
    if row is None or (row.house_id, row.house_group) != home_of(me):
        raise HTTPException(404, "没有这张小票")
    return row


# ---- 导入账单 ----


@dataclass
class ImportResult:
    source: str  # wechat / alipay / csv
    total: int = 0
    added: int = 0
    skipped: int = 0
    problems: list[dict] = field(default_factory=list)  # [{line, reason}]


def decode(data: bytes) -> str:
    for enc in ("utf-8-sig", "gb18030"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise HTTPException(400, "文件读不出来：请导出成 CSV 再传")


def _header(rows: list[list[str]]) -> tuple[int, dict[str, int]]:
    """找表头那一行：时间、收/支、金额三列都认得出的第一行。返回 (行号, 列 → 第几列)。"""
    for n, row in enumerate(rows[:60]):
        cells = [c.strip() for c in row]
        cols = {}
        for key, names in rules.IMPORT_COLUMNS.items():
            for name in names:
                if name in cells:
                    cols[key] = cells.index(name)
                    break
        if {"time", "direction", "amount"} <= cols.keys():
            return n, cols
    raise HTTPException(400, "没找到「交易时间」「收/支」「金额」这几列：请传微信或支付宝导出的账单明细 CSV")


def guess_category(kind: str, alipay_cat: str, text: str) -> str:
    if kind == "income":
        if "退款" in text:
            return "refund"
        if "红包" in text:
            return "bonus"
        if "工资" in text:
            return "salary"
        return "other_income"
    if alipay_cat in rules.ALIPAY_CATEGORIES:
        return rules.ALIPAY_CATEGORIES[alipay_cat]
    for cat, words in rules.IMPORT_KEYWORDS.items():
        if any(w in text for w in words):
            return cat
    return "other"


def _amount(text: str) -> int | None:
    cleaned = re.sub(r"[¥￥,\s元]", "", text)
    try:
        fen = round(float(cleaned) * 100)
    except ValueError:
        return None
    return fen if 0 < fen <= rules.AMOUNT_MAX_FEN else None


def _day(text: str) -> date | None:
    m = re.match(r"(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})", text.strip())
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def import_csv(db: Session, me: Resident, filename: str, data: bytes) -> ImportResult:
    if len(data) > rules.IMPORT_MAX_KB * 1024:
        raise HTTPException(400, f"文件不超过 {rules.IMPORT_MAX_KB} KB，可以按月分开导出")
    text = decode(data)
    rows = list(csv.reader(io.StringIO(text)))
    head, cols = _header(rows)
    body = [r for r in rows[head + 1 :] if any(c.strip() for c in r)]
    if len(body) > rules.IMPORT_ROWS_MAX:
        raise HTTPException(400, f"一次最多导入 {rules.IMPORT_ROWS_MAX} 笔，可以按月分开导出")
    source = "wechat" if "微信" in text[:2000] else "alipay" if "支付宝" in text[:2000] else "csv"
    result = ImportResult(source=source, total=len(body))
    house_id, group = home_of(me)
    known = set(
        db.scalars(
            select(LedgerEntry.trade_no).where(_mine(me), LedgerEntry.source == "import", LedgerEntry.trade_no != "")
        )
    )
    today = cn_today()

    def cell(row: list[str], key: str) -> str:
        i = cols.get(key)
        return row[i].strip().strip("\t") if i is not None and i < len(row) else ""

    for n, row in enumerate(body, head + 2):
        direction = cell(row, "direction")
        kind = {"支出": "expense", "收入": "income"}.get(direction)
        status = cell(row, "status")
        if kind is None or any(w in status for w in rules.IMPORT_SKIP_STATUS):
            result.skipped += 1
            continue
        fen, day = _amount(cell(row, "amount")), _day(cell(row, "time"))
        if fen is None or day is None or day > today:
            result.problems.append({"line": n, "reason": "金额或时间看不懂"})
            continue
        trade_no = cell(row, "trade_no")[:64]
        if trade_no and trade_no in known:
            result.skipped += 1
            continue
        merchant, goods = cell(row, "merchant"), cell(row, "goods")
        goods = "" if goods in ("/", "-") else goods
        db.add(
            LedgerEntry(
                house_id=house_id,
                house_group=group,
                kind=kind,
                amount_fen=fen,
                category=guess_category(kind, cell(row, "category"), f"{merchant} {goods}"),
                merchant=merchant[: rules.MERCHANT_MAX],
                note=goods[: rules.NOTE_MAX],
                spent_on=day,
                source="import",
                trade_no=trade_no,
                created_by=me.id,
            )
        )
        if trade_no:
            known.add(trade_no)
        result.added += 1
    db.commit()
    return result


# ---- 节省建议 ----

ADVICE_SYSTEM = (
    "你是社区家庭账本里的理财小帮手，说话口语、实在。根据一户人家这个月的账目，给出正好 "
    f"{rules.ADVICE_TIPS} 条具体、能做到的节省建议，每条要点到具体的分类或商家和大概能省多少钱。"
    "不推荐任何理财、贷款、保险产品，不评价家人的消费习惯好坏。"
    '只回 JSON：{"tips": [{"title": "十个字以内的标题", "detail": "一两句话怎么做"}]}'
)


def _yuan(fen: int) -> str:
    return f"{fen / 100:.2f}".rstrip("0").rstrip(".")


def advice_prompt(db: Session, me: Resident, month: str) -> tuple[str, int]:
    data = summary(db, me, month)
    _, start, end = month_range(month)
    rows = [e for e in entries(db, me, start, end) if e.kind == "expense"]
    if len(rows) < rules.ADVICE_MIN_ENTRIES:
        raise HTTPException(400, f"本月至少记 {rules.ADVICE_MIN_ENTRIES} 笔支出才能给建议")
    merchants: dict[str, int] = {}
    for e in rows:
        if e.merchant:
            merchants[e.merchant] = merchants.get(e.merchant, 0) + e.amount_fen
    top = sorted(merchants.items(), key=lambda kv: -kv[1])[:8]
    lines = [
        f"月份：{month}；收入 {_yuan(data['income_fen'])} 元，支出 {_yuan(data['expense_fen'])} 元，"
        f"上个月支出 {_yuan(data['last_expense_fen'])} 元。",
        "各分类支出：",
        *[
            f"- {c['name']}：{_yuan(c['fen'])} 元（占 {c['percent']}%，上月 {_yuan(c['last_fen'])} 元）"
            for c in data["categories"]
        ],
        "花得最多的商家：",
        *[f"- {name}：{_yuan(fen)} 元" for name, fen in top],
    ]
    return "\n".join(lines), len(rows)


async def make_advice(complete: Complete, prompt: str) -> list[dict]:
    messages = [{"role": "system", "content": ADVICE_SYSTEM}, {"role": "user", "content": prompt}]
    for _ in range(2):
        data = parse_json((await complete(messages, [])).get("content") or "")
        tips = [
            {"title": str(t.get("title") or "").strip()[:20], "detail": str(t.get("detail") or "").strip()[:200]}
            for t in data.get("tips") or []
            if isinstance(t, dict)
        ]
        tips = [t for t in tips if t["title"] and t["detail"]]
        if len(tips) >= rules.ADVICE_TIPS:
            return tips[: rules.ADVICE_TIPS]
    raise ModelError("模型给的建议条数不够")


def advice_of(db: Session, me: Resident, month: str) -> LedgerAdvice | None:
    house_id, group = home_of(me)
    return db.scalar(
        select(LedgerAdvice).where(
            LedgerAdvice.house_id == house_id, LedgerAdvice.house_group == group, LedgerAdvice.month == month
        )
    )


def save_advice(db: Session, me: Resident, month: str, tips: list[dict], count: int) -> LedgerAdvice:
    row = advice_of(db, me, month)
    if row is None:
        house_id, group = home_of(me)
        row = LedgerAdvice(house_id=house_id, house_group=group, month=month, created_by=me.id)
        db.add(row)
    row.tips, row.entries, row.created_by = tips, count, me.id
    row.created_at = utcnow()
    db.commit()
    return row
