from collections import Counter

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import audit, module
from ..hub import Hub, get_hub, pull_feedback
from ..models import Agent, Feedback, User
from ..serial import feedback_out
from ..services import similarity
from ..timeutil import utcnow

router = APIRouter(prefix="/api/feedback", tags=["反馈工单"])


@router.get("")
def list_feedback(
    status: str | None = None,
    tag: str | None = None,
    agent_id: int | None = None,
    mine: bool = False,
    user: User = Depends(module("feedback")),
    db: Session = Depends(get_db),
):
    stmt = select(Feedback).order_by(Feedback.created_at.desc())
    if status:
        stmt = stmt.where(Feedback.status == status)
    if tag:
        stmt = stmt.where(Feedback.tag == tag)
    if agent_id:
        stmt = stmt.where(Feedback.agent_id == agent_id)
    if mine:
        stmt = stmt.where(Feedback.assignee_id == user.id)
    counts = dict(db.execute(select(Feedback.status, func.count()).group_by(Feedback.status)).all())
    return {
        "items": [feedback_out(f) for f in db.scalars(stmt)],
        "counts": {k: counts.get(k, 0) for k in rules.FEEDBACK_STATUS},
    }


@router.get("/top")
def top(user: User = Depends(module("feedback")), db: Session = Depends(get_db)):
    """高频问题：按智能体 × 标签汇总；内容相近的反馈归成一类（按文字相似度聚）。"""
    rows = db.scalars(select(Feedback)).all()
    by_pair = Counter((f.agent.name if f.agent else "未关联", f.tag) for f in rows)
    clusters: list[dict] = []
    for f in rows:
        for c in clusters:
            if similarity(f.content, c["sample"]) >= 0.3 or similarity(c["sample"], f.content) >= 0.3:
                c["count"] += 1
                c["ids"].append(f.id)
                break
        else:
            clusters.append(
                {
                    "sample": f.content,
                    "count": 1,
                    "ids": [f.id],
                    "tag_name": rules.FEEDBACK_TAGS[f.tag],
                    "agent": f.agent.name if f.agent else "未关联",
                }
            )
    clusters.sort(key=lambda c: -c["count"])
    return {
        "pairs": [
            {"agent": a, "tag": t, "tag_name": rules.FEEDBACK_TAGS[t], "count": n}
            for (a, t), n in by_pair.most_common(10)
        ],
        "clusters": clusters[:10],
        "by_tag": [
            {"tag": t, "name": rules.FEEDBACK_TAGS[t], "count": n}
            for t, n in Counter(f.tag for f in rows).most_common()
        ],
    }


@router.get("/{fid}")
def detail(fid: int, user: User = Depends(module("feedback")), db: Session = Depends(get_db)):
    f = db.get(Feedback, fid)
    if not f:
        raise HTTPException(404, "没有这条反馈")
    return feedback_out(f, with_conversation=True)


class UpdateIn(BaseModel):
    status: str | None = None
    assignee_id: int | None = None
    resolution: str | None = None
    solution: str | None = Field(None, max_length=1000)
    iteration: str | None = Field(None, max_length=200)


@router.post("/{fid}")
def update(fid: int, body: UpdateIn, user: User = Depends(module("feedback")), db: Session = Depends(get_db)):
    """分配、填处理方案、标记修复、关联迭代任务。测试账号可以提交处理意见，但不能关闭。"""
    f = db.get(Feedback, fid)
    if not f:
        raise HTTPException(404, "没有这条反馈")
    changes = []
    if body.assignee_id is not None:
        assignee = db.get(User, body.assignee_id)
        if not assignee:
            raise HTTPException(400, "没有这个处理人")
        f.assignee_id = assignee.id
        if f.status == "pending":
            f.status = "processing"
        changes.append(f"分配给 {assignee.name}")
    if body.resolution is not None:
        if body.resolution not in rules.RESOLUTIONS:
            raise HTTPException(400, "不认识的处理方式")
        f.resolution = body.resolution
        changes.append(f"归类：{rules.RESOLUTIONS[body.resolution]}")
    if body.solution is not None:
        f.solution = body.solution
    if body.iteration is not None:
        f.iteration = body.iteration
        if body.iteration:
            changes.append(f"关联迭代：{body.iteration}")
    if body.status is not None:
        if body.status not in rules.FEEDBACK_STATUS:
            raise HTTPException(400, "不认识的状态")
        if body.status in ("fixed", "closed"):
            if user.role not in rules.WRITE_ROLES:
                raise HTTPException(403, "测试账号不能标记修复或关闭")
            if not (f.resolution and f.solution.strip()):
                raise HTTPException(400, "标记修复前先选处理方式、写处理方案")
        f.status = body.status
        changes.append(rules.FEEDBACK_STATUS[body.status])
    f.updated_at = utcnow()
    audit(db, user, "feedback", "处理反馈", f"反馈 #{f.id}", "；".join(changes))
    db.commit()
    return feedback_out(f)


class CreateIn(BaseModel):
    source: str
    community_id: int | None = None
    agent_id: int | None = None
    tag: str
    content: str = Field(min_length=1, max_length=1000)


@router.post("")
def create(body: CreateIn, user: User = Depends(module("feedback")), db: Session = Depends(get_db)):
    """运营代录反馈（电话、现场收集的）。"""
    if body.source not in rules.FEEDBACK_SOURCES or body.tag not in rules.FEEDBACK_TAGS:
        raise HTTPException(400, "来源或标签不认识")
    if body.agent_id and not db.get(Agent, body.agent_id):
        raise HTTPException(400, "没有这个智能体")
    f = Feedback(**body.model_dump())
    db.add(f)
    audit(db, user, "feedback", "代录反馈", body.content[:40])
    db.commit()
    return {"id": f.id}


@router.post("/hub/pull")
def pull_hub(
    user: User = Depends(module("feedback", write=True)), db: Session = Depends(get_db), hub: Hub = Depends(get_hub)
):
    """把居民在居民端新提的反馈从中台拉过来（D-115）；页面打开时调一次。中台连不上返回 502，页面照实提示。"""
    n = pull_feedback(db, hub)
    if n:
        audit(db, user, "feedback", "拉取居民端反馈", "", f"{n} 条")
    db.commit()
    return {"imported": n}
