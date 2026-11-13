"""商户（B，docs/merchant.md）：后台审核入驻（B2-34）；商户端登录依赖 current_merchant_user、require_merchant（B2-33，D-201）。

商户令牌由 A 的 security.create_merchant_token 签发（#129）；每次请求都查账号是否启用、商户是否停用，停用立即生效。
"""

from collections.abc import Callable

from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.merchant import Merchant, MerchantStore, MerchantUser
from ..models.staff import Staff
from ..rules.merchant import NOTIFY, REASON_MAX, REVIEW, ROLES, SKILLS, STATUS
from ..rules.shop import LOW_STARS, REVIEW_SOURCES
from ..security import read_merchant_token
from ..timeutil import utcnow
from . import notify
from .staff import log_operation


def review(db: Session, request: Request, staff: Staff, merchant: Merchant, action: str, reason: str) -> None:
    """通过、驳回、停用、恢复（docs/rules/merchant.md「后台审核」）。状态不对、该填原因没填时 400。"""
    if action not in REVIEW:
        raise HTTPException(400, "不认识的审核操作")
    name, allowed, to, needs_reason = REVIEW[action]
    if merchant.status not in allowed:
        raise HTTPException(400, f"商户现在是「{STATUS[merchant.status][0]}」，不能{name}")
    reason = reason.strip()
    if needs_reason and not reason:
        raise HTTPException(400, f"请写明{name}原因")
    if len(reason) > REASON_MAX:
        raise HTTPException(400, f"原因不能超过 {REASON_MAX} 字")
    before = merchant.status
    merchant.status = to
    merchant.reviewed_by, merchant.reviewed_at = staff.id, utcnow()
    if action == "reject":
        merchant.reject_reason = reason  # 店长在商户端看得到，照着改资料
    elif action == "approve":
        merchant.reject_reason = ""
    detail = f"{STATUS[before][0]} → {STATUS[to][0]}" + (f"：{reason}" if reason else "")
    log_operation(db, request, staff, f"merchant_{action}", f"{merchant.name}（{merchant.credit_code}）", detail)
    text = {
        "approve": f"{merchant.name}的入驻申请通过了，现在可以登录商户端开始用。",
        "reject": f"{merchant.name}的入驻申请没通过：{reason}。登录商户端改好资料再提交。",
        "disable": f"{merchant.name}的商户端账号已停用：{reason}。",
        "enable": f"{merchant.name}的商户端账号已恢复，可以正常使用。",
    }[action]
    tell(db, merchant, "review", "入驻审核结果", text)


def current_merchant_user(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> MerchantUser:
    """商户端接口用：商户令牌。账号停用、商户停用（docs/rules/merchant.md「商户状态」）都要重新登录。"""
    scheme, _, token = authorization.partition(" ")
    user_id = read_merchant_token(token) if scheme.lower() == "bearer" and token else None
    user = db.get(MerchantUser, user_id) if user_id else None
    if not user or not user.active or not STATUS[user.merchant.status][1]:
        raise HTTPException(401, "登录已失效，请重新登录")
    return user


def require_merchant(*roles: str, usable: bool = True) -> Callable[..., MerchantUser]:
    """限定商户角色；usable=True 时商户还要已通过审核（待审核、已驳回只能看审核状态、改资料）。"""

    def checker(user: MerchantUser = Depends(current_merchant_user)) -> MerchantUser:
        if user.role not in roles:
            raise HTTPException(403, f"只有{'、'.join(ROLES[r] for r in roles)}能用这个功能")
        if usable and not STATUS[user.merchant.status][2]:
            raise HTTPException(403, "商户还没通过审核，暂时不能用这个功能")
        return user

    return checker


# ---------- 技能、通知开关（docs/rules/merchant.md「技能」「通知」） ----------


def skills_of(m: Merchant) -> dict[str, bool]:
    """全部技能的开关：店长改过的按改的，没改过的按默认。"""
    return {k: bool(m.skills.get(k, default)) for k, (_, default, _) in SKILLS.items()}


def set_skills(m: Merchant, changes: dict[str, bool]) -> dict[str, bool]:
    unknown = [k for k in changes if k not in SKILLS]
    if unknown:
        raise HTTPException(400, f"没有这个技能：{'、'.join(unknown)}")
    m.skills = {**m.skills, **{k: bool(v) for k, v in changes.items()}}  # 整个换掉，JSON 列才知道改了
    return skills_of(m)


def need_skill(user: MerchantUser, skill: str) -> None:
    """AI 店长要用的技能店长关了：403，照实说是店长关的、在哪打开。"""
    if not skills_of(user.merchant)[skill]:
        raise HTTPException(403, f"店长在「技能」里关了{SKILLS[skill][0]}，要用先去打开")


def notify_of(u: MerchantUser) -> dict[str, bool]:
    return {k: bool(u.notify.get(k, True)) for k in NOTIFY}


def set_notify(u: MerchantUser, changes: dict[str, bool]) -> dict[str, bool]:
    unknown = [k for k in changes if k not in NOTIFY]
    if unknown:
        raise HTTPException(400, f"没有这种通知：{'、'.join(unknown)}")
    u.notify = {**u.notify, **{k: bool(v) for k, v in changes.items()}}
    return notify_of(u)


def tell(db: Session, merchant: Merchant, kind: str, title: str, body: str, store_id: int | None = None) -> int:
    """按「通知」规则给这个商户里该收的人发短信：店长都算；store_id 给了的，再加这家门店的店员（只有差评这样发）。
    各人自己关了这种通知的不发。返回发了几个人。"""
    q = select(MerchantUser).where(MerchantUser.merchant_id == merchant.id, MerchantUser.active)
    sent = 0
    for u in db.scalars(q.order_by(MerchantUser.id)):
        if u.role != "owner" and (store_id is None or u.store_id != store_id):
            continue
        if not notify_of(u)[kind]:
            continue
        notify.send(db, biz="shop", title=title, body=body, phone=u.phone, channels=("sms",))
        sent += 1
    return sent


def tell_low_review(db: Session, store: MerchantStore, stars: int, text: str, source: str) -> None:
    """来了差评（3 星及以下，线上下单、到店买单都算）：短信告诉店长和这家门店的店员。"""
    if stars > LOW_STARS:
        return
    quote = f"：「{text[:30]}{'…' if len(text) > 30 else ''}」" if text else ""
    body = f"{store.name}收到一条 {stars} 星{REVIEW_SOURCES[source]}的评价{quote}。在商户端「社区 → 点评」回复。"
    tell(db, store.merchant, "reviews", "差评提醒", body, store_id=store.id)
