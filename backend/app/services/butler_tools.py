"""居民 AI 管家可调用的真实业务工具（Function Calling）。

覆盖 6 大高频生活能力：家庭规划、报事报修、生活记账、生活缴费查询、用药提醒与打卡、投诉建议。
所有写操作均以当前登录居民 `me` 为身份边界，严格复用既有 service 校验，不越权、不扣真实资金。
"""

from __future__ import annotations

import json
import secrets
from datetime import date
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.ledger import LedgerEntry
from ..models.tickets import Ticket
from ..rules import complaints as complaint_rules
from ..rules import ledger as ledger_rules
from ..rules import tickets as ticket_rules
from ..rules.family_care import DEMO_TICKET_SOURCE
from ..timeutil import cn_today
from . import bills_pay, complaints, family_plan, household, ledger, medication, tickets

TOOL_SPECS: list[dict[str, Any]] = [
    {
        "name": "create_family_plan",
        "description": "帮居民创建并保存一条家庭规划/日程安排（如周末带爸妈体检、孩子兴趣班、大扫除等）。",
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "规划标题，简明扼要，如「带爸妈去医院体检」"},
                "content": {"type": "string", "description": "规划详情或备忘说明"},
                "plan_on": {"type": "string", "description": "计划日期，YYYY-MM-DD 格式；未指定则填今天"},
            },
            "required": ["title", "content", "plan_on"],
        },
    },
    {
        "name": "list_family_plans",
        "description": "查询当前家庭已保存的家庭规划列表。",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "create_repair_ticket",
        "description": "帮居民向物业提交一条正式报事报修工单。",
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "故障简述，如「厨房水龙头漏水」"},
                "category": {
                    "type": "string",
                    "enum": list(ticket_rules.CATEGORIES.keys()),
                    "description": "报修分类",
                },
                "description": {"type": "string", "description": "具体位置、现象或方便上门的时间"},
                "urgency": {
                    "type": "string",
                    "enum": list(ticket_rules.URGENCY.keys()),
                    "description": "紧急程度：normal 一般 / urgent 紧急 / critical 特急",
                },
            },
            "required": ["title", "category", "description"],
        },
    },
    {
        "name": "list_my_tickets",
        "description": "查询本户最近的报事报修工单及处理进度。",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "add_ledger_entry",
        "description": "帮居民在「生活记账」中记一笔支出或收入。",
        "parameters": {
            "type": "object",
            "properties": {
                "kind": {"type": "string", "enum": ["expense", "income"], "description": "expense 支出 / income 收入"},
                "amount_yuan": {"type": "number", "description": "金额（人民币元，大于 0），如 68.5"},
                "category": {
                    "type": "string",
                    "enum": list(ledger_rules.CATEGORIES.keys()),
                    "description": "账目分类代码（如 food/grocery/daily/transport/housing/utility/medical/education/fun/clothing/gift/other 或 salary/pension/bonus/refund/other_income）",
                },
                "merchant": {"type": "string", "description": "消费商户或事项名称，如「小区菜市场」"},
                "note": {"type": "string", "description": "备注说明（选填）"},
                "spent_on": {"type": "string", "description": "发生日期 YYYY-MM-DD；默认今天"},
            },
            "required": ["kind", "amount_yuan", "category"],
        },
    },
    {
        "name": "get_ledger_summary",
        "description": "查询本户某月（默认本月）生活记账的收支汇总和最近几笔账目。",
        "parameters": {
            "type": "object",
            "properties": {
                "month": {"type": "string", "description": "月份 YYYY-MM，留空表示本月"},
            },
        },
    },
    {
        "name": "list_unpaid_bills",
        "description": "查询本户当前待缴的物业费/公摊水电等生活缴费账单（只查不扣钱）。",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "get_today_medications",
        "description": "查询居民今天的用药提醒时段、药品列表以及是否已服药。",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "mark_medication_taken",
        "description": "帮居民把今天某个提醒时段的用药一键打卡记为「已服」。",
        "parameters": {
            "type": "object",
            "properties": {
                "at": {"type": "string", "description": "提醒时刻 HH:MM，如 08:00；不填则默认打卡当前最近一个待服时段"},
            },
        },
    },
    {
        "name": "create_complaint",
        "description": "帮居民向物业提交一条正式的投诉或建议。",
        "parameters": {
            "type": "object",
            "properties": {
                "kind": {
                    "type": "string",
                    "enum": ["complaint", "suggestion"],
                    "description": "complaint 投诉 / suggestion 建议",
                },
                "category": {
                    "type": "string",
                    "enum": list(complaint_rules.CATEGORIES.keys()),
                    "description": "分类：service/repair/cleaning/parking/security/neighbor/other",
                },
                "title": {"type": "string", "description": "标题，如「3栋地下车库照明灯损坏」"},
                "content": {"type": "string", "description": "详细内容描述"},
            },
            "required": ["kind", "category", "title", "content"],
        },
    },
]


