"""模型与数据运营：模型上线、授权审计、数据产品、数据资产入表。查之前先跑 run_tick（到期复审 / 回收、
月底出账、按月摊销，监控和访问日志补模拟到昨天）。"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import dataasset, datagov, dataprod, modelrel, rules
from ..db import get_db
from ..deps import audit, module
from ..fulfil import current_period
from ..models import (
    Agent,
    Community,
    DataAsset,
    DataBill,
    DataGrant,
    DataProduct,
    DataSub,
    ModelDay,
    ModelRelease,
    User,
)
from ..timeutil import CN, cn_date, cn_today, iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/md", tags=["model-data"])
MOD = "models"


def _communities(db: Session) -> list[dict]:
    return [
        {"id": c.id, "name": c.name}
        for c in db.scalars(select(Community).where(Community.active, Community.ai_enabled).order_by(Community.id))
    ]


@router.get("/options")
def options(_: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    return {
        "model": {
            "status": rules.MODEL_STATUS,
            "stages": rules.MODEL_STAGES,
            "stage_names": rules.MODEL_STAGE_NAMES,
            "kinds": rules.MODEL_KINDS,
            "gen_kinds": rules.MODEL_GEN_KINDS,
            "deploys": rules.MODEL_DEPLOYS,
            "eval_sets": {
                k: [{"key": s, "name": rules.EVAL_SETS[s]} for s in v] for k, v in rules.MODEL_EVAL_SETS.items()
            },
            "eval_bar": rules.EVAL_BAR,
            "latency_max": rules.MODEL_LATENCY_MAX,
            "gray": {
                "max_communities": rules.MODEL_GRAY_MAX_COMMUNITIES,
                "traffic": rules.MODEL_GRAY_TRAFFIC,
                "days": rules.MODEL_GRAY_DAYS,
                "min_calls": rules.MODEL_GRAY_MIN_CALLS,
                "uptime": rules.MODEL_UPTIME_MIN,
                "bad": rules.MODEL_BAD_MAX,
            },
            "platform_filing": rules.MODEL_PLATFORM_FILING,
            "margin_warn": rules.MODEL_MARGIN_WARN,
            "agents": [
                {"code": a.code, "name": a.name}
                for a in db.scalars(select(Agent).where(Agent.status != "archived").order_by(Agent.id))
            ],
        },
        "grant": {
            "datasets": rules.DATASETS,
            "kinds": rules.GRANTEE_KINDS,
            "third": rules.GRANT_THIRD,
            "basis": rules.GRANT_BASIS,
            "sensitive_basis": rules.GRANT_SENSITIVE_BASIS,
            "status": rules.GRANT_STATUS,
            "stages": rules.GRANT_STAGES,
            "stage_names": rules.GRANT_STAGE_NAMES,
            "months": rules.GRANT_MONTHS,
            "review_days": rules.GRANT_REVIEW_DAYS,
            "export_kinds": rules.GRANT_EXPORT_KINDS,
            "actions": rules.LOG_ACTIONS,
            "anomalies": rules.ANOMALIES,
            "auto_pause": rules.ANOMALY_PAUSE,
            "work_hours": rules.WORK_HOURS,
            "night_min": rules.NIGHT_EXPORT_MIN,
            "perm_dataset": rules.PERM_DATASET,
            "grantees": datagov.grantee_options(db),
            "approver_roles": rules.GRANT_APPROVER_ROLES,
        },
        "product": {
            "status": rules.DP_STATUS,
            "stages": rules.DP_STAGES,
            "stage_names": rules.DP_STAGE_NAMES,
            "units": rules.DP_UNITS,
            "levels": rules.DP_LEVELS,
            "level_names": rules.DP_LEVEL_NAMES,
            "bases": rules.DP_BASES,
            "k_min": rules.DP_K_MIN,
            "reid_k": rules.DP_REID_K,
            "reid_dim": rules.DP_REID_DIM,
            "verify_days": rules.DP_VERIFY_DAYS,
            "cycles": rules.DP_CYCLES,
            "subscriber_kinds": rules.DP_SUBSCRIBER_KINDS,
            "sub_status": rules.DP_SUB_STATUS,
            "categories": rules.CATEGORIES,
        },
        "asset": {
            "status": rules.DA_STATUS,
            "stages": rules.DA_STAGES,
            "stage_names": rules.DA_STAGE_NAMES,
            "owners": rules.DA_OWNERS,
            "owner_ok": rules.DA_OWNER_OK,
            "purposes": rules.DA_PURPOSES,
            "accounts": rules.DA_ACCOUNTS,
            "bases": rules.DA_BASES,
            "cost_kinds": rules.DA_COST_KINDS,
            "labor_rate": rules.DA_LABOR_RATE,
            "storage_monthly": rules.DA_STORAGE_MONTHLY,
            "label_price": rules.DA_LABEL_PRICE,
            "life_months": rules.DA_LIFE_MONTHS,
            "sale_units": rules.DA_SALE_UNITS,
            "moves": rules.DA_MOVES,
            "products": [
                {"id": d.id, "name": d.name, "status": d.status}
                for d in db.scalars(select(DataProduct).order_by(DataProduct.id))
            ],
        },
        "communities": _communities(db),
        "today": cn_today().isoformat(),
    }


class NoteIn(BaseModel):
    ok: bool = True
    note: str = Field("", max_length=500)


# ======================= 模型上线 =======================


def _shares(db: Session, rows: list[ModelRelease], rec: dict) -> dict[int, float | None]:
    """流量占比：灰度 = 分到的比例；全量 = 近 7 天调用占同类型在用模型的比例"""
    tot: dict[str, int] = {}
    for m in rows:
        if m.status == "full":
            tot[m.kind] = tot.get(m.kind, 0) + rec.get(m.id, {}).get("calls", 0)
    out = {}
    for m in rows:
        if m.status == "gray":
            out[m.id] = m.traffic / 100
        elif m.status == "full":
            t = tot.get(m.kind, 0)
            out[m.id] = rec.get(m.id, {}).get("calls", 0) / t if t else None
        else:
            out[m.id] = None
    return out


def model_out(db: Session, m: ModelRelease, now, rec: dict, share: float | None) -> dict:
    cost = modelrel.costs(m)
    i, o, priced = modelrel.prices(db, m, now)
    r = rec.get(m.id) or {}
    y = r.get("y") or {}
    names = {c.id: c.name for c in db.scalars(select(Community))}
    return {
        "id": m.id,
        "code": m.code,
        "name": m.name,
        "vendor": m.vendor,
        "kind": m.kind,
        "deploy": m.deploy,
        "use": m.use,
        "agents": m.agents,
        "target": m.target,
        "registered": m.code in rules.MODELS,
        "cost": cost,
        "price": [i, o],
        "priced": priced,
        "margin": modelrel.margin(cost, (i, o)),
        "filing": m.filing,
        "dpa": m.dpa,
        "status": m.status,
        "stopped_at": m.stopped_at,
        "reason": m.reason,
        "evals": m.evals,
        "gray_communities": m.gray_communities,
        "gray_names": [names.get(c, "") for c in m.gray_communities],
        "traffic": m.traffic,
        "share": share,
        "calls7": r.get("calls", 0),
        "latency": y.get("latency"),
        "uptime": y.get("uptime"),
        "latency7": r.get("latency"),
        "uptime7": r.get("uptime"),
        "replacement": m.replacement,
        "migrated": m.migrated,
        "created_by": m.created_by,
        "created_at": iso(m.created_at),
        "gray_at": iso(m.gray_at),
        "full_at": iso(m.full_at),
        "off_at": iso(m.off_at),
    }


def _model_stats(rows: list[ModelRelease], rec: dict) -> dict:
    live = [m for m in rows if m.status in ("gray", "full")]

    def wavg(ms, key):
        pts = [((rec.get(m.id) or {}).get("y") or {}) for m in ms]
        pts = [p for p in pts if p.get("calls")]
        n = sum(p["calls"] for p in pts)
        return round(sum(p[key] * p["calls"] for p in pts) / n, 4) if n else None

    return {
        "live": len(live),
        "gray": sum(m.status == "gray" for m in rows),
        "evaluating": sum(m.status in ("eval", "safety") for m in rows),
        "chat_latency": wavg([m for m in live if m.kind == "chat"], "latency"),
        "uptime": wavg(live, "uptime"),
    }


@router.get("/models")
def models(_: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    rows = list(db.scalars(select(ModelRelease).order_by(ModelRelease.id)))
    rec = modelrel.recent(db, now)
    sh = _shares(db, rows, rec)
    return {"rows": [model_out(db, m, now, rec, sh[m.id]) for m in rows], "stats": _model_stats(rows, rec)}


def _model(db: Session, mid: int) -> ModelRelease:
    m = db.get(ModelRelease, mid)
    if not m:
        raise HTTPException(404, "没有这个模型")
    return m


@router.get("/models/{mid}")
def model_detail(mid: int, _: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    m = _model(db, mid)
    rows = list(db.scalars(select(ModelRelease).order_by(ModelRelease.id)))
    rec = modelrel.recent(db, now)
    sh = _shares(db, rows, rec)
    y = cn_date(now) - timedelta(days=1)
    days = db.scalars(
        select(ModelDay).where(ModelDay.model_id == m.id, ModelDay.day > y - timedelta(days=14)).order_by(ModelDay.day)
    )
    by_code = {x.code: x.name for x in rows}
    return {
        **model_out(db, m, now, rec, sh[m.id]),
        "target_name": by_code.get(m.target, ""),
        "replacement_name": by_code.get(m.replacement, ""),
        "agent_names": [
            n for c, n in db.execute(select(Agent.code, Agent.name).where(Agent.code.in_(m.agents or ["-"])))
        ],
        "users": modelrel.users(db, m) if m.status in ("gray", "full") else [],
        "eval_block": modelrel.eval_block(m) if m.status == "eval" else [],
        "safety_block": modelrel.safety_block(db, m, now) if m.status == "safety" else [],
        "full_block": modelrel.full_block(db, m, now) if m.status == "gray" else [],
        "gray_stats": modelrel.gray_stats(db, m, now),
        "replacements": [{"code": x.code, "name": x.name} for x in modelrel.replacements(db, m)],
        "days": [
            {
                "day": d.day.isoformat(),
                "calls": d.calls,
                "latency": d.latency,
                "uptime": round(1 - d.errors / d.calls, 4) if d.calls else None,
                "bad": round(d.bad / d.calls, 4) if d.calls else None,
            }
            for d in days
        ],
        "events": events(db, "model", m.id),
    }


class ModelIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    vendor: str = Field(min_length=1, max_length=60)
    kind: str
    deploy: str
    use: str = Field("", max_length=60)
    agents: list[str] = []
    target: str = ""
    in_cost: float = 0
    out_cost: float = 0
    in_price: float = 0
    out_price: float = 0


@router.post("/models")
def model_create(body: ModelIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)):
    m = modelrel.create(
        db,
        name=body.name,
        vendor=body.vendor,
        kind=body.kind,
        deploy=body.deploy,
        use=body.use,
        agents=body.agents,
        target=body.target,
        cost=(body.in_cost, body.out_cost),
        price=(body.in_price, body.out_price),
        actor=user.name,
        at=utcnow(),
    )
    audit(db, user, MOD, "登记接入模型", m.name, f"{m.vendor} · {rules.MODEL_KINDS[m.kind]}")
    db.commit()
    return {"ok": True, "id": m.id}


class ModelActIn(BaseModel):
    note: str = Field("", max_length=500)
    filing: str = Field("", max_length=40)
    dpa: str = Field("", max_length=30)
    communities: list[int] = []
    traffic: int = 0
    replacement: str = ""


MODEL_ACTS = {
    "eval": "跑接入评估",
    "pass": "评估通过",
    "reject": "不通过",
    "safety": "登记备案 / 协议",
    "gray": "开始灰度",
    "adjust": "调整灰度",
    "full": "推进全量",
    "off": "下线",
    "reeval": "重新评估",
}


@router.post("/models/{mid}/{act}")
def model_act(
    mid: int, act: str, body: ModelActIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)
):
    m = _model(db, mid)
    now = utcnow()
    if act == "eval":
        modelrel.run_eval(db, m, user.name, now)
    elif act == "pass":
        modelrel.pass_eval(db, m, user.name, now)
    elif act == "reject":
        modelrel.reject(db, m, body.note, user.name, now)
    elif act == "safety":
        modelrel.set_safety(db, m, body.filing, body.dpa, user.name, now)
    elif act == "gray":
        modelrel.start_gray(db, m, body.communities, body.traffic, user.name, now)
    elif act == "adjust":
        modelrel.adjust_gray(db, m, body.communities, body.traffic, user.name, now)
    elif act == "full":
        modelrel.go_full(db, m, user.name, now)
    elif act == "off":
        modelrel.go_off(db, m, body.note, body.replacement, user.name, now)
    elif act == "reeval":
        modelrel.reeval(db, m, user.name, now)
    else:
        raise HTTPException(404, "没有这个操作")
    audit(db, user, MOD, f"模型{MODEL_ACTS[act]}", m.name, body.note[:80])
    db.commit()
    return {"ok": True, "status": m.status}


# ======================= 授权审计 =======================


def grant_out(g: DataGrant, calls: dict[int, int], bad: dict[int, int]) -> dict:
    ds = rules.DATASETS[g.dataset]
    return {
        "id": g.id,
        "no": g.no,
        "kind": g.grantee_kind,
        "grantee_id": g.grantee_id,
        "grantee": g.grantee,
        "dataset": g.dataset,
        "dataset_name": ds["name"],
        "fields": g.fields,
        "field_names": [ds["fields"].get(f, f) for f in g.fields],
        "sensitive": [ds["fields"][f] for f in g.fields if f in ds["sensitive"]],
        "direct": [ds["fields"][f] for f in g.fields if f in ds["direct"]],
        "purpose": g.purpose,
        "basis": g.basis,
        "daily_limit": g.daily_limit,
        "export": g.export,
        "status": g.status,
        "valid_from": g.valid_from.isoformat() if g.valid_from else None,
        "valid_to": g.valid_to.isoformat() if g.valid_to else None,
        "reason": g.reason,
        "applicant": g.applicant,
        "approver": g.approver,
        "calls30": calls.get(g.id, 0),
        "abnormal30": bad.get(g.id, 0),
        "created_at": iso(g.created_at),
        "approved_at": iso(g.approved_at),
        "paused_at": iso(g.paused_at),
        "closed_at": iso(g.closed_at),
    }


def access_out(r: dict) -> dict:
    a, g = r["row"], r["grant"]
    ds = rules.DATASETS[g.dataset]["fields"]
    return {
        "id": a.id,
        "at": iso(a.at),
        "grant_id": g.id,
        "grant_no": g.no,
        "grantee": g.grantee,
        "kind": g.grantee_kind,
        "dataset_name": rules.DATASETS[g.dataset]["name"],
        "action": a.action,
        "count": a.count,
        "fields": [ds.get(f, f) for f in a.fields],
        "extra": [ds.get(f, f) for f in a.fields if f not in g.fields],
        "denied": a.denied,
        "anomalies": r["anomalies"],
    }


def _per_grant(rows: list[dict]) -> tuple[dict[int, int], dict[int, int]]:
    calls: dict[int, int] = {}
    bad: dict[int, int] = {}
    for r in rows:
        gid = r["grant"].id
        if not r["row"].denied:
            calls[gid] = calls.get(gid, 0) + r["row"].count
        if r["anomalies"]:
            bad[gid] = bad.get(gid, 0) + 1
    return calls, bad


@router.get("/grants")
def grants(_: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    rows = datagov.access_since(db, now - timedelta(days=30))
    calls, bad = _per_grant(rows)
    gs = db.scalars(select(DataGrant).order_by(DataGrant.id.desc()))
    return {"rows": [grant_out(g, calls, bad) for g in gs], "stats": datagov.summary(db, now)}


@router.get("/access")
def access(abnormal: bool = False, _: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    """近 30 天访问日志（最新 300 条）；abnormal 只看异常"""
    run_tick(db)
    rows = datagov.access_since(db, utcnow() - timedelta(days=30))
    if abnormal:
        rows = [r for r in rows if r["anomalies"]]
    return [access_out(r) for r in reversed(rows[-300:])]


def _grant(db: Session, gid: int) -> DataGrant:
    g = db.get(DataGrant, gid)
    if not g:
        raise HTTPException(404, "没有这条授权")
    return g


@router.get("/grants/{gid}")
def grant_detail(gid: int, _: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    g = _grant(db, gid)
    rows = datagov.access_since(db, now - timedelta(days=30), g.id)
    calls, bad = _per_grant(rows)
    daily: dict[str, int] = {}
    for r in rows:
        if not r["row"].denied:
            k = f"{(r['row'].at + CN):%m-%d}"
            daily[k] = daily.get(k, 0) + r["row"].count
    return {
        **grant_out(g, calls, bad),
        "check": datagov.check(db, g) if g.status in ("apply", "approve") else [],
        "abnormal": [access_out(r) for r in reversed(rows) if r["anomalies"]][:30],
        "recent": [access_out(r) for r in reversed(rows)][:12],
        "daily": [  # 访问日志模拟补到昨天，图也画到昨天
            {
                "day": f"{cn_today() - timedelta(days=30 - i):%m-%d}",
                "count": daily.get(f"{cn_today() - timedelta(days=30 - i):%m-%d}", 0),
            }
            for i in range(30)
        ],
        "events": events(db, "grant", g.id),
    }


class GrantIn(BaseModel):
    kind: str
    grantee_id: int | None = None
    name: str = Field("", max_length=60)
    dataset: str
    fields: list[str] = []
    purpose: str = Field("", max_length=200)
    basis: str = ""
    daily_limit: int = Field(1000, ge=0, le=1000000)
    export: bool = False


@router.post("/grants")
def grant_apply(body: GrantIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)):
    now = utcnow()
    g = datagov.apply(
        db,
        kind=body.kind,
        grantee_id=body.grantee_id,
        name=body.name,
        dataset=body.dataset,
        fields=body.fields,
        purpose=body.purpose,
        basis=body.basis,
        daily_limit=body.daily_limit,
        export=body.export,
        actor=user.name,
        at=now,
    )
    audit(db, user, MOD, "提交数据授权申请", g.no, f"{g.grantee} · {rules.DATASETS[g.dataset]['name']}")
    db.commit()
    return {"ok": True, "id": g.id}


class AmendIn(BaseModel):
    fields: list[str] = []
    purpose: str = Field("", max_length=200)
    basis: str = ""
    daily_limit: int = Field(1000, ge=0, le=1000000)
    export: bool = False


@router.post("/grants/{gid}/amend")
def grant_amend(gid: int, body: AmendIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)):
    g = _grant(db, gid)
    datagov.amend(
        db,
        g,
        fields=body.fields,
        purpose=body.purpose,
        basis=body.basis,
        daily_limit=body.daily_limit,
        export=body.export,
        actor=user.name,
        at=utcnow(),
    )
    audit(db, user, MOD, "修改数据授权申请", g.no, g.purpose[:80])
    db.commit()
    return {"ok": True, "check": datagov.check(db, g)}


GRANT_ACTS = {
    "submit": "转审批",
    "decide": "审批",
    "review": "发起复审",
    "renew": "复审续期",
    "pause": "暂停",
    "resume": "整改转复审",
    "revoke": "回收",
}


@router.post("/grants/{gid}/{act}")
def grant_act(
    gid: int, act: str, body: NoteIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)
):
    g = _grant(db, gid)
    now = utcnow()
    if act == "submit":
        datagov.submit(db, g, user.name, now)
    elif act == "decide":
        datagov.decide(db, g, body.ok, body.note, user.name, user.role, now)
    elif act == "review":
        datagov.start_review(db, g, user.name, now, body.note)
    elif act == "renew":
        datagov.renew(db, g, body.note, user.name, user.role, now)
    elif act == "pause":
        datagov.pause(db, g, body.note, user.name, now)
    elif act == "resume":
        datagov.resume(db, g, body.note, user.name, now)
    elif act == "revoke":
        datagov.revoke(db, g, body.note, user.name, now)
    else:
        raise HTTPException(404, "没有这个操作")
    what = GRANT_ACTS[act] + ("" if act != "decide" else ("通过" if body.ok else "驳回"))
    audit(db, user, MOD, f"数据授权{what}", g.no, body.note[:80])
    db.commit()
    return {"ok": True, "status": g.status}


# ======================= 数据产品 =======================


def _last_period(now) -> str:
    y, m = map(int, current_period(now).split("-"))
    return f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"


def _filter_text(d: DataProduct) -> str:
    f = d.filters or {}
    out = []
    if f.get("min_age"):
        out.append(f"{f['min_age']} 岁以上")
    if f.get("categories"):
        out.append("只算" + "、".join(f["categories"]))
    return "；".join(out)


def product_out(d: DataProduct, subs: list[DataSub], last_rev: float) -> dict:
    live = [s for s in subs if s.status == "active"]
    base = rules.DP_BASES[d.base]
    return {
        "id": d.id,
        "no": d.no,
        "name": d.name,
        "desc": d.desc,
        "base": d.base,
        "base_name": base["name"],
        "unit": d.unit,
        "level": dataprod.level(d),
        "dims": d.dims,
        "dim_names": [base["dims"].get(x, x) for x in d.dims],
        "filter_text": _filter_text(d),
        "sources": [
            {
                "dataset": ds,
                "name": rules.DATASETS[ds]["name"],
                "fields": [rules.DATASETS[ds]["fields"].get(f, f) for f in fs],
            }
            for ds, fs in d.sources.items()
        ],
        "form": d.form,
        "cycle": d.cycle,
        "price": d.price,
        "status": d.status,
        "stage": dataprod.stage(d, len(live)),
        "stopped_at": d.stopped_at,
        "opinion": d.opinion,
        "subs": len(live),
        "subscribers": [s.subscriber for s in live],
        "subs_total": len(subs),
        "last_revenue": round(last_rev, 2),
        "verified": bool(d.checks.get("ok")) if d.checks else None,
        "verified_at": iso(d.verified_at),
        "listed_at": iso(d.listed_at),
        "off_at": iso(d.off_at),
        "created_by": d.created_by,
        "created_at": iso(d.created_at),
    }


def _subs_by_product(db: Session) -> dict[int, list[DataSub]]:
    out: dict[int, list[DataSub]] = {}
    for s in db.scalars(select(DataSub).order_by(DataSub.id)):
        out.setdefault(s.product_id, []).append(s)
    return out


@router.get("/products")
def products(_: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    last = _last_period(now)
    rev = dataprod.revenue(db, last)
    subs = _subs_by_product(db)
    rows = list(db.scalars(select(DataProduct).order_by(DataProduct.id)))
    live = [s for ss in subs.values() for s in ss if s.status == "active"]
    return {
        "rows": [product_out(d, subs.get(d.id, []), rev.get(d.id, 0)) for d in rows],
        "stats": {
            "listed": sum(d.status == "listed" for d in rows),
            "subscribers": len({s.subscriber for s in live}),
            "subs": len(live),
            "last_period": last,
            "last_revenue": round(sum(rev.values()), 2),
            "reviewing": sum(d.status in ("compliance", "desens") for d in rows),
        },
    }


def _product(db: Session, pid: int) -> DataProduct:
    d = db.get(DataProduct, pid)
    if not d:
        raise HTTPException(404, "没有这个数据产品")
    return d


@router.get("/products/{pid}")
def product_detail(pid: int, _: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    d = _product(db, pid)
    subs = list(db.scalars(select(DataSub).where(DataSub.product_id == d.id).order_by(DataSub.id)))
    rev = dataprod.revenue(db, _last_period(now))
    grants = []
    for ds, fs in d.sources.items():
        g = db.scalar(
            select(DataGrant)
            .where(DataGrant.grantee_kind == "product", DataGrant.grantee_id == d.id, DataGrant.dataset == ds)
            .order_by(DataGrant.id.desc())
            .limit(1)
        )
        grants.append(
            {
                "dataset": ds,
                "name": rules.DATASETS[ds]["name"],
                "fields": [rules.DATASETS[ds]["fields"].get(f, f) for f in fs],
                "grant": g and {"id": g.id, "no": g.no, "status": g.status, "valid_to": g.valid_to and str(g.valid_to)},
            }
        )
    bills = db.execute(
        select(DataBill, DataSub.subscriber)
        .join(DataSub, DataSub.id == DataBill.sub_id)
        .where(DataSub.product_id == d.id, DataBill.amount > 0)
        .order_by(DataBill.period.desc(), DataBill.id)
    ).all()
    share = dataprod.community_share(db, d, now)
    names = {c.id: c.name for c in db.scalars(select(Community))}
    legal_block = []
    if d.status == "compliance":
        legal_block = dataprod.grant_block(db, d)
        if dataprod.direct_fields(d):
            legal_block.append(f"用到了直接标识：{'、'.join(dataprod.direct_fields(d))}")
    expire = d.verified_at + timedelta(days=rules.DP_VERIFY_DAYS) if d.verified_at else None
    return {
        **product_out(d, subs, rev.get(d.id, 0)),
        "legal_note": d.legal_note,
        "checks": d.checks,
        "verify_expire": iso(expire),
        "records": dataprod.base_count(db, d.base, now),
        "matched": len(dataprod.records(db, d, d.base, now)),
        "grants": grants,
        "legal_block": legal_block,
        "list_block": dataprod.list_block(db, d, now) if d.status == "desens" else [],
        "sub_rows": [
            {
                "id": s.id,
                "subscriber": s.subscriber,
                "kind": s.kind,
                "start_on": s.start_on.isoformat(),
                "end_on": s.end_on.isoformat() if s.end_on else None,
                "status": s.status,
                "end_reason": s.end_reason,
            }
            for s in subs
        ],
        "bills": [
            {
                "id": b.id,
                "period": b.period,
                "subscriber": who,
                "days": b.days,
                "amount": b.amount,
                "settlement_id": b.settlement_id,
                "settlement_no": b.settlement.no if b.settlement else "",
                "settlement_status": b.settlement.status if b.settlement else "",
            }
            for b, who in bills
        ],
        "shares": [
            {"community": names.get(k, "?"), "share": round(v, 4)}
            for k, v in sorted(share.items(), key=lambda x: -x[1])
        ],
        "assets": [
            {"id": a.id, "no": a.no, "name": a.name, "status": a.status, "net": dataasset.net(db, a)}
            for a in db.scalars(select(DataAsset).where(DataAsset.product_id == d.id))
        ],
        "events": events(db, "dprod", d.id),
    }


class ProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    desc: str = Field("", max_length=200)
    base: str
    unit: str
    dims: list[str] = []
    min_age: int = Field(0, ge=0, le=120)
    categories: list[str] = []
    sources: dict[str, list[str]] = {}
    form: str = Field("", max_length=30)
    cycle: str = "month"
    price: float = Field(0, ge=0, le=10000000)


@router.post("/products")
def product_create(body: ProductIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)):
    filters: dict = {}
    if body.min_age:
        filters["min_age"] = body.min_age
    if body.categories:
        filters["categories"] = body.categories
    d = dataprod.create(
        db,
        name=body.name,
        desc=body.desc,
        base=body.base,
        unit=body.unit,
        dims=body.dims,
        filters=filters,
        sources=body.sources,
        form=body.form,
        cycle=body.cycle,
        price=body.price,
        actor=user.name,
        at=utcnow(),
    )
    audit(db, user, MOD, "数据产品立项", d.name, d.desc[:80])
    db.commit()
    return {"ok": True, "id": d.id}


class ProductActIn(BaseModel):
    ok: bool = True
    note: str = Field("", max_length=500)
    unit: str = ""
    dims: list[str] = []
    price: float = Field(0, ge=0, le=10000000)
    subscriber: str = Field("", max_length=60)
    kind: str = ""
    start: date | None = None


PRODUCT_ACTS = {
    "submit": "提交合规审查",
    "grants": "申请数据授权",
    "legal": "合规审查",
    "verify": "跑脱敏验证",
    "edit": "调整统计口径",
    "list": "上架",
    "off": "下架",
    "reopen": "重新提交",
    "subscribe": "模拟订阅",
}


@router.post("/products/{pid}/{act}")
def product_act(
    pid: int, act: str, body: ProductActIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)
):
    d = _product(db, pid)
    now = utcnow()
    if act == "submit":
        dataprod.submit(db, d, user.name, now)
    elif act == "grants":
        dataprod.request_grants(db, d, user.name, now)
    elif act == "legal":
        dataprod.legal(db, d, body.ok, body.note, user.name, now)
    elif act == "verify":
        dataprod.verify(db, d, user.name, now)
    elif act == "edit":
        dataprod.edit(db, d, body.unit, body.dims, body.price, user.name, now)
    elif act == "list":
        dataprod.list_(db, d, user.name, now)
    elif act == "off":
        dataprod.off(db, d, body.note, user.name, now)
    elif act == "reopen":
        dataprod.reopen(db, d, user.name, now)
    elif act == "subscribe":
        who = body.subscriber.strip()
        dataprod.subscribe(db, d, who, body.kind, body.start or cn_today(), f"{who or '订阅方'}（门户下单，模拟）", now)
    else:
        raise HTTPException(404, "没有这个操作")
    what = PRODUCT_ACTS[act] + ("" if act != "legal" else ("通过" if body.ok else "不通过"))
    audit(db, user, MOD, f"数据产品{what}", d.name, (body.note or body.subscriber)[:80])
    db.commit()
    return {"ok": True, "status": d.status}


@router.post("/subs/{sid}/end")
def sub_end(sid: int, body: NoteIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)):
    """订阅方在门户退订（模拟）"""
    s = db.get(DataSub, sid)
    if not s:
        raise HTTPException(404, "没有这个订阅")
    dataprod.end_sub(db, s, body.note, f"{s.subscriber}（门户退订，模拟）", utcnow())
    audit(db, user, MOD, "数据产品模拟退订", s.product.name, s.subscriber)
    db.commit()
    return {"ok": True}


# ======================= 数据资产入表 =======================


def asset_out(db: Session, a: DataAsset, now) -> dict:
    n, first = dataasset.volume(db, a.base, now, a.ext_volume)
    booked = a.status in ("booked", "later")
    lines = a.cost_lines if booked else dataasset.cost_lines(db, a, now)
    return {
        "id": a.id,
        "no": a.no,
        "name": a.name,
        "desc": a.desc,
        "base": a.base,
        "base_name": rules.DA_BASES[a.base],
        "volume": n,
        "volume_text": dataasset.scale_text(n),
        "since": first.isoformat() if first else None,
        "owner": a.owner,
        "owner_name": rules.DA_OWNERS.get(a.owner, ""),
        "owner_note": a.owner_note,
        "purpose": a.purpose,
        "account": a.account or rules.DA_ACCOUNTS[a.purpose],
        "status": a.status,
        "cost": dataasset.total(lines),
        "book_amount": a.book_amount,
        "net": dataasset.net(db, a),
        "product_id": a.product_id,
        "product": a.product.name if a.product else "",
        "product_status": a.product.status if a.product else "",
        "booked_at": iso(a.booked_at),
        "created_at": iso(a.created_at),
    }


@router.get("/assets")
def assets(_: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    rows = list(db.scalars(select(DataAsset).order_by(DataAsset.id)))
    return {"rows": [asset_out(db, a, now) for a in rows], "stats": dataasset.stats(db)}


def _asset(db: Session, aid: int) -> DataAsset:
    a = db.get(DataAsset, aid)
    if not a:
        raise HTTPException(404, "没有这项数据资源")
    return a


@router.get("/assets/{aid}")
def asset_detail(aid: int, _: User = Depends(module(MOD)), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    a = _asset(db, aid)
    booked = a.status in ("booked", "later")
    lines = a.cost_lines if booked else dataasset.cost_lines(db, a, now)
    ia = a.account == rules.DA_ACCOUNTS["self"]
    mv = dataasset.moves(db, a)
    return {
        **asset_out(db, a, now),
        "compliance_note": a.compliance_note,
        "manual": a.manual,
        "cost_lines": [{**x, "name": rules.DA_COST_KINDS[x["kind"]]} for x in lines],
        "cost_now": dataasset.total(dataasset.cost_lines(db, a, now)) if booked else None,
        "book_block": dataasset.book_block(db, a, now) if a.status == "cost" else [],
        "months_held": dataasset.months_held(a, now) if booked else 0,
        "monthly": round(a.book_amount / rules.DA_LIFE_MONTHS, 2) if booked and ia else None,
        "per_unit": round(a.book_amount / rules.DA_SALE_UNITS, 2) if booked and not ia else None,
        "moves": [
            {"id": m.id, "period": m.period, "kind": m.kind, "amount": m.amount, "note": m.note, "at": iso(m.at)}
            for m in mv
        ],
        "events": events(db, "asset", a.id),
    }


class AssetIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    desc: str = Field("", max_length=200)
    base: str
    ext_volume: int = Field(0, ge=0, le=10**10)
    purpose: str = "self"
    product_id: int | None = None


@router.post("/assets")
def asset_create(body: AssetIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)):
    a = dataasset.create(
        db,
        name=body.name,
        desc=body.desc,
        base=body.base,
        ext_volume=body.ext_volume,
        purpose=body.purpose,
        product_id=body.product_id,
        actor=user.name,
        at=utcnow(),
    )
    audit(db, user, MOD, "数据资源列入目录", a.name, rules.DA_BASES[a.base])
    db.commit()
    return {"ok": True, "id": a.id}


class AssetActIn(BaseModel):
    note: str = Field("", max_length=500)
    owner: str = ""
    kind: str = ""
    hours: float = Field(0, ge=0, le=100000)
    amount: float = Field(0, ge=0, le=100000000)
    ref: str = Field("", max_length=40)


ASSET_ACTS = {
    "rights": "提交确权材料",
    "confirm": "权属确认",
    "back": "确权退回",
    "compliance": "合规评估通过",
    "cost": "归集成本",
    "book": "入表",
}


@router.post("/assets/{aid}/{act}")
def asset_act(
    aid: int, act: str, body: AssetActIn, user: User = Depends(module(MOD, write=True)), db: Session = Depends(get_db)
):
    a = _asset(db, aid)
    now = utcnow()
    if act == "rights":
        dataasset.submit_rights(db, a, body.owner, body.note, user.name, now)
    elif act == "confirm":
        dataasset.confirm_rights(db, a, user.name, now)
    elif act == "back":
        dataasset.back_rights(db, a, body.note, user.name, now)
    elif act == "compliance":
        dataasset.pass_compliance(db, a, body.note, user.name, now)
    elif act == "cost":
        dataasset.add_cost(db, a, body.kind, body.hours, body.amount, body.ref, body.note, user.name, now)
    elif act == "book":
        dataasset.book(db, a, user.name, now)
    else:
        raise HTTPException(404, "没有这个操作")
    audit(db, user, MOD, f"数据资产{ASSET_ACTS[act]}", a.name, body.note[:80])
    db.commit()
    return {"ok": True, "status": a.status}


# ======================= 全局看板 =======================


def summary(db: Session) -> dict:
    """全局看板「模型与数据运营」的实时数字和待办（调用方先跑过 run_tick）"""
    now = utcnow()
    ms = list(db.scalars(select(ModelRelease)))
    gs = datagov.summary(db, now)
    week = datagov.access_since(db, now - timedelta(days=7))
    ds = list(db.scalars(select(DataProduct)))
    last = _last_period(now)
    return {
        "models_live": sum(m.status in ("gray", "full") for m in ms),
        "models_gray": sum(m.status == "gray" for m in ms),
        "gray_ready": [m.name for m in ms if m.status == "gray" and not modelrel.full_block(db, m, now)],
        "models_safety": sum(m.status == "safety" for m in ms),
        "grants_approve": sum(g.status == "approve" for g in db.scalars(select(DataGrant))),
        "grants_todo": gs["todo"],
        "grants_paused": gs["paused"],
        "abnormal30": gs["abnormal"],
        "abnormal7": sum(bool(r["anomalies"]) and not r["row"].denied for r in week),
        "products_listed": sum(d.status == "listed" for d in ds),
        "products_review": sum(d.status in ("compliance", "desens") for d in ds),
        "data_period": last,
        "data_revenue": round(sum(dataprod.revenue(db, last).values()), 2),
        "assets_net": dataasset.stats(db)["net_total"],
        "assets_cost": sum(
            a.status == "cost" and not dataasset.book_block(db, a, now)
            for a in db.scalars(select(DataAsset).where(DataAsset.status == "cost"))
        ),
    }
