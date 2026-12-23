"""物业 AI 只生成建议，写操作必须另行提交确认。"""

import re
from datetime import datetime, timedelta
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..ai import meter
from ..db import get_db
from ..deps import require
from ..models.property_ai import PropertyAIEvent
from ..models.staff import Staff
from ..services import community_talents, complaints, gov
from ..services import property_ai as svc
from ..services import property_dates as dates
from ..services import property_model as model
from ..services import property_operations as ops
from ..services.staff import log_operation
from ..services.tickets import recommend_workers
from ..timeutil import utcnow
from . import notices, property_reviews, tickets

router = APIRouter(prefix="/api/property-ai", tags=["物业 AI"])
read = require(*svc.OPS_ROLES["brief"])


class Ask(BaseModel):
    question: str = Field(min_length=1, max_length=800)
    page: str = Field("", max_length=100)
    previous: int | None = None
    offset: int = Field(0, ge=0, le=100000)


class Confirm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: Literal[True]
    note: str = Field("", max_length=400)
    relation: Literal["业主", "家属", "租户"] = "家属"
    title: str = Field("", max_length=100)
    body: str = Field("", max_length=3000)
    place: str = Field("", max_length=60)
    start_at: datetime | None = None
    capacity: int = Field(0, ge=0, le=100000)


