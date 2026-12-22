"""政策库后台（B2-38～B2-41）：录入、上下架、Excel 导入、写入知识库、链接巡检报告（B3-48）。

居民端惠民政策助手（`/api/policy/...`，B3-44～B5-44，D-231）：画像授权、为我推荐、政策详情与材料清单、协助填表、我的申请。
给政策 MCP（`mcp/hys_policy/`，B3-47）的内部接口在 `internal`：`/api/internal/policy/search`、`/match`。
"""

from collections import Counter
from datetime import date
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, selectinload

from ..agent import policy as policy_kb
from ..config import DASHSCOPE_API_KEY
from ..db import get_db
from ..deps import current_resident, require
from ..models.houses import Resident
from ..models.policy import Policy, PolicyApplication, PolicyLinkCheck
from ..models.staff import Staff
from ..rules.policy import (
    APPLICATION_DONE,
    APPLICATION_STATUS,
    AUDIENCES,
    CHANNEL_MODES,
    FIELDS,
    IMPORT_MAX_MB,
    MATCH_RESULTS,
    NONE_VALUE,
    OPS,
    PAYOUTS,
    PROFILE_FIELDS,
    PUBLISHED,
    RECOMMEND,
    REGIONS,
    SOURCES,
    STATUS_FLOW,
    TOPICS,
)
from ..serial.policy import _day, application_out, policy_brief, policy_detail, resident_brief, resident_detail
from ..services import jobs
from ..services.policy import (
    DOCX,
    FORM_NOTE,
    XLSX,
    PolicyImport,
    active_consents,
    apply_policy,
    build_form,
    build_template,
    check_channel,
    check_condition,
    check_material,
    clean_extra,
    clean_policy,
    digest,
    form_of,
    form_rows,
    grant,
    link_report,
    match,
    match_all,
    materials_for,
    profile_hints,
    profile_of,
    publish_problems,
    published_for_residents,
    push_policy,
    rank,
    read_workbook,
    revoke,
    status_problem,
)
from ..services.staff import log_operation
from ..timeutil import cn_today, iso

admin = APIRouter(prefix="/api/policies", tags=["政策库"])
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


@admin.get("/meta")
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


@admin.get("")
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


@admin.get("/import-template")
def import_template(_: Staff = Depends(managers)):
    return Response(
        build_template(),
        media_type=XLSX,
        headers={"Content-Disposition": f"attachment; filename=policies.xlsx; filename*=UTF-8''{quote(TEMPLATE_NAME)}"},
    )


async def _read(file: UploadFile) -> tuple[bytes, dict]:
    raw = await file.read(IMPORT_MAX_MB * 1024 * 1024 + 1)
    return raw, read_workbook(file.filename or "", raw)


@admin.post("/import/preview")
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


@admin.post("/import")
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
    db.flush()
    result = plan.summary()
    codes = [i.code for i in plan.items.values() if i.action != "error" and i.values["status"] == PUBLISHED]
    result["pushed"] = sum(push_policy(db, db.scalar(select(Policy).where(Policy.code == c))) for c in codes)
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


@admin.post("/knowledge")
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


