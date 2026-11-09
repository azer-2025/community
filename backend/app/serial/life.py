"""生活助手（B）。金额用分；居民端不给负责人、结算账户这些物业内部的资料。"""

from ..models.life import LifePrice, LifeProvider
from ..rules.life import PRICING
from ..timeutil import iso


def _day(v) -> str | None:
    return v.isoformat() if v else None


def price_out(p: LifePrice) -> dict:
    return {
        "id": p.id,
        "category": p.category,
        "item": p.item,
        "pricing": p.pricing,
        "unit": PRICING[p.pricing],
        "price_fen": p.price_fen,
        "tier": p.tier,
        "minimum": p.minimum,
        "includes": p.includes,
        "excludes": p.excludes,
        "duration_minutes": p.duration_minutes,
        "note": p.note,
    }


def provider_brief(p: LifeProvider) -> dict:
    return {
        "id": p.id,
        "code": p.code,
        "name": p.name,
        "short_name": p.short_name,
        "categories": p.categories,
        "service_phone": p.service_phone,
        "status": p.status,
        "prices": len(p.prices),
        "workers": sum(w.active for w in p.workers),
        "contract_to": _day(p.contract_to),
        "created_at": iso(p.created_at),
    }


def provider_detail(p: LifeProvider) -> dict:
    return {
        **provider_brief(p),
        "credit_code": p.credit_code,
        "license_expires": _day(p.license_expires),
        "owner_name": p.owner_name,
        "owner_phone": p.owner_phone,
        "area": p.area,
        "insurance": p.insurance,
        "contract_from": _day(p.contract_from),
        "settle_permille": p.settle_permille,
        "worker_list": [
            {"id": w.id, "name": w.name, "phone": w.phone, "certs": w.certs, "active": w.active} for w in p.workers
        ],
        "price_list": [price_out(x) for x in p.prices],
    }


def service_out(p: LifePrice) -> dict:
    """居民端服务列表的一行：一个服务商的一个服务项目（按次分档的一档一行）。"""
    provider = p.provider
    return {**price_out(p), "provider": {"id": provider.id, "code": provider.code, "name": provider.short_name}}
