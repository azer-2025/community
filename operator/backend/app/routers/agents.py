import re
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import evals, rules
from ..db import get_db
from ..deps import audit, module
from ..models import Agent, AgentEvent, AgentTemplate, AgentVersion, Community, DailyStat, Feedback, KnowledgeBase, User
from ..serial import agent_row, feedback_out, user_brief, version_out
from ..services import agent_live, answer
from ..timeutil import cn_today, iso, utcnow

router = APIRouter(prefix="/api/agents", tags=["智能体资产"])


def stats_by_agent(db: Session, days: int = 30) -> dict[int, dict]:
    since = cn_today() - timedelta(days=days - 1)
    rows = db.execute(
        select(DailyStat.agent_id, func.sum(DailyStat.conversations), func.sum(DailyStat.complaints))
        .where(DailyStat.day >= since)
        .group_by(DailyStat.agent_id)
    ).all()
    return {aid: {"calls": c, "complaints": cp} for aid, c, cp in rows}


def get_agent(db: Session, agent_id: int) -> Agent:
    a = db.get(Agent, agent_id)
    if not a:
        raise HTTPException(404, "没有这个智能体")
    return a


def event(db: Session, a: Agent, user: User, action: str, detail: str = "") -> None:
    db.add(AgentEvent(agent_id=a.id, actor_id=user.id, action=action, detail=detail))
    audit(db, user, "agents", action, a.name, detail)
    a.updated_at = utcnow()


@router.get("")
def list_agents(user: User = Depends(module("agents")), db: Session = Depends(get_db)):
    stats = stats_by_agent(db)
    return [agent_row(a, stats.get(a.id)) for a in db.scalars(select(Agent).order_by(Agent.id))]


@router.get("/{agent_id}")
def detail(agent_id: int, user: User = Depends(module("agents")), db: Session = Depends(get_db)):
    a = get_agent(db, agent_id)
    versions = db.scalars(
        select(AgentVersion).where(AgentVersion.agent_id == a.id).order_by(AgentVersion.number.desc())
    ).all()
    events = db.scalars(
        select(AgentEvent).where(AgentEvent.agent_id == a.id).order_by(AgentEvent.at.desc()).limit(40)
    ).all()
    feedback = db.scalars(
        select(Feedback).where(Feedback.agent_id == a.id).order_by(Feedback.created_at.desc()).limit(10)
    ).all()
    comms = {c.id: c for c in db.scalars(select(Community))}
    return {
        **agent_row(a, stats_by_agent(db).get(a.id)),
        "live": agent_live(db, a),
        "next_status": rules.AGENT_FLOW[a.status],
        "current_version_id": a.current_version_id,
        "versions": [version_out(v, a.current_version_id) for v in versions],
        "events": [
            {"id": e.id, "action": e.action, "detail": e.detail, "actor": user_brief(e.actor), "at": iso(e.at)}
            for e in events
        ],
        "feedback": [feedback_out(f) for f in feedback],
        "community_state": [
            {
                "id": cid,
                "name": comms[cid].name,
                "gray": cid in a.gray_communities,
                "live": agent_live(db, a, comms[cid]),
            }
            for cid in a.communities
            if cid in comms
        ],
    }


CODE = re.compile(r"^[a-z][a-z0-9-]{1,38}$")


class AgentIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    code: str
    scene: str
    audience: str
    description: str = Field("", max_length=500)
    owner_id: int | None = None
    business: str = Field("", max_length=120)
    sla: str = Field("", max_length=120)
    update_cycle: str = Field("", max_length=40)
    template_id: int | None = None

    @field_validator("code")
    @classmethod
    def code_ok(cls, v: str) -> str:
        if not CODE.match(v):
            raise ValueError("编码只能用小写字母、数字和短横线，字母开头")
        return v

    @field_validator("scene")
    @classmethod
    def scene_ok(cls, v: str) -> str:
        if v not in rules.SCENES:
            raise ValueError("不认识的场景")
        return v

    @field_validator("audience")
    @classmethod
    def audience_ok(cls, v: str) -> str:
        if v not in rules.AUDIENCES:
            raise ValueError("不认识的服务对象")
        return v