@admin.get("/{policy_id}")
def get_policy(policy_id: int, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    return policy_detail(_load(db, policy_id))


@admin.post("")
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


@admin.put("/{policy_id}")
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


@admin.post("/{policy_id}/status")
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
    pushed = push_policy(db, policy) if policy.status == PUBLISHED else 0  # 新上架推送给匹配的居民（B4-40）
    db.commit()
    return {**policy_detail(policy), "pushed": pushed}


@admin.delete("/{policy_id}")
def delete_policy(policy_id: int, request: Request, db: Session = Depends(get_db), staff: Staff = Depends(managers)):
    policy = _load(db, policy_id)
    if policy.status not in EDITABLE:
        raise HTTPException(400, f"「{policy.status}」的政策不能删除，只能下架")
    log_operation(db, request, staff, "policy_delete", f"{policy.code} {policy.name}", policy.status)
    db.delete(policy)
    db.commit()
    return {"ok": True}


# ---------- 原文链接巡检报告（B3-48） ----------


@admin.get("/links/report")
def links_report(db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """每条上架政策最近一次巡检结果，失效的在前；连续 2 次失效的标「请人工确认」。"""
    return link_report(db)


@admin.post("/links/check")
def links_check(_: Staff = Depends(managers)):
    """现在就巡检一次（只查 7 天内没查过的），和每天 4:20 的定时任务是同一个。"""
    run = jobs.run("policy.links")
    if run is None:
        raise HTTPException(409, "巡检正在跑，过一会儿再看")
    if not run.ok:
        raise HTTPException(500, f"巡检出错了：{run.result.splitlines()[-1]}")
    return {"checked": run.count}


# ====================================================================================================
# 居民端：惠民政策助手（B3-44～B5-44，D-231）。只看上架的居民政策；居民身份取令牌，不收参数里的居民编号。
# ====================================================================================================

mine = APIRouter(prefix="/api/policy", tags=["惠民政策（居民）"])


class ValueIn(BaseModel):
    value: str = ""


class ProfileIn(BaseModel):
    """第一次进来一次勾选好几项：字段 → 值。"""

    values: dict[str, str]


class FormIn(BaseModel):
    """生成申请表时临时填的，只用来生成这一份文件，不保存、不记日志（D-203）。"""

    性别: str = ""
    身份证号: str = ""
    开户银行: str = ""
    银行卡号: str = ""
    代办人姓名: str = ""
    代办人电话: str = ""


class ApplicationIn(BaseModel):
    status: str
    note: str = Field("", max_length=200)
    ready: list[str] = []
    remind_on: str = ""  # YYYY-MM-DD，空 = 不提醒


def _published(db: Session, code: str) -> Policy:
    p = db.scalar(
        select(Policy)
        .where(Policy.code == code, Policy.audience == "居民")
        .options(selectinload(Policy.conditions), selectinload(Policy.materials), selectinload(Policy.channels))
    )
    if not p:
        raise HTTPException(404, "没有这条政策")
    return p


def _visible(db: Session, me: Resident, code: str) -> Policy:
    """上架的都能看；下架的只有记过申请的居民能看（显示已下架）。"""
    p = _published(db, code)
    if p.status != PUBLISHED and not _application(db, me, p):
        raise HTTPException(404, "这条政策已经下架了")
    return p


def _application(db: Session, me: Resident, p: Policy) -> PolicyApplication | None:
    return db.scalar(
        select(PolicyApplication).where(PolicyApplication.resident_id == me.id, PolicyApplication.policy_id == p.id)
    )


@mine.get("/meta")
def resident_meta(_: Resident = Depends(current_resident)):
    """画像能填的项、申请状态、匹配结果的说法（docs/rules/policy.md）。"""
    fields = FIELDS["居民"]
    return {
        "fields": [
            {
                "name": name,
                "use": use,
                "kind": "生日" if name == "年龄" else fields[name].kind if name in fields else "档案",
                "options": list(fields[name].options) if name in fields else [],
            }
            for name, use in PROFILE_FIELDS.items()
        ],
        "none": NONE_VALUE,
        "results": MATCH_RESULTS,
        "application_status": APPLICATION_STATUS,
        "application_done": APPLICATION_DONE,
    }


@mine.get("/profile")
def get_profile(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我授权了哪些、填的什么、哪天授权的；hints 是房屋登记、老人档案里已有的，只提示，不自动授权。"""
    rows = {c.field: c for c in active_consents(db, me.id)}
    values = profile_of(db, me)
    return {
        "items": [
            {
                "field": name,
                "granted": name in rows,
                "value": values.get(name, ""),
                "granted_at": iso(rows[name].granted_at) if name in rows else None,
            }
            for name in PROFILE_FIELDS
        ],
        "hints": profile_hints(db, me),
    }


@mine.put("/profile")
def put_profile(body: ProfileIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一次授权好几项（第一次进来）。有一项不对整批不存。"""
    order = sorted(body.values.items(), key=lambda kv: kv[0] == "残疾等级")  # 先存身份再存残疾等级
    for name, value in order:
        grant(db, me, name, value)
    db.commit()
    return get_profile(me, db)


@mine.put("/profile/{field_name}")
def put_field(field_name: str, body: ValueIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    grant(db, me, field_name, body.value)
    db.commit()
    return get_profile(me, db)


@mine.delete("/profile/{field_name}")
def delete_field(field_name: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """撤回一项：值清掉，之后不再比对、不再填表、不再推送。"""
    revoke(db, me, field_name)
    db.commit()
    return get_profile(me, db)


@mine.get("/recommend")
def recommend(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """为我推荐（B3-46）：符合、可能符合、缺信息分三组，各带理由；没法自动比对的另列。"""
    groups: dict[str, list] = {k: [] for k in (*RECOMMEND, "请自己确认")}
    others = 0
    for p, m in match_all(db, me):
        if m.result in groups:
            groups[m.result].append(resident_brief(p, m.out()))
        else:
            others += 1
    for items in groups.values():  # 对上的条件多的在前：只靠户籍一条对上的排后面
        items.sort(key=lambda x: (-x["match"]["satisfied"], x["code"]))
    authorized = len(active_consents(db, me.id))
    missing = [f for item in groups["可能符合"] + groups["缺信息"] for f in item["match"]["missing"]]
    top_missing = [f for f, _ in Counter(missing).most_common(3)]
    return {"authorized": authorized, "groups": groups, "not_matched": others, "top_missing": top_missing}


@mine.get("/all")
def all_policies(topic: str = "", me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """全部上架的居民政策，带匹配结果（不符合的也在）。"""
    rows = [(p, m) for p, m in match_all(db, me) if not topic or p.topic == topic]
    rows.sort(key=lambda pair: (pair[0].updated_at, pair[0].id), reverse=True)
    return {"items": [resident_brief(p, m.out()) for p, m in rows], "topics": list(TOPICS["居民"])}


@mine.get("/p/{code}")
def resident_policy(
    code: str, proxy: bool = False, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """政策详情：条件逐条比对、材料清单（按我的情况，proxy=请人代办）、能不能协助填表、原文链接最近巡检、我的申请。"""
    p = _visible(db, me, code)
    profile = profile_of(db, me)
    m = match(p.conditions, profile, cn_today())
    check = db.scalar(
        select(PolicyLinkCheck).where(PolicyLinkCheck.policy_id == p.id).order_by(PolicyLinkCheck.id.desc())
    )
    app_row = _application(db, me, p)
    return {
        **resident_detail(p, m.out()),
        "materials": materials_for(p, profile, proxy),
        "form": form_of(p),
        "link": {"result": check.result, "checked_at": iso(check.checked_at)} if check else None,
        "application": application_out(app_row) if app_row else None,
    }


@mine.get("/p/{code}/form")
def form_preview(code: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请表预览：哪些格子已经用授权信息填好，哪些空着要本人填。"""
    p = _visible(db, me, code)
    name = form_of(p)
    if not name:
        raise HTTPException(404, "这条政策还没有能协助填的申请表，请到窗口领表")
    return {"form": name, "note": FORM_NOTE, "rows": form_rows(name, p, profile_of(db, me), {})}


@mine.post("/p/{code}/form")
def form_download(code: str, body: FormIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """生成填好的申请表（.docx）。身份证号、银行卡号只用在这一份文件里，不落库、不记日志（D-203）。"""
    p = _visible(db, me, code)
    name = form_of(p)
    if not name:
        raise HTTPException(404, "这条政策还没有能协助填的申请表，请到窗口领表")
    data = build_form(name, p, profile_of(db, me), clean_extra(body.model_dump()))
    filename = f"{p.code}-{name}.docx"
    return Response(
        data,
        media_type=DOCX,
        headers={
            "Content-Disposition": f"attachment; filename={p.code}.docx; filename*=UTF-8''{quote(filename)}",
            "Cache-Control": "no-store",
        },
    )


@mine.get("/applications")
def list_applications(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我的申请：进行中的在前，按更新时间倒序。"""
    rows = db.scalars(
        select(PolicyApplication)
        .where(PolicyApplication.resident_id == me.id)
        .options(selectinload(PolicyApplication.policy).selectinload(Policy.materials))
        .order_by(PolicyApplication.updated_at.desc())
    ).all()
    rows = sorted(rows, key=lambda a: a.status in APPLICATION_DONE)
    return {"items": [application_out(a) for a in rows]}


@mine.put("/applications/{code}")
def put_application(
    code: str, body: ApplicationIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """记一条申请或改进度（准备材料 / 已提交 / 审核中 / 已通过 / 未通过），勾已备好的材料，设提醒日期。"""
    p = _visible(db, me, code)
    if body.status not in APPLICATION_STATUS:
        raise HTTPException(400, f"状态只能是 {'、'.join(APPLICATION_STATUS)}")
    names = {m.name for m in p.materials}
    if set(body.ready) - names:
        raise HTTPException(400, "勾的材料不在这条政策的材料清单里，刷新一下再试")
    remind_on = None
    if body.remind_on:
        try:
            remind_on = date.fromisoformat(body.remind_on)
        except ValueError as e:
            raise HTTPException(400, "提醒日期要写成 2026-12-01 这样") from e
    row = _application(db, me, p)
    if remind_on is not None and remind_on < cn_today() and (row is None or remind_on != row.remind_on):
        raise HTTPException(400, "提醒日期不能早于今天")
    if row is None:
        if p.status != PUBLISHED:
            raise HTTPException(400, "这条政策已经下架，不能再记新的申请")
        row = PolicyApplication(resident_id=me.id, policy_id=p.id, ready=[])
        db.add(row)
    if remind_on != row.remind_on:
        row.reminded_at = None  # 换了日期，到点重新提醒
    row.status, row.note, row.remind_on = body.status, body.note.strip(), remind_on
    row.ready = [m.name for m in p.materials if m.name in body.ready]
    row.policy = p
    db.commit()
    return application_out(row)


@mine.delete("/applications/{code}")
def delete_application(code: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    p = _published(db, code)
    row = _application(db, me, p)
    if row is None:
        raise HTTPException(404, "没有记过这条申请")
    db.delete(row)
    db.commit()
    return {"ok": True}


# ---------- 给政策 MCP 的内部接口（B3-47，docs/mcp-tools/policy.md） ----------

internal = APIRouter(prefix="/policy", tags=["内部：惠民政策"])


def _tool_policy(p: Policy) -> dict:
    """给智能体看的一条政策：够它回答「给谁、给多少、怎么办、原文在哪」。"""
    return {
        "code": p.code,
        "name": p.name,
        "topic": p.topic,
        "summary": p.summary,
        "eligibility": p.eligibility,
        "benefit": p.benefit,
        "payout": p.payout,
        "region": p.region,
        "time_limit": p.time_limit,
        "effective_to": _day(p.effective_to),
        "materials": [m.name + (f"（{m.needed_when}）" if m.needed_when else "") for m in p.materials],
        "channels": [f"{c.mode} {c.name}" + (f" 电话 {c.phone}" if c.phone else "") for c in p.channels],
        "issuer": p.issuer,
        "url": p.url,
    }


@internal.get("/search")
def internal_search(q: str = Query(min_length=1, max_length=200), topic: str = "", db: Session = Depends(get_db)):
    if topic and topic not in TOPICS["居民"]:
        raise HTTPException(400, f"主题只能是 {'、'.join(TOPICS['居民'])}")
    return {"items": [_tool_policy(p) for p in rank(published_for_residents(db), q, topic)]}


@internal.get("/match")
def internal_match(resident_id: int, code: str = "", db: Session = Depends(get_db)):
    """按居民授权的信息比对：给 code 只比这一条，不给就返回推荐的三组（每组最多 10 条）。"""
    me = db.get(Resident, resident_id)
    if not me or not me.activated:
        raise HTTPException(403, "这位居民还没绑定")
    authorized = [c.field for c in active_consents(db, me.id)]
    profile, today = profile_of(db, me), cn_today()
    if code:
        p = db.scalar(select(Policy).where(Policy.code == code, Policy.audience == "居民", Policy.status == PUBLISHED))
        if not p:
            raise HTTPException(404, f"没有上架的政策 {code}")
        m = match(p.conditions, profile, today)
        return {"authorized": authorized, "items": [{"code": p.code, "name": p.name, **m.out()}]}
    items = []
    for p, m in match_all(db, me):
        if m.result in RECOMMEND:
            items.append({"code": p.code, "name": p.name, "summary": p.summary, **m.out()})
    items.sort(key=lambda x: RECOMMEND.index(x["result"]))
    return {"authorized": authorized, "items": items[:30]}


# 后台和居民端两组接口挂到同一个 router（main.py 只认 router、internal）
router = APIRouter()
router.include_router(admin)
router.include_router(mine)
