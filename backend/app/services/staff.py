"""后台账号与权限（B）：密码规则检查、登录校验与锁定、操作日志。"""

import re

from fastapi import HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.staff import OperationLog, Staff
from ..rules.family_care import PILOT_OPERATION, ROSTER_OPERATION
from ..rules.staff import LOGIN_LOCK, LOGIN_MAX_FAILURES, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH
from ..security import verify_password
from ..timeutil import utcnow

# 操作日志的动作（B2-08）：代码 → 后台显示的名字
OPERATIONS = {
    "property_ai": "物业 AI 助手",
    PILOT_OPERATION: "设置家庭守护试点",
    ROSTER_OPERATION: "设置家庭守护值班排班",
    "ticket_assign": "派单",
    "ticket_reassign": "改派",
    "ticket_close": "关闭工单",
    "alert_handle": "处置告警",
    "export": "导出数据",
    "staff_create": "新建账号",
    "staff_update": "修改账号",
    "staff_disable": "停用账号",
    "staff_enable": "启用账号",
    "password_reset": "重置密码",
    "password_change": "修改密码",
    "house_import": "导入房屋居民",
    "bill_import": "导入物业账单",
    "policy_import": "导入政策",
    "policy_status": "政策改状态",
    "policy_delete": "删除政策",
    "merchant_approve": "通过商户入驻",
    "merchant_reject": "驳回商户入驻",
    "merchant_disable": "停用商户",
    "merchant_enable": "恢复商户",
    "life_create": "新建服务商",
    "life_update": "修改服务商",
    "life_status": "服务商改状态",
}


def password_problem(password: str) -> str | None:
    """不符合密码规则（docs/rules/staff.md「密码规则」）时返回原因，符合返回 None。"""
    if len(password) < PASSWORD_MIN_LENGTH:
        return f"密码至少 {PASSWORD_MIN_LENGTH} 位"
    if len(password) > PASSWORD_MAX_LENGTH:
        return f"密码最多 {PASSWORD_MAX_LENGTH} 位"
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        return "密码要同时有字母和数字"
    return None


def check_password(password: str) -> None:
    problem = password_problem(password)
    if problem:
        raise HTTPException(400, problem)


def authenticate(db: Session, username: str, password: str) -> Staff:
    """核对账号密码，按「登录锁定」规则计数。成功返回账号；失败抛 400，锁定时说明还要等多久。"""
    staff = db.scalar(select(Staff).where(Staff.username == username))
    if not staff or not staff.active:
        raise HTTPException(400, "账号或密码不正确")
    now = utcnow()
    if staff.locked_until and staff.locked_until > now:
        raise HTTPException(400, _locked_message(staff))
    if not verify_password(password, staff.password_hash):
        staff.failed_logins += 1
        if staff.failed_logins >= LOGIN_MAX_FAILURES:
            staff.failed_logins, staff.locked_until = 0, now + LOGIN_LOCK
            db.commit()
            raise HTTPException(400, _locked_message(staff))
        db.commit()
        left = LOGIN_MAX_FAILURES - staff.failed_logins
        raise HTTPException(400, f"账号或密码不正确，再输错 {left} 次账号将锁定")
    staff.failed_logins, staff.locked_until = 0, None
    return staff


def _locked_message(staff: Staff) -> str:
    minutes = max(1, -(-int((staff.locked_until - utcnow()).total_seconds()) // 60))
    return f"密码连续输错 {LOGIN_MAX_FAILURES} 次，账号已锁定，请 {minutes} 分钟后再试，或请管理员重置密码"


def is_locked(staff: Staff) -> bool:
    return bool(staff.locked_until and staff.locked_until > utcnow())


def log_operation(
    db: Session, request: Request, staff: Staff, action: str, target: str, detail: str = ""
) -> OperationLog:
    """记一条操作日志，随调用方的事务一起提交。IP 取直连本服务的地址（经反向代理时是代理的地址）。"""
    if action not in OPERATIONS:
        raise ValueError(f"操作日志动作没有登记：{action}")
    entry = OperationLog(
        staff_id=staff.id,
        staff_name=staff.name,
        action=action,
        target=target,
        detail=detail,
        ip=request.client.host if request.client else "",
    )
    db.add(entry)
    return entry