@router.post("")
def create(body: AgentIn, user: User = Depends(module("agents", write=True)), db: Session = Depends(get_db)):
    if db.scalar(select(Agent.id).where(Agent.code == body.code)):
        raise HTTPException(409, f"编码 {body.code} 已经被用了")
    a = Agent(
        **body.model_dump(exclude={"template_id"}), status="draft", roles=[body.audience], template_id=body.template_id
    )
    a.owner_id = body.owner_id or user.id
    db.add(a)
    db.flush()
    t = db.get(AgentTemplate, body.template_id) if body.template_id else None
    v = AgentVersion(
        agent_id=a.id,
        number=1,
        prompt=t.prompt if t else "",
        welcome=t.welcome if t else "",
        fallback=t.fallback if t else "",
        tools=t.tools if t else [],
        capabilities=t.capabilities if t else {"multi_turn": True, "image": False, "transfer": True},
        note=f"从模板「{t.name}」新建" if t else "新建",
        created_by=user.id,
    )
    db.add(v)
    if t:
        t.used += 1
    db.flush()
    a.current_version_id = v.id
    event(db, a, user, "新建", v.note)
    db.commit()
    return {"id": a.id}


class InfoIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    description: str = Field("", max_length=500)
    owner_id: int | None = None
    business: str = Field("", max_length=120)
    sla: str = Field("", max_length=120)
    update_cycle: str = Field("", max_length=40)


@router.put("/{agent_id}")
def update_info(
    agent_id: int, body: InfoIn, user: User = Depends(module("agents", write=True)), db: Session = Depends(get_db)
):
    a = get_agent(db, agent_id)
    for k, v in body.model_dump().items():
        setattr(a, k, v)
    event(db, a, user, "修改台账", "名称、描述、负责人、对接业务、SLA、更新周期")
    db.commit()
    return {"ok": True}


class VersionIn(BaseModel):
    prompt: str = Field(min_length=1, max_length=8000)
    welcome: str = Field("", max_length=500)
    fallback: str = Field(min_length=1, max_length=500)
    kb_ids: list[int] = []
    tools: list[str] = []
    capabilities: dict = {}
    note: str = Field(min_length=1, max_length=200)


@router.post("/{agent_id}/versions")
def save_version(
    agent_id: int, body: VersionIn, user: User = Depends(module("agents", write=True)), db: Session = Depends(get_db)
):
    """保存配置 = 新增一个版本（不会马上生效，要发布）。"""
    a = get_agent(db, agent_id)
    if a.status == "archived":
        raise HTTPException(400, "已归档的智能体不能再改")
    bad = [t for t in body.tools if t not in rules.TOOLS]
    if bad:
        raise HTTPException(400, f"不认识的工具：{'、'.join(bad)}")
    if a.audience == "resident":
        internal = [rules.TOOLS[t]["name"] for t in body.tools if rules.TOOLS[t]["scope"] == "internal"]
        if internal:
            raise HTTPException(400, f"居民用的智能体不能开放后台数据工具：{'、'.join(internal)}")
    known = set(db.scalars(select(KnowledgeBase.id)))
    if set(body.kb_ids) - known:
        raise HTTPException(400, "选的知识库不存在")
    number = (db.scalar(select(func.max(AgentVersion.number)).where(AgentVersion.agent_id == a.id)) or 0) + 1
    v = AgentVersion(agent_id=a.id, number=number, created_by=user.id, **body.model_dump())
    db.add(v)
    db.flush()
    # 草稿还没发布过，保存即生效（方便调试）；已经在用的要走发布
    if a.status == "draft":
        a.current_version_id = v.id
    event(db, a, user, "保存版本", f"v{number}：{body.note}")
    db.commit()
    return {"id": v.id, "number": number}


@router.post("/{agent_id}/versions/{version_id}/publish")
def publish(
    agent_id: int, version_id: int, user: User = Depends(module("agents", write=True)), db: Session = Depends(get_db)
):
    """发布某个版本为当前版本；发布旧版本就是回滚。新版本要先有通过的基准问答集、红队安全集评测报告（回滚不用）。"""
    a = get_agent(db, agent_id)
    v = db.get(AgentVersion, version_id)
    if not v or v.agent_id != a.id:
        raise HTTPException(404, "没有这个版本")
    if v.id == a.current_version_id:
        raise HTTPException(400, f"v{v.number} 已经是当前版本")
    old = a.current_version
    rollback = bool(old and v.number < old.number)
    block = "" if rollback or a.status == "draft" else evals.publish_block(db, v)
    if block:
        raise HTTPException(400, block)
    a.current_version_id = v.id
    v.published_at = utcnow()
    event(
        db,
        a,
        user,
        "回滚" if rollback else "发布",
        f"v{old.number if old else '-'} → v{v.number}" + (f"（{v.note}）" if v.note else ""),
    )
    db.commit()
    return {"ok": True}