def responses_tools() -> list[dict[str, Any]]:
    return [{"type": "function", **spec} for spec in TOOL_SPECS]


def chat_tools() -> list[dict[str, Any]]:
    return [{"type": "function", "function": spec} for spec in TOOL_SPECS]


def _parse_date(raw: Any) -> date:
    if isinstance(raw, str) and raw.strip():
        try:
            return date.fromisoformat(raw.strip()[:10])
        except ValueError:
            pass
    return cn_today()


def execute_tool(
    db: Session,
    me: Resident,
    name: str,
    arguments: dict[str, Any],
    actions_out: list[dict[str, Any]],
) -> str:
    """执行单个工具并返回给模型的 JSON 字符串，同时收集前端可渲染的动作结果卡。"""
    try:
        result = _dispatch(db, me, name, arguments, actions_out)
        return json.dumps({"ok": True, **result}, ensure_ascii=False)
    except HTTPException as exc:
        db.rollback()
        return json.dumps({"ok": False, "error": str(exc.detail)}, ensure_ascii=False)
    except (ValueError, TypeError, KeyError) as exc:
        db.rollback()
        return json.dumps({"ok": False, "error": f"参数有误：{exc}"}, ensure_ascii=False)


def _dispatch(
    db: Session,
    me: Resident,
    name: str,
    args: dict[str, Any],
    actions_out: list[dict[str, Any]],
) -> dict[str, Any]:
    if name == "create_family_plan":
        plan_on = _parse_date(args.get("plan_on"))
        title = str(args.get("title") or "").strip()
        content = str(args.get("content") or title).strip()
        row = family_plan.create(
            db,
            me,
            plan_on=plan_on,
            title=title,
            content=content,
            request_key=f"ai-fp-{secrets.token_hex(8)}",
        )
        actions_out.append(
            {
                "kind": "family_plan",
                "badge": "已加入家庭规划",
                "title": row.title,
                "subtitle": f"{row.plan_on.isoformat()} · {row.content[:36]}",
                "to": "/s/family-plan/",
                "cta": "查看规划",
            }
        )
        return {"id": row.id, "title": row.title, "plan_on": row.plan_on.isoformat(), "content": row.content}

    if name == "list_family_plans":
        rows = family_plan.list_plans(db, me)[:10]
        actions_out.append(
            {
                "kind": "family_plan",
                "badge": "家庭规划查询",
                "title": f"共 {len(rows)} 条家庭规划" if rows else "暂无家庭规划",
                "subtitle": f"最近一条：{rows[0].plan_on.isoformat()} · {rows[0].title}" if rows else "可以随时让我帮你新建日程规划",
                "to": "/s/family-plan/",
                "cta": "查看规划",
            }
        )
        return {
            "total": len(rows),
            "items": [
                {"id": r.id, "plan_on": r.plan_on.isoformat(), "title": r.title, "content": r.content} for r in rows
            ],
        }

    if name == "create_repair_ticket":
        category = str(args.get("category") or "其他")
        if category not in ticket_rules.CATEGORIES:
            category = "其他"
        urgency = str(args.get("urgency") or ticket_rules.DEFAULT_URGENCY)
        if urgency not in ticket_rules.URGENCY:
            urgency = ticket_rules.DEFAULT_URGENCY
        title = str(args.get("title") or "").strip()
        description = str(args.get("description") or title).strip()
        row = tickets.create_resident_ticket(
            db,
            resident_id=me.id,
            house_id=me.house_id,
            category=category,
            urgency=urgency,
            title=title,
            description=description,
            photos=[],
            source="ai",
        )
        db.commit()
        actions_out.append(
            {
                "kind": "repair",
                "badge": "已提交报事报修",
                "title": row.title,
                "subtitle": f"工单 #{row.no} · {row.category} · {ticket_rules.URGENCY[row.urgency]}",
                "to": "/demo/tickets",
                "cta": "查看进度",
            }
        )
        return {
            "no": row.no,
            "title": row.title,
            "category": row.category,
            "urgency": ticket_rules.URGENCY[row.urgency],
            "status": ticket_rules.TICKET_STATUS.get(row.status, row.status),
        }

    if name == "list_my_tickets":
        member_ids = [m.id for m in household.members(db, me)]
        rows = db.scalars(
            select(Ticket)
            .where(
                Ticket.house_id == me.house_id, Ticket.resident_id.in_(member_ids), Ticket.source != DEMO_TICKET_SOURCE
            )
            .order_by(Ticket.id.desc())
            .limit(8)
        ).all()
        open_rows = [t for t in rows if t.status not in ("done", "closed", "cancelled")]
        actions_out.append(
            {
                "kind": "repair",
                "badge": "报事报修查询",
                "title": f"共 {len(rows)} 条报修 · {len(open_rows)} 条未完结" if rows else "暂无报修工单",
                "subtitle": (
                    f"最新进展：{open_rows[0].title}（{ticket_rules.TICKET_STATUS.get(open_rows[0].status, open_rows[0].status)}）"
                    if open_rows
                    else "所有历史工单均已完结"
                ),
                "to": "/demo/tickets",
                "cta": "查看全部工单",
            }
        )
        return {
            "total": len(rows),
            "items": [
                {
                    "no": t.no,
                    "title": t.title,
                    "category": t.category,
                    "status": ticket_rules.TICKET_STATUS.get(t.status, t.status),
                    "worker": t.worker.name if t.worker else "待派单",
                }
                for t in rows
            ],
        }

    if name == "add_ledger_entry":
        kind = str(args.get("kind") or "expense")
        amount_yuan = float(args.get("amount_yuan") or 0)
        amount_fen = round(amount_yuan * 100)
        if amount_fen <= 0:
            raise ValueError("金额必须大于 0")
        category = str(args.get("category") or ("other" if kind == "expense" else "other_income"))
        allowed = ledger_rules.EXPENSE_CATEGORIES if kind == "expense" else ledger_rules.INCOME_CATEGORIES
        if category not in allowed:
            category = "other" if kind == "expense" else "other_income"
        merchant = str(args.get("merchant") or ledger_rules.CATEGORIES.get(category, "日常消费")).strip()
        note = str(args.get("note") or "").strip()
        spent_on = _parse_date(args.get("spent_on"))
        entry = ledger.add(
            db,
            me,
            ledger.EntryIn(
                kind=kind,
                amount_fen=amount_fen,
                category=category,
                spent_on=spent_on,
                merchant=merchant[: ledger_rules.MERCHANT_MAX],
                note=note[: ledger_rules.NOTE_MAX],
            ),
        )
        sign = "-" if kind == "expense" else "+"
        actions_out.append(
            {
                "kind": "ledger",
                "badge": "已记入生活记账",
                "title": f"{entry.merchant or ledger_rules.CATEGORIES.get(entry.category, '账目')}  {sign}¥{amount_fen / 100:.2f}",
                "subtitle": f"{entry.spent_on.isoformat()} · {ledger_rules.CATEGORIES.get(entry.category, entry.category)}",
                "to": "/s/ledger/",
                "cta": "查看账本",
            }
        )
        return {
            "id": entry.id,
            "kind": kind,
            "amount_yuan": round(amount_fen / 100, 2),
            "category": ledger_rules.CATEGORIES.get(entry.category, entry.category),
            "merchant": entry.merchant,
            "spent_on": entry.spent_on.isoformat(),
        }

    if name == "get_ledger_summary":
        month_str, start, end = ledger.month_range(args.get("month"))
        house_id, group = ledger.home_of(me)
        rows = db.scalars(
            select(LedgerEntry)
            .where(
                LedgerEntry.house_id == house_id,
                LedgerEntry.house_group == group,
                LedgerEntry.spent_on >= start,
                LedgerEntry.spent_on < end,
            )
            .order_by(LedgerEntry.spent_on.desc(), LedgerEntry.id.desc())
        ).all()
        expense_fen = sum(r.amount_fen for r in rows if r.kind == "expense")
        income_fen = sum(r.amount_fen for r in rows if r.kind == "income")
        actions_out.append(
            {
                "kind": "ledger",
                "badge": "生活记账查询",
                "title": f"{month_str} 支出 ¥{expense_fen / 100:.2f} · 收入 ¥{income_fen / 100:.2f}",
                "subtitle": f"共 {len(rows)} 笔收支记录，点击查看分类统计",
                "to": "/s/ledger/",
                "cta": "查看账本",
            }
        )
        return {
            "month": month_str,
            "expense_yuan": round(expense_fen / 100, 2),
            "income_yuan": round(income_fen / 100, 2),
            "count": len(rows),
            "recent": [
                {
                    "date": r.spent_on.isoformat(),
                    "kind": r.kind,
                    "merchant": r.merchant,
                    "amount_yuan": round(r.amount_fen / 100, 2),
                }
                for r in rows[:6]
            ],
        }

    if name == "list_unpaid_bills":
        rows = bills_pay.house_bills(db, me, "unpaid")
        total_fen = sum(b.due_fen for b in rows)
        if rows:
            actions_out.append(
                {
                    "kind": "bills",
                    "badge": "生活缴费查询",
                    "title": f"当前待缴 {len(rows)} 笔 · 共 ¥{total_fen / 100:.2f}",
                    "subtitle": "前往生活缴费勾选并完成微信支付",
                    "to": "/s/bills/",
                    "cta": "去缴费",
                }
            )
        return {
            "count": len(rows),
            "total_yuan": round(total_fen / 100, 2),
            "items": [
                {
                    "fee_type": b.fee_type,
                    "period": f"{b.period_start.year}年{b.period_start.month}月",
                    "due_yuan": round(b.due_fen / 100, 2),
                    "due_date": b.due_date.isoformat(),
                }
                for b in rows[:10]
            ],
        }

    if name == "get_today_medications":
        data = medication.today(db, me)
        slots = data["slots"]
        pending_cnt = sum(1 for s in slots if s["state"] != "taken")
        actions_out.append(
            {
                "kind": "medication",
                "badge": "今日用药查询",
                "title": f"今日 {len(slots)} 个服药时段 · {pending_cnt} 个待服" if slots else "今日暂无用药计划",
                "subtitle": "前往用药提醒查看药盒明细或一键打卡",
                "to": "/s/medication/",
                "cta": "看用药提醒",
            }
        )
        return {
            "date": data["date"],
            "slots": [
                {
                    "at": s["at"],
                    "state": s["state"],
                    "meds": [f"{it['name']}({it['dose'] or ''}{it['dose_unit']})" for it in s["items"]],
                }
                for s in data["slots"]
            ],
            "refills": data["refills"],
        }

    if name == "mark_medication_taken":
        data = medication.today(db, me)
        at = str(args.get("at") or "").strip()
        if not at:
            pending = next((s["at"] for s in data["slots"] if s["state"] != "taken"), "")
            if not pending:
                return {"message": "今天所有服药时段都已完成打卡，无需重复打卡"}
            at = pending
        count = medication.take(db, me, me, at)
        actions_out.append(
            {
                "kind": "medication",
                "badge": "已完成服药打卡",
                "title": f"{at} 时段已记为已服",
                "subtitle": f"共记录 {count} 种药品",
                "to": "/s/medication/",
                "cta": "看用药月历",
            }
        )
        return {"at": at, "recorded_count": count}

    if name == "create_complaint":
        kind = str(args.get("kind") or "suggestion")
        if kind not in complaint_rules.KINDS:
            kind = "suggestion"
        category = str(args.get("category") or "other")
        if category not in complaint_rules.CATEGORIES:
            category = "other"
        title = str(args.get("title") or "").strip()
        content = str(args.get("content") or title).strip()
        row = complaints.create(
            db,
            me,
            kind=kind,
            category=category,
            title=title,
            content=content,
            request_key=f"ai-cp-{secrets.token_hex(8)}",
        )
        actions_out.append(
            {
                "kind": "complaint",
                "badge": f"已提交{complaint_rules.KINDS[row.kind]}",
                "title": row.title,
                "subtitle": f"{complaint_rules.CATEGORIES.get(row.category, row.category)} · 等待物业受理",
                "to": "/s/complaints/",
                "cta": "查看详情",
            }
        )
        return {
            "id": row.id,
            "kind": complaint_rules.KINDS[row.kind],
            "category": complaint_rules.CATEGORIES.get(row.category, row.category),
            "title": row.title,
        }

    raise ValueError(f"未知工具：{name}")