@router.post("/ask")
def ask(body: Ask, request: Request, staff: Staff = Depends(read), db: Session = Depends(get_db)):
    q = body.question.strip()
    if not q:
        raise HTTPException(400, "请填写问题")
    prior = svc.event_for(db, staff, body.previous, "result").payload if body.previous else {}
    topic = svc.route(q, body.page, prior.get("topic"))
    if topic == "moderation" and staff.role == "cs" and ("帖子" in q or "社区内容" in q):
        topic = "posts"
    if topic == "general" and staff.role in ("finance", "station"):
        topic = "brief"
    if topic != "general":
        svc.authorize(staff, topic)
    title, path, _ = svc.TOPICS.get(topic, ("物业助手", "", ""))
    parcel_filter = ""
    if topic == "station":
        if prior.get("topic") == "station":
            if not re.search("出库|退回|已取|收件|到件|入库|异常|滞留|待取|代取|在库", q) and dates.period(q):
                q += " " + prior.get("parcel_filter", "")
            if not dates.period(q) and re.search("其中|那天|同一天|当天的|那.*呢", q):
                q += " " + prior.get("period", "")
        parcel_filter = " ".join(re.findall("出库|退回|已取|收件|到件|入库|异常|滞留|待取|代取|在库", q))
    previous = ""
    if prior.get("topic") == topic and not body.offset:
        if topic == "notices":
            previous = prior.get("draft", "")
        elif (
            topic == "policy"
            and len(q) < 30
            and any(t in q for t in ("它", "这项", "上述", "材料", "条件", "怎么办", "这个"))
        ):
            q = (prior.get("filter", "")[:200] + " " + q).strip()
    recent = db.scalar(
        select(func.count())
        .select_from(PropertyAIEvent)
        .where(
            PropertyAIEvent.kind == "request",
            PropertyAIEvent.staff_id == staff.id,
            PropertyAIEvent.created_at >= utcnow() - timedelta(minutes=1),
        )
    )
    if recent >= 20:
        raise HTTPException(429, "请求过于频繁，请稍后重试")
    report = None
    if topic in svc.OPS_ROLES:
        total, cards, scope, report = ops.query(db, staff, topic, q, body.offset)
    else:
        total, cards = svc.query(db, staff, topic, q, body.offset)
        scope = svc.scope(topic, q)
    envelope = model.envelope(topic, q, cards, total, previous)
    request_id = svc.emit(db, staff, "request", envelope)
    log_operation(db, request, staff, "property_ai", title, "查询或生成草稿 · 匹配 " + str(total) + " 条")
    db.commit()
    answer = None
    direct = (
        topic
        in (
            "station",
            "alerts",
            "care",
            "tickets",
            "complaints",
            "items",
            "houses",
            "talents",
            "posts",
            "moderation",
            "support",
            "billing",
        )
        and bool(re.search("多少|几件|几条|几单|几笔|数量|总数|几人|几起|几户|几份|几张", q))
        and not re.search("分析|建议|草拟|原因", q)
    )
    if not direct and (cards or topic in ("notices", "general")):
        try:
            with meter.meter(db, caller="property_ai", staff=staff, action=topic):
                answer = model.complete(db.get(PropertyAIEvent, request_id))
        except (ValueError, TypeError, KeyError, IndexError, RuntimeError, httpx.HTTPError) as exc:
            svc.emit(db, staff, "failure", dict(request=request_id, reason=type(exc).__name__))
    if topic == "notices" and answer and answer.body:
        activity = "活动" in q or (bool(previous) and prior.get("activity") and "通知" not in q)
        kind = "activity" if activity else "notice"
        cards.append(
            svc.card(
                answer.title or ("社区活动" if activity else "物业通知"),
                answer.body,
                {},
                [svc.action("draft", "保存草稿", notice=kind), svc.action("publish", "发布到居民端", notice=kind)],
            )
        )
    advice = {a.index: a for a in answer.notes} if answer else {}
    for n, c in enumerate(cards, 1):
        c.pop("facts")
        c["analysis"] = advice[n].analysis if n in advice else ""
        c["reply"] = (advice[n].reply if n in advice else "") or c.get("reply", "")
        if topic == "notices":
            c["notice"] = kind
        proposals = []
        if topic != "tickets" or staff.role in ("admin", "manager", "supervisor"):
            for act in c["actions"]:
                key = svc.emit(db, staff, "proposal", dict(topic=topic, request=request_id, **act))
                proposals.append(dict(id=key, kind=act["kind"], label=act["label"]))
        c["actions"] = proposals
    result = svc.emit(
        db,
        staff,
        "result",
        dict(
            request=request_id,
            report=report,
            scope=scope,
            parcel_filter=parcel_filter,
            period=dates.label(dates.period(q)) if topic == "station" and dates.period(q) else "",
            topic=topic,
            filter=model.clean(q) if topic == "policy" else "",
            activity=bool(cards and cards[0].get("notice") == "activity"),
            draft=answer.body if answer else "",
            response=answer.model_dump() if answer else None,
            total=total,
        ),
    )
    db.commit()
    text = answer.answer if answer else "模型暂不可用。下方仅为系统查询和规则检查结果，未执行操作。"
    if topic == "notices" and not answer:
        text = "暂时无法生成文案，请稍后重试或检查物业模型配置。没有保存或发布任何内容。"
    if not cards and topic not in ("general", "notices"):
        text = "当前条件下没有匹配记录，请调整时间、状态或关键词。"
    if topic == "station" or direct or (not answer and topic in svc.OPS_ROLES and topic != "brief"):
        if topic == "billing":
            text = (
                (cards[0]["title"] + "\n" + cards[0]["detail"])
                if cards and not body.offset
                else f"{scope}，共 {max(0, total - 1)} 笔。"
            )
        else:
            unit = {"station": "件", "tickets": "单", "care": "人", "houses": "份", "support": "个会话"}.get(
                topic, "条"
            )
            text = f"{scope if topic == 'station' else title + ' · ' + scope}，共 {total} {unit}。"
            if total > len(cards) and cards:
                text += f" 当前显示第 {body.offset + 1}–{body.offset + len(cards)} 条。"
        if answer:
            text += "\n" + answer.answer
    return dict(
        id=result,
        scope=scope,
        exportable=bool(report),
        topic=topic,
        path=path,
        title=title,
        answer=text,
        model=bool(answer),
        cards=cards,
        total=total,
        next_offset=body.offset + len(cards) if body.offset + len(cards) < total else None,
    )