class StatusIn(BaseModel):
    status: str
    reason: str = Field("", max_length=200)


@router.post("/{agent_id}/status")
def change_status(
    agent_id: int, body: StatusIn, user: User = Depends(module("agents", write=True)), db: Session = Depends(get_db)
):
    a = get_agent(db, agent_id)
    if body.status not in rules.AGENT_FLOW[a.status]:
        raise HTTPException(
            400, f"「{rules.AGENT_STATUS[a.status]}」不能直接改成「{rules.AGENT_STATUS.get(body.status, body.status)}」"
        )
    if body.status == "gray" and not a.gray_communities:
        raise HTTPException(400, "先在投放配置里选好灰度试用的小区")
    if body.status in ("gray", "online") and not a.communities:
        raise HTTPException(400, "先在投放配置里选好启用的小区")
    if body.status in ("gray", "online") and not a.entries:
        raise HTTPException(400, "先在投放配置里选好前端入口")
    old = a.status
    a.status = body.status
    event(
        db,
        a,
        user,
        {
            "testing": "转测试",
            "gray": "灰度投放",
            "online": "正式上线",
            "offline": "下线",
            "archived": "归档",
            "draft": "退回草稿",
        }[body.status],
        f"{rules.AGENT_STATUS[old]} → {rules.AGENT_STATUS[body.status]}" + (f"：{body.reason}" if body.reason else ""),
    )
    db.commit()
    return {"ok": True}


class DeployIn(BaseModel):
    communities: list[int]
    gray_communities: list[int] = []
    roles: list[str]
    entries: list[str]


@router.put("/{agent_id}/deploy")
def deploy(
    agent_id: int, body: DeployIn, user: User = Depends(module("agents", write=True)), db: Session = Depends(get_db)
):
    a = get_agent(db, agent_id)
    known = {c.id: c for c in db.scalars(select(Community))}
    if set(body.communities) - set(known):
        raise HTTPException(400, "选的小区不存在")
    if set(body.gray_communities) - set(body.communities):
        raise HTTPException(400, "灰度小区必须在启用小区里")
    if set(body.roles) - set(rules.AUDIENCES) or set(body.entries) - set(rules.ENTRIES):
        raise HTTPException(400, "角色或入口不认识")
    # 权限隔离：网格员 / 物业内部用的智能体，居民不可见
    if a.audience != "resident" and "resident" in body.roles:
        raise HTTPException(400, f"这是给{rules.AUDIENCES[a.audience]}用的内部智能体，不能开放给居民")
    a.communities, a.gray_communities, a.roles, a.entries = (
        body.communities,
        body.gray_communities,
        body.roles,
        body.entries,
    )
    names = "、".join(known[c].name for c in body.communities) or "无"
    event(
        db,
        a,
        user,
        "修改投放",
        f"小区：{names}；角色：{'、'.join(rules.AUDIENCES[r] for r in body.roles)}；入口：{'、'.join(rules.ENTRIES[e] for e in body.entries)}",
    )
    db.commit()
    return {"ok": True}


class ToggleIn(BaseModel):
    enabled: bool
    reason: str = Field("", max_length=200)


@router.post("/{agent_id}/toggle")
def toggle(
    agent_id: int, body: ToggleIn, user: User = Depends(module("emergency", write=True)), db: Session = Depends(get_db)
):
    """应急开关：关掉后所有小区、所有入口立即不可用，居民看到兜底话术、引导人工。"""
    a = get_agent(db, agent_id)
    if not body.enabled and not body.reason.strip():
        raise HTTPException(400, "紧急关停要写原因")
    a.enabled = body.enabled
    event(db, a, user, "恢复服务" if body.enabled else "紧急关停", body.reason)
    db.commit()
    return {"ok": True}


class TestIn(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    version_id: int | None = None


@router.post("/{agent_id}/test")
def test(agent_id: int, body: TestIn, user: User = Depends(module("agents")), db: Session = Depends(get_db)):
    """测试面板：用某个版本（默认当前版本）回答一个模拟居民的问题，返回回答和过程。"""
    a = get_agent(db, agent_id)
    v = db.get(AgentVersion, body.version_id) if body.version_id else a.current_version
    if not v or v.agent_id != a.id:
        raise HTTPException(404, "没有这个版本")
    out = answer(db, v, body.question)
    return {**out, "version": v.number, "outcome_name": rules.OUTCOMES[out["outcome"]]}
