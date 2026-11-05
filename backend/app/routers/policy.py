"""政策库后台（B2-38～B2-41）：录入、上下架、Excel 导入、写入知识库。居民端、MCP 用的接口在 W3（B3-46、B3-47）。"""

from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, selectinload

from ..agent import policy as policy_kb
from ..config import DASHSCOPE_API_KEY
from ..db import get_db
from ..deps import require
from ..models.policy import Policy
from ..models.staff import Staff
from ..rules.policy import (
    AUDIENCES,
    CHANNEL_MODES,
    FIELDS,
    IMPORT_MAX_MB,
    OPS,
    PAYOUTS,
    PUBLISHED,
    REGIONS,
    SOURCES,
    STATUS_FLOW,
    TOPICS,
)
from ..serial.policy import policy_brief, policy_detail
from ..services.policy import (
    XLSX,
    PolicyImport,
    apply_policy,
    build_template,
    check_channel,
    check_condition,
    check_material,
    clean_policy,
    digest,
    publish_problems,
    read_workbook,
    status_problem,
)
from ..services.staff import log_operation

router = APIRouter(prefix="/api/policies", tags=["政策库"])
managers = require("manager")
TEMPLATE_NAME = "政策导入模板.xlsx"
EDITABLE = ("草稿", "待核对")  # 新建时能选的状态；上架、下架走 /status


class ConditionIn(BaseModel):
    group_no: str = ""
    field: str
    op: str
    value: str = ""
    note: str = ""


class MaterialIn(BaseModel):
    name: str
    copies: str = ""
    note: str = ""
    needed_when: str = ""


class ChannelIn(BaseModel):
    mode: str
    name: str
    address: str = ""
    phone: str = ""


class PolicyIn(BaseModel):
    """字段名同 models/policy.py；日期写 YYYY-MM-DD。校验在 services/policy.py，和 Excel 导入同一套。"""

    code: str
    name: str
    audience: str
    topic: str
    summary: str
    eligibility: str
    exclusive: str = ""
    benefit: str
    amount: int | None = None
    payout: str = ""
    time_limit: str = ""
    effective_from: str
    effective_to: str = ""
    apply_from: str = ""
    apply_to: str = ""
    region: str
    issuer: str
    doc_no: str = ""
    source: str
    url: str
    validity: str
    compiled_by: str
    compiled_on: str
    review: str = ""
    status: str = "草稿"
    conditions: list[ConditionIn] = []
    materials: list[MaterialIn] = []
    channels: list[ChannelIn] = []


class StatusIn(BaseModel):
    status: str
    review: str | None = None  # 上架时可以顺便填核对情况


def _load(db: Session, policy_id: int) -> Policy:
    policy = db.get(Policy, policy_id)
    if not policy:
        raise HTTPException(404, "政策不存在")
    return policy


def _clean(body: PolicyIn) -> tuple[dict, list[dict], list[dict], list[dict]]:
    """接口传来的政策 → 整理好的值；有错一次列全，400。"""
    raw = {
        k: ("" if v is None else str(v))
        for k, v in body.model_dump(exclude={"conditions", "materials", "channels"}).items()
    }
    values, errors = clean_policy({k: v.strip() for k, v in raw.items()})
    conditions = [{k: v.strip() for k, v in c.model_dump().items()} for c in body.conditions]
    materials = [{k: v.strip() for k, v in m.model_dump().items()} for m in body.materials]
    channels = [{k: v.strip() for k, v in c.model_dump().items()} for c in body.channels]
    for i, c in enumerate(conditions, start=1):
        errors += [f"条件第 {i} 行：{e}" for e in check_condition(values["audience"], c)]
    for i, m in enumerate(materials, start=1):
        errors += [f"材料第 {i} 行：{e}" for e in check_material(m)]
    for i, c in enumerate(channels, start=1):
        errors += [f"渠道第 {i} 行：{e}" for e in check_channel(c)]
    if errors:
        raise HTTPException(400, "；".join(errors))
    return values, conditions, materials, channels


