"""用户运营 · 消息触达：触达任务的新建、审核、排期、撤回；发送和回执随 run_tick 推进（查之前先跑）。"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import message, rules
from ..db import get_db
from ..deps import audit, module
from ..fulfil import FlowError
from ..models import Community, MsgSend, MsgTask, Resident, User
from ..timeutil import cn_date, cn_today, iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/messages", tags=["messages"])


@router.get("/options")
def options(_: User = Depends(module("users")), db: Session = Depends(get_db)):
    comms = db.scalars(select(Community).where(Community.active).order_by(Community.id))
    return {
        "status": rules.MSG_STATUS,
        "stages": rules.MSG_STAGES,
        "kinds": rules.MSG_KINDS,
        "checks": rules.MSG_CHECKS,
        "channels": {
            k: {x: v[x] for x in ("name", "open_name", "per_min", "window_h", "cost", "personal", "fail")}
            for k, v in rules.MSG_CHANNELS.items()
        },
        "task_channels": rules.MSG_TASK_CHANNELS,
        "audiences": rules.MSG_AUDIENCES,
        "sources": rules.MSG_SOURCES,
        "daily_max": rules.MSG_DAILY_MAX,
        "weekly_max": rules.MSG_WEEKLY_MARKETING_MAX,
        "week_days": rules.MSG_WEEK_DAYS,
        "quiet": rules.MSG_QUIET,
        "dup_days": rules.MSG_DUP_DAYS,
        "voice_age": rules.MSG_VOICE_AGE,
        "min_lead_min": rules.MSG_MIN_LEAD_MIN,
        "max_chars": rules.MSG_MAX_CHARS,
        "sms_chars": rules.MSG_SMS_CHARS,
        "sms_sign": rules.MSG_SMS_SIGN,
        "unsub_suffix": rules.MSG_UNSUB_SUFFIX,
        "agent_days": rules.MSG_AGENT_DAYS,
        "marketing_approvers": rules.MSG_MARKETING_APPROVERS,
        "categories": rules.CATEGORIES,
        "communities": [{"id": c.id, "name": c.name} for c in comms],
        "today": cn_today().isoformat(),
    }


def task_out(t: MsgTask, st: dict) -> dict:
    return {
        "id": t.id,
        "no": t.no,
        "title": t.title,
        "kind": t.kind,
        "channel": t.channel,
        "audience": t.audience,
        "audience_category": t.audience_category,
        "community_id": t.community_id,
        "building": t.building,
        "audience_name": message.audience_name(t),
        "content": t.content,
        "send_at": iso(t.send_at),
        "status": t.status,
        "source": t.source,
        "creator": t.creator,
        "reviewer": t.reviewer,
        "opinion": t.opinion,
        "check": t.check,
        "estimate": t.estimate,
        "created_at": iso(t.created_at),
        "submitted_at": iso(t.submitted_at),
        "decided_at": iso(t.decided_at),
        "started_at": iso(t.started_at),
        "last_plan_at": iso(t.last_plan_at),
        "done_at": iso(t.done_at),
        "stats": st,
    }


@router.get("/tasks")
def tasks(_: User = Depends(module("users")), db: Session = Depends(get_db)):
    run_tick(db)
    rows = list(db.scalars(select(MsgTask).order_by(MsgTask.send_at.desc(), MsgTask.id.desc())))
    st = message.task_stats(db, [t.id for t in rows], utcnow())
    return [task_out(t, st[t.id]) for t in rows]


@router.get("/overview")
def overview(_: User = Depends(module("users")), db: Session = Depends(get_db)):
    run_tick(db)
    return message.overview(db, utcnow())


def _task(db: Session, tid: int) -> MsgTask:
    t = db.get(MsgTask, tid)
    if not t:
        raise HTTPException(404, "没有这个触达任务")
    return t


@router.get("/tasks/{tid}")
def detail(tid: int, _: User = Depends(module("users")), db: Session = Depends(get_db)):
    run_tick(db)
    t = _task(db, tid)
    now = utcnow()
    blocked = db.scalars(
        select(MsgSend).where(MsgSend.task_id == t.id, MsgSend.status == "blocked").order_by(MsgSend.plan_at).limit(20)
    )

    def who(s: MsgSend) -> dict:
        r = s.resident
        return {
            "id": s.id,
            "name": f"{r.name}（{r.no}）" if r else f"{s.community.name}大屏",
            "community": s.community.name,
            "from_hub": bool(r and r.hub_id),
            "channel": s.channel,
            "at": iso(s.plan_at),
            "block": s.block,
        }

    return {
        **task_out(t, message.task_stats(db, [t.id], now)[t.id]),
        "text": message.text_of(t.kind, t.channel, t.content),
        "blocked_list": [who(s) for s in blocked],
        "events": events(db, "msg", t.id),
    }


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=60)
    kind: str
    channel: str
    audience: str
    audience_category: str = ""
    community_id: int | None = None
    building: int | None = None
    content: str = Field(min_length=1, max_length=rules.MSG_MAX_CHARS)
    send_at: datetime

    def fields(self) -> dict:
        d = self.model_dump()
        t = d["send_at"]
        d["send_at"] = t.astimezone(UTC).replace(tzinfo=None) if t.tzinfo else t
        return d


@router.post("/estimate")
def estimate(body: TaskIn, _: User = Depends(module("users")), db: Session = Depends(get_db)):
    """填表时预估（不保存）：按此刻的受众圈多少人、多少会被拦、改发、短信费用、敏感词"""
    f = body.fields()
    now = utcnow()
    try:
        message._validate(db, f, now)
        warn = ""
    except FlowError as e:  # 表单还没填对时照样给预估，把不对的地方一起提示
        warn = str(e)
    return {**message.estimate(db, f, now), "invalid": warn}


@router.post("/tasks")
def create(body: TaskIn, user: User = Depends(module("users", write=True)), db: Session = Depends(get_db)):
    t = message.create(db, body.fields(), user.name, utcnow())
    audit(db, user, "users", "新建触达任务", t.no, f"{t.title} · {rules.MSG_CHANNELS[t.channel]['name']}")
    db.commit()
    return {"id": t.id}


@router.put("/tasks/{tid}")
def update(tid: int, body: TaskIn, user: User = Depends(module("users", write=True)), db: Session = Depends(get_db)):
    t = _task(db, tid)
    message.update(db, t, body.fields(), user.name, utcnow())
    audit(db, user, "users", "修改触达任务", t.no, t.title)
    db.commit()
    return {"ok": True}


class ActIn(BaseModel):
    ok: bool = True
    note: str = Field("", max_length=300)


@router.post("/tasks/{tid}/{act}")
def act(
    tid: int, act: str, body: ActIn, user: User = Depends(module("users", write=True)), db: Session = Depends(get_db)
):
    t = _task(db, tid)
    now = utcnow()
    if act == "submit":
        message.submit(db, t, user.name, now)
        name = "提交审核"
    elif act == "decide":
        message.decide(db, t, body.ok, body.note, user.name, user.role, now)
        name = "审核通过" if body.ok else "审核退回"
    elif act == "withdraw":
        message.withdraw(db, t, body.note, user.name, now)
        name = "撤回排期"
    else:
        raise HTTPException(404, "没有这个操作")
    audit(db, user, "users", f"触达任务{name}", t.no, body.note)
    db.commit()
    return {"ok": True, "status": t.status}


class PrefIn(BaseModel):
    resident_no: str = Field(min_length=1, max_length=12)
    marketing: bool
    note: str = Field("", max_length=30)


@router.post("/prefs")
def pref(body: PrefIn, user: User = Depends(module("users", write=True)), db: Session = Depends(get_db)):
    """客服登记：居民来电要求退订营销消息 / 恢复接收"""
    r = db.scalar(select(Resident).where(Resident.no == body.resident_no.strip().upper()))
    if not r:
        raise FlowError("没有这个居民编号")
    if not body.note.strip():
        raise FlowError("写一下居民怎么要求的（比如来电、到前台）")
    what = "恢复接收营销消息" if body.marketing else "退订营销消息"
    message.set_pref(db, r, body.marketing, f"客服登记：{body.note.strip()}", utcnow())
    audit(db, user, "users", f"客服登记{what}", r.no, body.note)
    db.commit()
    return {"ok": True}


def summary(db: Session) -> dict:
    """全局看板用：待审核（营销类要管理员）、今天排期、本月触达"""
    review = db.scalars(select(MsgTask.kind).where(MsgTask.status == "review")).all()
    today = cn_today()
    sched = db.scalars(select(MsgTask.send_at).where(MsgTask.status == "scheduled")).all()
    ov = message.overview(db, utcnow())
    return {
        "review": len(review),
        "review_marketing": sum(k == "marketing" for k in review),
        "scheduled_today": sum(cn_date(t) == today for t in sched),
        "reach": ov["reach"],
        "blocked": sum(ov["blocked"].values()),
    }