def execute(db, request, staff, p, b):
    topic, kind, key = p["topic"], p["kind"], p["key"]
    note = b.note.strip()
    if topic == "notices":
        if not b.title.strip() or not b.body.strip():
            raise HTTPException(400, "请填写标题和正文")
        if kind == "publish" and "【待填写】" in b.title + b.body:
            raise HTTPException(400, "请补齐待填写内容")
        if p["notice"] == "activity" and (not b.start_at or not b.start_at.tzinfo or not b.place.strip()):
            raise HTTPException(400, "请填写活动地点与开始时间")
        data = notices.NoticeIn(
            kind=p["notice"],
            title=b.title.strip(),
            body=b.body.strip(),
            place=b.place,
            start_at=b.start_at,
            capacity=b.capacity,
            published=kind == "publish",
        )
        return notices.add_notice(data, db, staff)["id"]
    models = ops.MODELS if topic in svc.OPS_ROLES else svc.MODELS
    row = db.get(models[p.get("source", topic)], key, with_for_update=True)
    if not row or svc.stamp(row) != p["stamp"]:
        raise HTTPException(409, "记录已变化，请重新查询确认")
    if topic in svc.OPS_ROLES:
        return ops.execute(db, staff, p, note, row)
    if kind == "reject" and not note:
        raise HTTPException(400, "请填写驳回原因")
    if topic in ("items", "houses"):
        if len(note) > 200:
            raise HTTPException(400, "审核说明最多 200 字")
        data = property_reviews.Review(
            ok=kind == "approve", note=note, relation=b.relation, version=getattr(row, "review_version", 0) or 0
        )
        handler = property_reviews.review_house if topic == "houses" else property_reviews.review_item
        handler(key, data, staff, db)
    elif topic == "talents":
        community_talents.review(db, key, ok=kind == "approve", reviewer=staff.id)
    elif topic == "tickets":
        if p["worker"] not in [w.id for w, _ in recommend_workers(db, row.category)]:
            raise HTTPException(409, "师傅排班已变化，请重新查询")
        tickets.assign(key, tickets.AssignIn(worker_id=p["worker"], note=note), request, db, staff)
    elif topic == "complaints":
        if kind != "accept" and not note:
            raise HTTPException(400, "请填写回复或实际办结说明")
        if p["source"] == "report":
            gov.advance(db, staff, key, {"accept": "accepted", "reply": "processing", "finish": "done"}[kind], note)
        else:
            complaints.handle(
                db, row, staff, status={"accept": "processing", "reply": "replied", "finish": "closed"}[kind], note=note
            )
    else:
        raise HTTPException(400, "不支持的操作")
    return key


@router.post("/confirm/{key}")
def confirm(key: int, body: Confirm, request: Request, staff: Staff = Depends(read), db: Session = Depends(get_db)):
    event = svc.event_for(db, staff, key, "proposal")
    p = event.payload
    svc.authorize(staff, p["topic"], write=True)
    if event.created_at < utcnow() - timedelta(minutes=15):
        raise HTTPException(409, "确认已过期，请重新查询")
    # 同一条建议的互斥按钮（如保存与发布）共用一次性凭据。
    siblings = db.scalars(
        select(PropertyAIEvent).where(
            PropertyAIEvent.staff_id == staff.id,
            PropertyAIEvent.kind == "proposal",
            PropertyAIEvent.id > p["request"],
            PropertyAIEvent.id <= event.id,
        )
    ).all()
    first = min(
        x.id
        for x in siblings
        if x.payload["request"] == p["request"]
        and x.payload["key"] == p["key"]
        and x.payload.get("source") == p.get("source")
    )
    try:
        svc.emit(db, staff, "executed", dict(proposal=event.id, action=p["kind"]), consumed=first)
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "此建议已执行，请重新查询") from None
    # 既有处理器的 commit 只释放保存点，凭据、业务和审计由外层统一提交。
    with Session(bind=db.connection(), join_transaction_mode="create_savepoint", expire_on_commit=False) as child:
        target = execute(child, request, child.get(Staff, staff.id), p, body)
        child.commit()
    log_operation(
        db,
        request,
        staff,
        "property_ai",
        svc.TOPICS[p["topic"]][0] + " #" + str(target),
        p["label"] + " · 已确认 · 建议 " + str(key) + (" · " + body.note[:160] if p["kind"] == "reject" else ""),
    )
    db.commit()
    return {"ok": True, "target": target, "message": p["label"] + "已完成"}


@router.get("/reports/{key}/{fmt}")
def download_report(
    key: int,
    fmt: Literal["docx", "xlsx", "pdf"],
    request: Request,
    staff: Staff = Depends(require("manager")),
    db: Session = Depends(get_db),
):
    from fastapi.responses import Response

    from ..services.property_exports import render

    event = svc.event_for(db, staff, key, "result")
    snapshot = event.payload.get("report")
    if not snapshot or snapshot["role"] != staff.role or event.payload["topic"] != "brief":
        raise HTTPException(403, "当前账号无权导出此简报")
    data, mime = render(snapshot, fmt)
    log_operation(db, request, staff, "export", f"工作简报 #{key}", fmt)
    db.commit()
    return Response(
        data,
        media_type=mime,
        headers={
            "Content-Disposition": f"attachment; filename=property-{key}.{fmt}",
            "Cache-Control": "private, no-store",
        },
    )