@router.get("/meta")
def meta(_: Staff = Depends(managers)):
    """录入页要用的取值（docs/rules/policy.md）。"""
    return {
        "audiences": list(AUDIENCES),
        "topics": TOPICS,
        "regions": REGIONS,
        "payouts": PAYOUTS,
        "sources": SOURCES,
        "channel_modes": CHANNEL_MODES,
        "status_flow": STATUS_FLOW,
        "ops": OPS,
        "fields": {
            audience: [
                {"name": name, "kind": f.kind, "ops": f.ops, "values": f.values, "options": f.options}
                for name, f in fields.items()
            ]
            for audience, fields in FIELDS.items()
        },
        "import_max_mb": IMPORT_MAX_MB,
    }


@router.get("")
def list_policies(
    audience: str = "",
    status: str = "",
    topic: str = "",
    q: str = "",
    page: int = Query(1, ge=1),
    size: int = Query(30, ge=1, le=100),
    db: Session = Depends(get_db),
    _: Staff = Depends(managers),
):
    """分页列政策；counts 是按对象、主题、关键词筛选后各状态的条数（不受状态筛选影响，给状态标签用）。"""
    match = select(Policy.id)
    if audience:
        match = match.where(Policy.audience == audience)
    if topic:
        match = match.where(Policy.topic == topic)
    if q:
        like = f"%{q}%"
        match = match.where(or_(Policy.code.like(like), Policy.name.like(like), Policy.summary.like(like)))
    counts = dict(
        db.execute(select(Policy.status, func.count()).where(Policy.id.in_(match)).group_by(Policy.status)).all()
    )
    if status:
        match = match.where(Policy.status == status)
    total = db.scalar(select(func.count()).select_from(match.subquery()))
    items = db.scalars(
        select(Policy)
        .where(Policy.id.in_(match))
        .options(selectinload(Policy.conditions), selectinload(Policy.materials), selectinload(Policy.channels))
        .order_by(case((Policy.audience == "居民", 0), else_=1), Policy.code)  # 居民政策在前
        .offset((page - 1) * size)
        .limit(size)
    ).all()
    return {
        "total": total,
        "counts": {s: counts.get(s, 0) for s in STATUS_FLOW},
        "page": page,
        "size": size,
        "items": [policy_brief(p) for p in items],
    }


@router.get("/import-template")
def import_template(_: Staff = Depends(managers)):
    return Response(
        build_template(),
        media_type=XLSX,
        headers={"Content-Disposition": f"attachment; filename=policies.xlsx; filename*=UTF-8''{quote(TEMPLATE_NAME)}"},
    )


async def _read(file: UploadFile) -> tuple[bytes, dict]:
    raw = await file.read(IMPORT_MAX_MB * 1024 * 1024 + 1)
    return raw, read_workbook(file.filename or "", raw)


