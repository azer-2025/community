"""商户（B）：后台审核列表与详情。"""

from ..models.merchant import Merchant, MerchantUser
from ..rules.merchant import ROLES, STATUS
from ..services.merchant import notify_of, skills_of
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


def me_out(user: MerchantUser, license_url: str | None) -> dict:
    """商户端：当前账号和所在商户。待审核、已驳回时页面按 status 显示审核状态和驳回原因。"""
    m = user.merchant
    return {
        "user": {
            "id": user.id,
            "name": user.name,
            "phone": user.phone,
            "role": user.role,
            "role_name": ROLES[user.role],
            "notify": notify_of(user),
        },
        "merchant": {
            **merchant_brief(m),
            "usable": STATUS[m.status][2],
            "reject_reason": m.reject_reason,
            "license_url": license_url,
            "skills": skills_of(m),
            "store_list": [
                {"id": s.id, "name": s.name, "address": s.address, "phone": s.phone, "hours": s.hours}
                for s in m.stores
                if user.store_id in (None, s.id)
            ],
        },
    }
