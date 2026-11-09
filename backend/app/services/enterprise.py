"""企业端（D-106）：按手机号找成员身份、登录选企业、管理员管成员和部门（A2-39、A2-40）。规则见 docs/rules/enterprise.md。"""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.enterprise import Department, Enterprise, Member
from ..models.enterprise_kb import KbScope
from ..rules.enterprise import ROLES


def uploader_of(member: Member) -> str:
    """企业端上传的文件记在谁名下（stored_file.uploader）：办公助手、企业知识库共用。"""
    return f"member:{member.id}"


NOT_OPENED = "这个手机号还没有开通企业服务：企业由写字楼运营方开通，成员由企业管理员添加"


def memberships(db: Session, phone: str) -> list[Member]:
    """这个手机号在哪几家企业里能登录（成员启用、企业启用），按企业开通先后排（不按名称：SQLite 和 PostgreSQL 的中文排序不一样）。"""
    return list(
        db.scalars(
            select(Member)
            .join(Enterprise, Member.enterprise_id == Enterprise.id)
            .where(Member.phone == phone, Member.active, Enterprise.active)
            .order_by(Enterprise.id)
        )
    )


def member_of(db: Session, admin: Member, member_id: int) -> Member:
    """本企业的成员；别家企业的和不存在一样返回 404，不让人试出别家数据。"""
    member = db.get(Member, member_id)
    if not member or member.enterprise_id != admin.enterprise_id:
        raise HTTPException(404, "没有这个成员")
    return member


def department_of(db: Session, enterprise_id: int, department_id: int | None) -> Department | None:
    if department_id is None:
        return None
    dept = db.get(Department, department_id)
    if not dept or dept.enterprise_id != enterprise_id:
        raise HTTPException(400, "没有这个部门")
    return dept


def check_role(role: str) -> str:
    if role not in ROLES:
        raise HTTPException(400, "角色只能是管理员或成员")
    return role


def add_member(db: Session, admin: Member, name: str, phone: str, role: str, department_id: int | None) -> Member:
    existing = db.scalar(select(Member).where(Member.enterprise_id == admin.enterprise_id, Member.phone == phone))
    if existing:
        hint = "，已停用，可以在列表里重新启用" if not existing.active else ""
        raise HTTPException(400, f"这个手机号已经是成员「{existing.name}」了{hint}")
    member = Member(
        enterprise_id=admin.enterprise_id,
        name=name.strip(),
        phone=phone,
        role=check_role(role),
        department=department_of(db, admin.enterprise_id, department_id),
    )
    db.add(member)
    db.commit()
    return member


def update_member(db: Session, admin: Member, member: Member, changes: dict) -> Member:
    """改姓名、部门、角色、启用停用。自己的角色和启用状态不能自己改：这样企业里总留着至少一位管理员。"""
    if member.id == admin.id and (
        ("role" in changes and changes["role"] != member.role) or changes.get("active") is False
    ):
        raise HTTPException(400, "不能停用自己或改自己的角色，请让另一位管理员来改")
    if "name" in changes:
        member.name = changes["name"].strip()
    if "department_id" in changes:
        member.department = department_of(db, admin.enterprise_id, changes["department_id"])
    if "role" in changes:
        member.role = check_role(changes["role"])
    if "active" in changes:
        member.active = changes["active"]
    db.commit()
    return member


def departments(db: Session, enterprise_id: int) -> list[Department]:
    return list(db.scalars(select(Department).where(Department.enterprise_id == enterprise_id).order_by(Department.id)))


def save_department(db: Session, admin: Member, name: str, dept: Department | None = None) -> Department:
    """新建（dept 为空）或改名。同一家企业里部门不能重名。"""
    name = name.strip()
    if not name:
        raise HTTPException(400, "部门名称不能为空")
    same = db.scalar(select(Department).where(Department.enterprise_id == admin.enterprise_id, Department.name == name))
    if same and same is not dept:
        raise HTTPException(400, f"已经有「{name}」这个部门了")
    if dept is None:
        dept = Department(enterprise_id=admin.enterprise_id, name=name)
        db.add(dept)
    dept.name = name
    db.commit()
    return dept


def delete_department(db: Session, admin: Member, dept: Department) -> None:
    """部门里还有人（含已停用的）就不能删，先把人调到别的部门。"""
    if db.scalar(select(Member.id).where(Member.department_id == dept.id).limit(1)):
        raise HTTPException(400, f"「{dept.name}」里还有成员（含已停用的），先把他们调到别的部门")
    used = len(db.scalars(select(KbScope.document_id).where(KbScope.department_id == dept.id)).all())
    if used:
        # 删了的话限定给这个部门的文档会变成不限部门、全企业可见（docs/rules/enterprise_kb.md）
        raise HTTPException(400, f"有 {used} 份知识库文档限定「{dept.name}」可见，先改这些文档的可见范围")
    db.delete(dept)
    db.commit()
