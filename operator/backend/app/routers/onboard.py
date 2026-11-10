"""服务商入驻审核、资质核验、接入配置。能不能接单、能接多少按证照和入驻环节现算（qualify）。"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import onboard, qualify, rules
from ..db import get_db
from ..deps import audit, module
from ..fulfil import current_period, open_orders
from ..models import Community, Credential, Provider, User
from ..timeutil import cn_date, iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/onboard", tags=["onboard"])


def _names(db: Session) -> dict[int, str]:
    return {c.id: c.name for c in db.scalars(select(Community))}


def cred_out(c: Credential, now) -> dict:
    day = cn_date(now)
    state = qualify.cert_state(c, day)
    p = c.provider
    bad = state in ("expired", "fail")
    effect = ""
    if qualify.onboarded(p):
        if bad:
            effect = "停岗" if c.holder else "服务商停派"
        elif state in ("manual", "wait") and not c.holder and qualify.company_problem(p, day):
            effect = "服务商停派"
    return {
        "id": c.id,
        "provider_id": p.id,
        "provider": p.short,
        "provider_name": p.name,
        "provider_stage": p.stage,
        "onboarded": qualify.onboarded(p),
        "kind": c.kind,
        "holder": c.holder,
        "no": c.no,
        "method": c.method,
        "result": c.result,
        "state": state,
        "note": c.note,
        "expire_on": c.expire_on.isoformat() if c.expire_on else None,
        "days_left": qualify.days_left(c, day),
        "uploaded_at": iso(c.uploaded_at),
        "effect": effect,
    }


def provider_out(db: Session, p: Provider, now, names: dict[int, str]) -> dict:
    day = cn_date(now)
    period = current_period(now)
    nxt = onboard.next_period(now)
    rate, rate_next = qualify.rate_for(p, period), qualify.rate_for(p, nxt)
    states = [qualify.cert_state(c, day) for c in p.credentials]
    soon = [c for c in p.credentials if qualify.cert_state(c, day) == "ok" and (qualify.days_left(c, day) or 999) <= 30]
    return {
        "id": p.id,
        "code": p.code,
        "name": p.name,
        "short": p.short,
        "category": p.category,
        "communities": p.communities,
        "community_names": [names[i] for i in p.communities],
        "legal": p.legal,
        "phone": p.phone,
        "credit_code": p.credit_code,
        "staff": p.staff,
        "channel": p.channel,
        "stage": p.stage,
        "rejected": p.rejected,
        "opinion": p.opinion,
        "handler": p.handler,
        "submitted_at": iso(p.submitted_at),
        "access_mode": p.access_mode,
        "access_status": p.access_status,
        "cases_passed": p.cases_passed,
        "cases_total": rules.ACCESS_CASES[p.access_mode],
        "trial_community_id": p.trial_community_id,
        "trial_community": names.get(p.trial_community_id),
        "trial_started_at": iso(p.trial_started_at),
        "live_at": iso(p.live_at),
        "paused": p.paused,
        "pause_reason": p.pause_reason,
        "signed": rate is not None or rate_next is not None,
        "rate": rate,
        "rate_next": rate_next if rate_next != rate else None,
        "next_period": nxt,
        "grade": p.grade,
        "weight": qualify.weight(p),
        "capacity": p.capacity,
        "capacity_now": qualify.capacity(p, now),
        "load": open_orders(db, p.id),
        "onboarded": qualify.onboarded(p),
        "block": qualify.dispatch_block(p, now) if qualify.onboarded(p) else "",
        "gaps": qualify.material_gaps(p, day),
        "missing": qualify.missing_uploads(p),
        "off_duty": qualify.off_duty(p, day),
        "certs": {
            "total": len(states),
            "bad": sum(s in ("expired", "fail") for s in states),
            "pending": sum(s in ("manual", "wait") for s in states),
            "soon": len(soon),
        },
    }


@router.get("/options")
def options(_: User = Depends(module("services")), db: Session = Depends(get_db)):
    now = utcnow()
    return {
        "stages": rules.ONBOARD_STAGES,
        "categories": rules.CATEGORIES,
        "required": {c: dict(zip(("company", "staff"), qualify.required(c), strict=True)) for c in rules.CATEGORIES},
        "services": {c: [k for k, v in rules.SERVICES.items() if v[0] == c] for c in rules.CATEGORIES},
        "cert_result": rules.CERT_RESULT,
        "cert_methods": rules.CERT_METHODS,
        "access_modes": rules.ACCESS_MODES,
        "access_cases": rules.ACCESS_CASES,
        "access_status": rules.ACCESS_STATUS,
        "remind_days": rules.REMIND_DAYS,
        "staff_capacity": rules.STAFF_CAPACITY,
        "share_rate_default": rules.SHARE_RATE_DEFAULT,
        "share_rate_range": rules.SHARE_RATE_RANGE,
        "capacity_range": rules.CAPACITY_RANGE,
        "trial": {
            "weight": rules.TRIAL_WEIGHT,
            "days": rules.TRIAL_DAYS,
            "min_orders": rules.TRIAL_MIN_ORDERS,
            "pass_score": rules.TRIAL_PASS_SCORE,
        },
        "communities": [
            {"id": c.id, "name": c.name}
            for c in db.scalars(select(Community).where(Community.active).order_by(Community.id))
        ],
        "period": current_period(now),
        "next_period": onboard.next_period(now),
        "today": cn_date(now).isoformat(),
    }


# ---------------- 服务商（入驻申请） ----------------


@router.get("/providers")
def providers(_: User = Depends(module("services")), db: Session = Depends(get_db)):
    run_tick(db)
    now, names = utcnow(), _names(db)
    rows = db.scalars(select(Provider).order_by(Provider.submitted_at.desc()))
    return [provider_out(db, p, now, names) for p in rows]


def _get(db: Session, pid: int) -> Provider:
    p = db.get(Provider, pid)
    if not p:
        raise HTTPException(404, "没有这个服务商")
    return p


@router.get("/providers/{pid}")
def provider_detail(pid: int, _: User = Depends(module("services")), db: Session = Depends(get_db)):
    run_tick(db)
    p = _get(db, pid)
    now = utcnow()
    company, staff = qualify.required(p.category)
    return {
        **provider_out(db, p, now, _names(db)),
        "required": {"company": company, "staff": staff},
        "credentials": [cred_out(c, now) for c in p.credentials],
        "rates": [{"rate": r.rate, "from_period": r.from_period, "actor": r.actor, "note": r.note} for r in p.rates],
        "trial": onboard.trial_eval(db, p, now) if p.stage == "trial" and p.trial_started_at else None,
        "services": [k for k, v in rules.SERVICES.items() if v[0] == p.category],
        "events": events(db, "provider", p.id),
    }


class ApplyIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    short: str = Field("", max_length=20)
    category: str
    communities: list[int]
    legal: str = Field(min_length=1, max_length=20)
    phone: str = Field(min_length=5, max_length=20)
    credit_code: str = Field("", max_length=18)
    staff: int = Field(1, ge=1, le=500)


@router.post("/providers")
def create(body: ApplyIn, user: User = Depends(module("services", write=True)), db: Session = Depends(get_db)):
    p = onboard.apply(db, **body.model_dump(), channel="运营代录", actor=user.name, at=utcnow())
    audit(db, user, "services", "代录入驻申请", p.name, p.category)
    db.commit()
    return {"id": p.id}


class ProviderAct(BaseModel):
    note: str = Field("", max_length=300)
    ok: bool = True
    rate: float | None = None
    capacity: int | None = None
    mode: str | None = None
    community_id: int | None = None
    communities: list[int] | None = None
    passed: int | None = None


PROVIDER_ACTS = {
    "advance": "审核通过",
    "reject": "驳回",
    "resubmit": "模拟补交重新提交",
    "materials": "模拟上传材料",
    "sign": "签约",
    "sandbox": "提交沙箱联调",
    "cases": "模拟跑联调用例",
    "accept": "上线验收",
    "config": "修改接入配置",
    "pause": "暂停接入",
    "resume": "恢复接入",
    "live": "试运营转正",
}


@router.post("/providers/{pid}/{act}")
def provider_act(
    pid: int,
    act: str,
    body: ProviderAct,
    user: User = Depends(module("services", write=True)),
    db: Session = Depends(get_db),
):
    if act not in PROVIDER_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    p = _get(db, pid)
    now, who = utcnow(), user.name
    out: dict = {"ok": True}
    if act == "advance":
        onboard.advance(db, p, body.note, who, now)
    elif act == "reject":
        onboard.reject(db, p, body.note, who, now)
    elif act == "resubmit":
        out["n"] = onboard.resubmit(db, p, now)
    elif act == "materials":
        out["n"] = onboard.simulate_materials(db, p, now)
    elif act == "sign":
        onboard.sign(
            db,
            p,
            body.rate if body.rate is not None else rules.SHARE_RATE_DEFAULT,
            body.capacity or 6,
            body.mode or "api",
            who,
            now,
        )
    elif act == "sandbox":
        onboard.start_sandbox(db, p, who, now)
    elif act == "cases":
        onboard.run_cases(db, p, body.passed if body.passed is not None else rules.ACCESS_CASES[p.access_mode], now)
    elif act == "accept":
        onboard.accept_access(db, p, body.ok, body.community_id, body.note, who, now)
    elif act == "config":
        out["changed"] = onboard.update_config(
            db,
            p,
            body.communities if body.communities is not None else p.communities,
            body.capacity if body.capacity is not None else p.capacity,
            body.rate if body.rate is not None else (qualify.rate_for(p, onboard.next_period(now)) or 0),
            who,
            now,
        )
    elif act == "pause":
        onboard.pause(db, p, body.note, who, now)
    elif act == "resume":
        onboard.resume(db, p, body.note, who, now)
    elif act == "live":
        onboard.go_live(db, p, who, now)
    audit(db, user, "services", PROVIDER_ACTS[act], p.name, body.note)
    db.commit()
    return out


# ---------------- 证照 ----------------


@router.get("/credentials")
def credentials(_: User = Depends(module("services")), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    return [cred_out(c, now) for c in db.scalars(select(Credential).order_by(Credential.id))]


@router.get("/credentials/{cid}")
def credential_detail(cid: int, _: User = Depends(module("services")), db: Session = Depends(get_db)):
    run_tick(db)
    c = db.get(Credential, cid)
    if not c:
        raise HTTPException(404, "没有这份证照")
    now = utcnow()
    return {
        **cred_out(c, now),
        "block": qualify.dispatch_block(c.provider, now) if qualify.onboarded(c.provider) else "",
        "events": events(db, "cred", c.id),
    }


class CredAct(BaseModel):
    ok: bool = True
    note: str = Field("", max_length=200)
    no: str = Field("", max_length=40)
    expire_on: date | None = None


CRED_ACTS = {"review": "人工复核", "renew": "模拟上传新证", "notify": "通知补交"}


@router.post("/credentials/{cid}/{act}")
def credential_act(
    cid: int,
    act: str,
    body: CredAct,
    user: User = Depends(module("services", write=True)),
    db: Session = Depends(get_db),
):
    if act not in CRED_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    c = db.get(Credential, cid)
    if not c:
        raise HTTPException(404, "没有这份证照")
    now = utcnow()
    if act == "review":
        onboard.review(db, c, body.ok, body.note, user.name, now)
    elif act == "renew":
        if not body.no.strip():
            raise HTTPException(400, "填一下新证编号")
        onboard.renew(db, c, body.no.strip(), body.expire_on, now)
    else:
        onboard.notify(db, c, user.name, now)
    audit(db, user, "services", CRED_ACTS[act], f"{c.provider.short} {c.kind} {c.holder}".strip(), body.note)
    db.commit()
    return {"ok": True}
