"""企业端（D-106）：手机号验证码登录与选企业（A2-39）、企业信息 `me`、管理员管成员和部门（A2-40）。

企业端令牌 `deps.current_member`；管理员接口 `deps.require_enterprise(ADMIN)`。规则见 docs/rules/enterprise.md，
验证码见 docs/rules/phone_code.md。
"""

from collections import Counter

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..deps import current_member, require_enterprise
from ..models.enterprise import Department, Member
from ..rules import phone_code as code_rules
from ..rules.enterprise import ADMIN, MEMBER
from ..security import create_enterprise_token
from ..serial.enterprise import choice_out, department_out, me_out, member_out
from ..services import enterprise, phone_code

router = APIRouter(prefix="/api/enterprise", tags=["企业端"])
PURPOSE = "enterprise_login"
PHONE = r"^1\d{10}$"


class CodeIn(BaseModel):
    phone: str = Field(pattern=PHONE)


@router.post("/auth/code")
def send_code(body: CodeIn, db: Session = Depends(get_db)):
    """获取登录验证码。没开通的手机号不发。开发模式下验证码直接返回（dev_code），短信通道接好前只能这样拿（D-114）。"""
    if not enterprise.memberships(db, body.phone):
        raise HTTPException(400, enterprise.NOT_OPENED)
    code = phone_code.send(db, body.phone, PURPOSE)
    out = {"resend_seconds": code_rules.RESEND_SECONDS}
    if config.DEV_MODE:
        out["dev_code"] = code
    return out


class LoginIn(BaseModel):
    phone: str = Field(pattern=PHONE)
    code: str = Field(min_length=1, max_length=10)
    enterprise_id: int | None = None


@router.post("/auth/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    """验证码登录。手机号在几家企业里、又没说选哪家时返回 `choose`（验证码先不作废），选好再带 enterprise_id 提交一次。"""
    row = phone_code.check(db, body.phone, PURPOSE, body.code)
    found = enterprise.memberships(db, body.phone)
    if not found:
        raise HTTPException(400, enterprise.NOT_OPENED)
    if body.enterprise_id is None and len(found) > 1:
        return {"choose": [choice_out(m) for m in found]}
    member = (
        found[0]
        if body.enterprise_id is None
        else next((m for m in found if m.enterprise_id == body.enterprise_id), None)
    )
    if not member:
        raise HTTPException(400, "这个手机号不在这家企业里，或已被停用")
    phone_code.use(db, row)
    db.commit()
    return {"token": create_enterprise_token(member.id, member.enterprise_id), "me": me_out(member)}


@router.get("/me")
def me(member: Member = Depends(current_member)):
    """当前成员和所在企业的基本信息。政策申报（B）读企业名称、信用代码、地址、人数、行业用它（D-106）。"""
    return me_out(member)


# ---- 成员与部门（管理员） ----


@router.get("/members")
def list_members(db: Session = Depends(get_db), admin: Member = Depends(require_enterprise(ADMIN))):
    """本企业全部成员，启用的在前，管理员在前。"""
    rows = db.scalars(select(Member).where(Member.enterprise_id == admin.enterprise_id)).all()
    rows = sorted(rows, key=lambda m: (not m.active, m.role != ADMIN, m.id))
    return [member_out(m) for m in rows]


class MemberIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    phone: str = Field(pattern=PHONE)
    role: str = MEMBER
    department_id: int | None = None


@router.post("/members")
def add_member(body: MemberIn, db: Session = Depends(get_db), admin: Member = Depends(require_enterprise(ADMIN))):
    """添加成员：对方用这个手机号获取验证码登录。"""
    return member_out(enterprise.add_member(db, admin, body.name, body.phone, body.role, body.department_id))


class MemberPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=40)
    role: str | None = None
    department_id: int | None = None
    active: bool | None = None


@router.patch("/members/{member_id}")
def update_member(
    member_id: int,
    body: MemberPatch,
    db: Session = Depends(get_db),
    admin: Member = Depends(require_enterprise(ADMIN)),
):
    """改姓名、部门（department_id 传 null 是「不分部门」）、角色、启用停用。停用后对方马上不能用。"""
    member = enterprise.member_of(db, admin, member_id)
    changes = body.model_dump(exclude_unset=True)
    for key in ("name", "role", "active"):
        if key in changes and changes[key] is None:
            raise HTTPException(400, "提交的内容有误：有一项是空的")
    return member_out(enterprise.update_member(db, admin, member, changes))


def _departments(db: Session, enterprise_id: int) -> list[dict]:
    counts = Counter(
        db.scalars(select(Member.department_id).where(Member.enterprise_id == enterprise_id, Member.active)).all()
    )
    return [department_out(d, counts[d.id]) for d in enterprise.departments(db, enterprise_id)]


@router.get("/departments")
def list_departments(db: Session = Depends(get_db), member: Member = Depends(current_member)):
    """部门和各部门启用中的人数（成员也能看，知识库按部门分空间要用）。改部门的接口都返回改完的整个列表。"""
    return _departments(db, member.enterprise_id)


class DepartmentIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)


def _department(db: Session, admin: Member, department_id: int) -> Department:
    dept = db.get(Department, department_id)
    if not dept or dept.enterprise_id != admin.enterprise_id:
        raise HTTPException(404, "没有这个部门")
    return dept


@router.post("/departments")
def add_department(
    body: DepartmentIn, db: Session = Depends(get_db), admin: Member = Depends(require_enterprise(ADMIN))
):
    enterprise.save_department(db, admin, body.name)
    return _departments(db, admin.enterprise_id)


@router.patch("/departments/{department_id}")
def rename_department(
    department_id: int,
    body: DepartmentIn,
    db: Session = Depends(get_db),
    admin: Member = Depends(require_enterprise(ADMIN)),
):
    enterprise.save_department(db, admin, body.name, _department(db, admin, department_id))
    return _departments(db, admin.enterprise_id)


@router.delete("/departments/{department_id}")
def delete_department(
    department_id: int, db: Session = Depends(get_db), admin: Member = Depends(require_enterprise(ADMIN))
):
    enterprise.delete_department(db, admin, _department(db, admin, department_id))
    return _departments(db, admin.enterprise_id)