@router.post("/import/preview")
async def import_preview(file: UploadFile, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """导入第一步（B2-39）：按编号把四张表归到一起逐条检查，返回每条会新增、覆盖还是出错，不写库。"""
    raw, sheets = await _read(file)
    plan = PolicyImport(db, sheets)
    return {
        "file": file.filename,
        "digest": digest(raw),
        **plan.summary(),
        "items": [i.out() for i in plan.items.values()],
    }


@router.post("/import")
async def import_confirm(
    request: Request,
    file: UploadFile,
    digest_: str = Form(alias="digest"),
    db: Session = Depends(get_db),
    staff: Staff = Depends(managers),
):
    """导入第二步：确认写入预览过的文件，有错的条目不导入。"""
    raw, sheets = await _read(file)
    if digest(raw) != digest_:
        raise HTTPException(409, "上传的文件和预览的不是同一个，请重新预览后再导入")
    plan = PolicyImport(db, sheets)
    plan.write(db)
    result = plan.summary()
    log_operation(
        db,
        request,
        staff,
        "policy_import",
        (file.filename or "")[:80],
        f"新增 {result['new']} 条、覆盖 {result['replace']} 条，有错没导入 {result['errors']} 条",
    )
    db.commit()
    items = [i.out() for i in plan.items.values() if i.action == "error"]
    return {"file": file.filename, **result, "items": items}


@router.post("/knowledge")
def sync_knowledge(db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """把上架的政策整库写进知识库 policy（B2-40）：先删后写，下架的随之从知识库消失。要连百炼做嵌入。"""
    if not DASHSCOPE_API_KEY:
        raise HTTPException(503, "服务器没有配置 DASHSCOPE_API_KEY，暂时写不了知识库")
    with httpx.Client(timeout=60) as http:
        try:
            count = policy_kb.load(db, http)
        except httpx.HTTPError as e:
            raise HTTPException(502, f"调用百炼嵌入接口失败：{e}") from e
    return {"count": count}


@router.get("/{policy_id}")
def get_policy(policy_id: int, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    return policy_detail(_load(db, policy_id))


@router.post("")
def create_policy(body: PolicyIn, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    values, conditions, materials, channels = _clean(body)
    if values["status"] not in EDITABLE:
        raise HTTPException(400, "新建的政策只能是草稿或待核对，核对后再上架")
    if db.scalar(select(Policy.id).where(Policy.code == values["code"])):
        raise HTTPException(409, f"编号 {values['code']} 已经有了，换一个")
    policy = Policy()
    apply_policy(policy, values, conditions, materials, channels)
    db.add(policy)
    db.commit()
    return policy_detail(policy)


@router.put("/{policy_id}")
def update_policy(policy_id: int, body: PolicyIn, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """改内容；状态不在这里改（走 /status），编号不能改。上架中的政策改完仍要满足上架条件。"""
    policy = _load(db, policy_id)
    values, conditions, materials, channels = _clean(body)
    if values["code"] != policy.code:
        raise HTTPException(400, "编号不能改；要换编号请新建一条")
    values["status"] = policy.status
    if policy.status == PUBLISHED:
        problems = publish_problems(values["review"], len(channels), values["effective_to"])
        if problems:
            raise HTTPException(400, f"这条政策在上架中，改完要仍能上架：{'；'.join(problems)}")
    apply_policy(policy, values, conditions, materials, channels)
    db.commit()
    return policy_detail(policy)


@router.post("/{policy_id}/status")
def change_status(
    policy_id: int, body: StatusIn, request: Request, db: Session = Depends(get_db), staff: Staff = Depends(managers)
):
    policy = _load(db, policy_id)
    problem = status_problem(policy.status, body.status)
    if problem:
        raise HTTPException(400, problem)
    if body.review is not None:
        if len(body.review.strip()) > 200:
            raise HTTPException(400, "核对情况超过 200 个字")
        policy.review = body.review.strip()
    if body.status == PUBLISHED:
        problems = publish_problems(policy.review, len(policy.channels), policy.effective_to)
        if problems:
            raise HTTPException(400, f"还不能上架：{'；'.join(problems)}")
    before, policy.status = policy.status, body.status
    log_operation(db, request, staff, "policy_status", f"{policy.code} {policy.name}", f"{before} → {policy.status}")
    db.commit()
    return policy_detail(policy)


@router.delete("/{policy_id}")
def delete_policy(policy_id: int, request: Request, db: Session = Depends(get_db), staff: Staff = Depends(managers)):
    policy = _load(db, policy_id)
    if policy.status not in EDITABLE:
        raise HTTPException(400, f"「{policy.status}」的政策不能删除，只能下架")
    log_operation(db, request, staff, "policy_delete", f"{policy.code} {policy.name}", policy.status)
    db.delete(policy)
    db.commit()
    return {"ok": True}
