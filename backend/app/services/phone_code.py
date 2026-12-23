"""手机号验证码：获取（限频、每天次数）、校验（有效期、输错次数、只认最新一条）。规则见 docs/rules/phone_code.md。

开发模式把验证码交给页面。正式居民验证码使用专用短信模板，不把验证码写入通知日志。
"""

import hashlib
import hmac
import logging
import secrets
from datetime import timedelta

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .. import config
from ..models.phone_code import PhoneCode
from ..rules import phone_code as rules
from ..timeutil import cn_day_start, cn_today, utcnow
from . import notify_providers

logger = logging.getLogger(__name__)

_KEY = hmac.new(config.SECRET_KEY.encode(), b"hys/phone-code", hashlib.sha256).digest()


def _digest(phone: str, purpose: str, code: str) -> str:
    return hmac.new(_KEY, f"{phone}|{purpose}|{code}".encode(), hashlib.sha256).hexdigest()


def _latest(db: Session, phone: str, purpose: str) -> PhoneCode | None:
    return db.scalars(
        select(PhoneCode)
        .where(PhoneCode.phone == phone, PhoneCode.purpose == purpose)
        .order_by(PhoneCode.created_at.desc(), PhoneCode.id.desc())
        .limit(1)
    ).first()


def _lock_send(db: Session, phone: str, purpose: str) -> None:
    if db.get_bind().dialect.name == "postgresql":
        key = int.from_bytes(hmac.digest(_KEY, f"send:{phone}:{purpose}".encode(), "sha256")[:8], signed=True)
        db.execute(select(func.pg_advisory_xact_lock(key)))
    else:
        db.execute(update(PhoneCode).where(PhoneCode.id == 0).values(id=PhoneCode.id))


def real_sms_enabled(purpose: str | None = None) -> bool:
    """已配置阿里云短信与居民验证码模板时，启用真实短信发送（即使 DEV_MODE=1 也走真发）。"""
    if purpose is not None and purpose not in rules.RESIDENT_SMS_PURPOSES:
        return False
    return bool(config.RESIDENT_CODE_SMS_TEMPLATE) and notify_providers.enabled()


def _send_resident_sms(db: Session, phone: str, code: str, row: PhoneCode) -> None:
    try:
        outcome = notify_providers.send_sms(
            phone, config.RESIDENT_CODE_SMS_TEMPLATE, {rules.RESIDENT_SMS_CODE_PARAM: code}
        )
        sent = outcome.ok
        if not sent:
            logger.warning("阿里云验证码短信发送失败：%s %s", outcome.code, outcome.message)
    except httpx.HTTPError as exc:
        logger.warning("阿里云验证码短信网络异常：%s", exc)
        sent = False
    if not sent:
        # 服务商可能已经受理但连接超时。计入本次发送，验证码作废，不自动重发。
        row.used_at = utcnow()
        db.commit()
        raise HTTPException(502, "验证码短信暂未发送成功，请稍后再试")


def send(db: Session, phone: str, purpose: str) -> str:
    """获取一条验证码，返回明文（仅未开通真发通道且开发模式时由调用方交给页面）。之前没用的那条作废。"""
    if purpose not in rules.PURPOSES:
        raise ValueError(f"没有这个验证码用途：{purpose}")
    use_real_sms = real_sms_enabled(purpose)
    if not config.DEV_MODE and not use_real_sms:
        raise HTTPException(503, "短信通道还没开通，暂时发不了验证码，请联系运营方")
    if use_real_sms:
        _lock_send(db, phone, purpose)
    now = utcnow()
    last = _latest(db, phone, purpose)
    if last:
        wait = rules.RESEND_SECONDS - (now - last.created_at).total_seconds()
        if wait > 0:
            raise HTTPException(429, f"验证码已经发过了，{int(wait) + 1} 秒后可以重新获取")
    today = db.scalar(
        select(func.count())
        .select_from(PhoneCode)
        .where(PhoneCode.phone == phone, PhoneCode.purpose == purpose, PhoneCode.created_at >= cn_day_start(cn_today()))
    )
    if today >= rules.DAILY_MAX:
        raise HTTPException(429, f"这个手机号今天已经获取了 {rules.DAILY_MAX} 次验证码，明天再试")
    if last and not last.used_at:
        last.used_at = now
    code = f"{secrets.randbelow(10**rules.CODE_DIGITS):0{rules.CODE_DIGITS}d}"
    row = PhoneCode(
        phone=phone,
        purpose=purpose,
        digest=_digest(phone, purpose, code),
        created_at=now,
        expires_at=now + timedelta(minutes=rules.VALID_MINUTES),
    )
    db.add(row)
    db.flush()
    if use_real_sms:
        _send_resident_sms(db, phone, code, row)
    db.commit()
    logger.info("验证码已签发：%s %s", rules.PURPOSES[purpose], phone[:3] + "****" + phone[-4:])
    return code


def check(db: Session, phone: str, purpose: str, code: str) -> PhoneCode:
    """验证码对了返回这条记录（还没作废，调用方办完事再 `use()`）；不对、过期、作废都报 400。"""
    row = _latest(db, phone, purpose)
    if not row or row.used_at or row.expires_at < utcnow():
        raise HTTPException(400, "验证码已失效，请重新获取")
    if hmac.compare_digest(row.digest, _digest(phone, purpose, code.strip())):
        return row
    row.wrong += 1
    left = rules.WRONG_MAX - row.wrong
    if left <= 0:
        row.used_at = utcnow()
    db.commit()
    if left <= 0:
        raise HTTPException(400, "验证码输错次数太多，已经作废，请重新获取")
    raise HTTPException(400, f"验证码不对，还能再试 {left} 次")


def use(db: Session, row: PhoneCode) -> None:
    """用过就作废（和调用方的改动一起提交）。并行请求只能用一次。"""
    now = utcnow()
    used = db.execute(
        update(PhoneCode)
        .where(PhoneCode.id == row.id, PhoneCode.used_at.is_(None), PhoneCode.expires_at >= now)
        .values(used_at=now)
    )
    if used.rowcount != 1:
        raise HTTPException(400, "验证码已失效，请重新获取")
