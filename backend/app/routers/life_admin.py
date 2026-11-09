"""生活助手 · 服务商后台录入（B2-49，docs/life.md 第 3～5 节）：物业录服务商、服务人员、价目，审核上架、暂停、终止。员工令牌。

营业执照照片、结算账户、可预约时段的录入在服务商端和预约（B3-39）做，这里先录合作要用的基本资料和价目。
"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.life import LifePrice, LifeProvider, LifeWorker
from ..models.staff import Staff
from ..rules.life import CATALOG, NEEDS_WORKER, PRICING, SHORT_NAME_MAX, STATUS
from ..rules.merchant import credit_code_ok
from ..serial.life import provider_brief, provider_detail
from ..services import life
from ..services.staff import log_operation

router = APIRouter(prefix="/api/life/providers", tags=["生活助手 · 服务商"])
managers = require("manager")
PHONE = r"^1\d{10}$"


@router.get("/meta")
def meta(_: Staff = Depends(managers)):
    return {
        "catalog": {c: [{"item": i, "pricing": p} for i, p in items] for c, items in CATALOG.items()},
        "pricing": PRICING,
        "status": {k: {"listed": v[0], "next": v[1]} for k, v in STATUS.items()},
        "needs_worker": NEEDS_WORKER,
        "short_name_max": SHORT_NAME_MAX,
    }


@router.get("")
def list_providers(status: str = "", q: str = "", _: Staff = Depends(managers), db: Session = Depends(get_db)):
    """待审核的排前面；counts 是各状态的服务商数（不受 status 筛选影响）。"""
    query = select(LifeProvider)
    if q := q.strip():
        like = f"%{q}%"
        query = query.where(
            or_(LifeProvider.name.like(like), LifeProvider.short_name.like(like), LifeProvider.code.like(like))
        )
    counts = dict(db.execute(select(LifeProvider.status, func.count()).group_by(LifeProvider.status)).all())
    if status:
        query = query.where(LifeProvider.status == status)
    rows = db.scalars(query.order_by((LifeProvider.status != "待审核").asc(), LifeProvider.code)).all()
    return {"counts": {k: counts.get(k, 0) for k in STATUS}, "items": [provider_brief(p) for p in rows]}


def _get(db: Session, provider_id: int) -> LifeProvider:
    p = db.get(LifeProvider, provider_id)
    if not p:
        raise HTTPException(404, "没有这个服务商")
    return p


@router.get("/{provider_id}")
def get_provider(provider_id: int, _: Staff = Depends(managers), db: Session = Depends(get_db)):
    return provider_detail(_get(db, provider_id))


class WorkerIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    phone: str = Field(pattern=PHONE)
    cert: str = Field("", max_length=40, description="证书名称，如健康证")
    cert_expires: date | None = None
    active: bool = True


class PriceIn(BaseModel):
    item: str
    price_fen: int = Field(ge=1, le=10_000_000)
    tier: str = Field("", max_length=20)
    minimum: str = Field("", max_length=40)
    includes: str = Field("", max_length=200)
    excludes: str = Field("", max_length=200)
    duration_minutes: int = Field(60, ge=15, le=24 * 60)
    note: str = Field("", max_length=500)


class ProviderIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    short_name: str = Field(min_length=1, max_length=SHORT_NAME_MAX)
    credit_code: str
    license_expires: date | None = None
    owner_name: str = Field(min_length=1, max_length=40)
    owner_phone: str = Field(pattern=PHONE)
    service_phone: str = Field(min_length=5, max_length=20)
    categories: list[str] = Field(min_length=1)
    insurance: str = Field("", max_length=100)
    contract_from: date | None = None
    contract_to: date | None = None
    settle_permille: int | None = Field(None, ge=0, le=1000)
    workers: list[WorkerIn] = Field(default_factory=list)
    prices: list[PriceIn] = Field(default_factory=list)

    @field_validator("credit_code")
    @classmethod
    def check_credit_code(cls, v: str) -> str:
        v = v.strip().upper()
        if not credit_code_ok(v):
            raise ValueError("统一社会信用代码不对：18 位，最后一位是校验码")
        return v

    @field_validator("categories")
    @classmethod
    def check_categories(cls, v: list[str]) -> list[str]:
        if bad := [c for c in v if c not in CATALOG]:
            raise ValueError(f"没有这个服务大类：{'、'.join(bad)}")
        return [c for c in CATALOG if c in v]  # 按目录顺序、去重


def _fill(p: LifeProvider, body: ProviderIn) -> None:
    for k in (
        "name",
        "short_name",
        "credit_code",
        "license_expires",
        "owner_name",
        "owner_phone",
        "service_phone",
        "categories",
        "insurance",
        "contract_from",
        "contract_to",
        "settle_permille",
    ):
        setattr(p, k, getattr(body, k))
    if p.contract_from and p.contract_to and p.contract_to < p.contract_from:
        raise HTTPException(400, "协议到期日不能早于签约日")
    p.workers = [
        LifeWorker(
            name=w.name.strip(),
            phone=w.phone,
            active=w.active,
            certs=[{"name": w.cert, "expires": w.cert_expires.isoformat() if w.cert_expires else None}]
            if w.cert
            else [],
        )
        for w in body.workers
    ]
    p.prices = [LifePrice(**x.model_dump(), category="", pricing="") for x in body.prices]
    life.check_prices(p.categories, p.prices)
    if p.status == "合作中" and (problem := life.listing_problem(p)):
        raise HTTPException(400, f"服务商在合作中，{problem}")


@router.post("")
def create_provider(
    body: ProviderIn, request: Request, staff: Staff = Depends(managers), db: Session = Depends(get_db)
):
    """新建服务商：编号自动给，状态「待审核」。"""
    p = LifeProvider(code=life.next_code(db), status="待审核")
    _fill(p, body)
    db.add(p)
    db.flush()
    log_operation(db, request, staff, "life_create", f"{p.code} {p.short_name}", f"{len(p.prices)} 行价目")
    db.commit()
    return provider_detail(p)


@router.put("/{provider_id}")
def update_provider(
    provider_id: int,
    body: ProviderIn,
    request: Request,
    staff: Staff = Depends(managers),
    db: Session = Depends(get_db),
):
    """整份保存：服务人员、价目按提交的替换。改价只影响以后的新订单（docs/life.md 第 4 节）。"""
    p = _get(db, provider_id)
    if p.status == "终止":
        raise HTTPException(400, "服务商已终止合作，不能再改")
    _fill(p, body)
    log_operation(db, request, staff, "life_update", f"{p.code} {p.short_name}", f"{len(p.prices)} 行价目")
    db.commit()
    return provider_detail(p)


class StatusIn(BaseModel):
    to: str


@router.post("/{provider_id}/status")
def set_status(
    provider_id: int,
    body: StatusIn,
    request: Request,
    staff: Staff = Depends(managers),
    db: Session = Depends(get_db),
):
    """审核通过、暂停、恢复、终止（docs/rules/life.md「服务商状态」）。"""
    p = _get(db, provider_id)
    if body.to not in STATUS:
        raise HTTPException(400, "不认识的状态")
    before = life.change_status(p, body.to)
    log_operation(db, request, staff, "life_status", f"{p.code} {p.short_name}", f"{before} → {p.status}")
    db.commit()
    return provider_detail(p)
