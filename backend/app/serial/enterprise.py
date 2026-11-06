from ..models.enterprise import Department, Enterprise, Member
from ..rules.enterprise import ROLES
from ..timeutil import iso


def enterprise_out(e: Enterprise) -> dict:
    """企业基本信息（D-106：只存这一份，政策申报读 GET /api/enterprise/me）。"""
    return {
        "id": e.id,
        "name": e.name,
        "credit_code": e.credit_code,
        "address": e.address,
        "headcount": e.headcount,
        "industry": e.industry,
    }


def member_out(m: Member) -> dict:
    return {
        "id": m.id,
        "name": m.name,
        "phone": m.phone,
        "role": m.role,
        "role_name": ROLES[m.role],
        "department_id": m.department_id,
        "department": m.department.name if m.department else "",
        "active": m.active,
        "created_at": iso(m.created_at),
    }


def me_out(m: Member) -> dict:
    return {"member": member_out(m), "enterprise": enterprise_out(m.enterprise)}


def choice_out(m: Member) -> dict:
    """登录时手机号在几家企业里，让人选：企业名和他在那家的角色。"""
    return {"enterprise_id": m.enterprise_id, "enterprise": m.enterprise.name, "role_name": ROLES[m.role]}


def department_out(d: Department, members: int) -> dict:
    return {"id": d.id, "name": d.name, "members": members}
