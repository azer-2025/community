"""商户（B）：后台审核列表与详情。"""

from ..models.merchant import Merchant, MerchantUser
from ..rules.merchant import ROLES, STATUS
from ..timeutil import iso


def merchant_brief(m: Merchant) -> dict:
    return {
        "id": m.id,
        "name": m.name,
        "credit_code": m.credit_code,
        "category": m.category,
        "contact_name": m.contact_name,
        "contact_phone": m.contact_phone,
        "status": m.status,
        "status_name": STATUS[m.status][0],
        "stores": len(m.stores),
        "created_at": iso(m.created_at),
        "reviewed_at": iso(m.reviewed_at),
    }


def merchant_detail(m: Merchant, users: list[MerchantUser], license_url: str | None) -> dict:
    stores = {s.id: s.name for s in m.stores}
    return {
        **merchant_brief(m),
        "reject_reason": m.reject_reason,
        "reviewer": m.reviewer.name if m.reviewer else None,
        "license_url": license_url,
        "store_list": [
            {"id": s.id, "name": s.name, "address": s.address, "phone": s.phone, "hours": s.hours, "is_open": s.is_open}
            for s in m.stores
        ],
        "users": [
            {
                "id": u.id,
                "name": u.name,
                "phone": u.phone,
                "role": u.role,
                "role_name": ROLES[u.role],
                "store": stores.get(u.store_id) if u.store_id else None,
                "active": u.active,
                "last_login_at": iso(u.last_login_at),
            }
            for u in users
        ],
    }
