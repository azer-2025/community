"""消息通知通道（A3-24～A3-26，D-119）：短信、外呼、模板消息、站内信统一从这里发。

用法：notify.send(db, biz="medication", title="该吃药了", body="…", resident=r, channels=("app", "voice"))
每个渠道写一条 NotifyMessage。站内信直接进居民端「消息」；短信、语音外呼配好服务商就真发（A3-28），
公众号模板消息要等居民走过公众号授权才有 openid（A3-03）。

**没配通道时不会假装发出去了**：结果记「只记录没发出」，原因写清缺哪一项，运营方照 `docs/notify-providers.md`
把缺的补上就会开始真发，业务代码不用改。
"""

from collections.abc import Iterable
from datetime import datetime

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .. import config
from ..models.houses import Resident
from ..models.notify import NotifyMessage
from ..models.staff import Staff
from ..rules.notify import CHANNELS, COST_FEN, SMS_MAX_CHARS, VOICE_MAX_CHARS
from ..timeutil import utcnow
from . import notify_providers as providers

# 「没发出」的原因，按缺什么分开写，方便运营方一眼看出该补哪一项
NO_PROVIDER = "短信通道没配（缺 SMS_PROVIDER / ALIYUN_ACCESS_KEY_ID / ALIYUN_ACCESS_KEY_SECRET / SMS_SIGN_NAME）"
NO_VOICE = "语音外呼没配（缺 VOICE_TTS_CODE / VOICE_CALLED_SHOW）"
NO_CHECKIN_VOICE = "报平安交互外呼没配（缺阿里云凭证 / VOICE_CALLED_SHOW / CHECKIN_VOICE_START_CODE）"
NO_TEMPLATE = "没有这个功能对应的短信模板（SMS_TEMPLATES 里没配，也没有 SMS_DEFAULT_TEMPLATE）"
NO_PHONE = "收件人没有手机号"
NOT_WHITELIST = "测试环境只发白名单号码（SMS_TEST_WHITELIST）"
NO_OPENID = "公众号授权还没做（A3-03），没有 openid，模板消息发不出去"
PROVIDER_FAILED = "服务商返回失败"


def _template(biz: str) -> str:
    """这个功能用哪个报备模板：先按 biz 找，没配的用默认模板，都没有就空着（记成没发出）。"""
    pairs: dict[str, str] = {}
    for item in config.SMS_TEMPLATES.split(","):
        key, _, value = item.partition("=")
        if key.strip() and value.strip():
            pairs[key.strip()] = value.strip()
    return pairs.get(biz, "") or config.SMS_DEFAULT_TEMPLATE.strip()


def _whitelisted(phone: str) -> bool:
    """测试环境白名单：没配白名单时全部视为允许；配了就只放行名单里的号码。"""
    allowed = {p.strip() for p in config.SMS_TEST_WHITELIST.split(",") if p.strip()}
    return not allowed or phone in allowed


def _text(title: str, body: str, limit: int) -> str:
    """短信、外呼、模板消息只有一段正文：标题在前，正文在后，按渠道的字数上限截断。"""
    text = f"{title}：{body}" if body else title
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _record(
    db: Session,
    *,
    channel: str,
    target: str,
    target_id: int | None,
    phone: str,
    biz: str,
    title: str,
    body: str,
    link: str,
    result: str,
    reason: str = "",
    cost_fen: int = 0,
    provider: str = "",
    provider_msg_id: str = "",
    template: str = "",
    created_at: datetime | None = None,
) -> NotifyMessage:
    m = NotifyMessage(
        channel=channel,
        target=target,
        target_id=target_id,
        phone="" if channel == "app" else phone,
        biz=biz,
        title=title[:60],
        body=body,
        link=link,
        result=result,
        reason=reason[:200],
        cost_fen=cost_fen,
        provider=provider,
        provider_msg_id=provider_msg_id[:60],
        template=template[:40],
        created_at=created_at,
    )
    db.add(m)
    return m


def _send_sms(biz: str, to_phone: str, title: str, body: str, http: httpx.Client | None) -> dict:
    """发短信。返回写记录要用的字段；任何一步不通都落到「只记录」或「发送失败」，不会抛异常让业务回滚。"""
    if not providers.enabled():
        return {"result": "logged", "reason": NO_PROVIDER}
    if not to_phone:
        return {"result": "logged", "reason": NO_PHONE}
    if not _whitelisted(to_phone):
        return {"result": "logged", "reason": NOT_WHITELIST}
    template = _template(biz)
    if not template:
        return {"result": "logged", "reason": NO_TEMPLATE}
    try:
        outcome = providers.send_sms(
            to_phone, template, {config.SMS_TEMPLATE_PARAM: _text(title, body, SMS_MAX_CHARS)}, http
        )
    except httpx.HTTPError as e:  # 连不上、超时：不知道发出去没有，不重试，记失败
        return {"result": "failed", "reason": f"{PROVIDER_FAILED}：{type(e).__name__}", "template": template}
    if not outcome.ok:
        return {
            "result": "failed",
            "reason": f"{PROVIDER_FAILED} {outcome.code} {outcome.message}".strip(),
            "template": template,
            "provider": "aliyun",
        }
    return {
        "result": "sent",
        "cost_fen": COST_FEN["sms"],
        "provider": "aliyun",
        "provider_msg_id": outcome.provider_msg_id,
        "template": template,
    }


def _send_voice(to_phone: str, title: str, body: str, http: httpx.Client | None, confirm_key: str) -> dict:
    """打语音外呼（呼救、催办这类要叫醒人的）。规则同短信。"""
    if confirm_key and not providers.checkin_voice_enabled():
        return {"result": "logged", "reason": NO_CHECKIN_VOICE}
    if not confirm_key and not providers.voice_enabled():
        return {"result": "logged", "reason": NO_VOICE}
    if not to_phone:
        return {"result": "logged", "reason": NO_PHONE}
    if not _whitelisted(to_phone):
        return {"result": "logged", "reason": NOT_WHITELIST}
    template = config.CHECKIN_VOICE_START_CODE if confirm_key else config.VOICE_TTS_CODE
    try:
        if confirm_key:
            outcome = providers.call_checkin_voice(to_phone, confirm_key, http)
        else:
            outcome = providers.call_voice(
                to_phone, template, {config.VOICE_TEMPLATE_PARAM: _text(title, body, VOICE_MAX_CHARS)}, http
            )
    except httpx.HTTPError as e:
        return {"result": "failed", "reason": f"{PROVIDER_FAILED}：{type(e).__name__}", "template": template}
    if not outcome.ok:
        return {
            "result": "failed",
            "reason": f"{PROVIDER_FAILED} {outcome.code} {outcome.message}".strip(),
            "template": template,
            "provider": "aliyun",
        }
    if confirm_key and not outcome.provider_msg_id:
        return {"result": "failed", "reason": "服务商未返回外呼编号", "template": template, "provider": "aliyun"}
    return {
        "result": "sent",
        "cost_fen": COST_FEN["voice"],
        "provider": "aliyun",
        "provider_msg_id": outcome.provider_msg_id,
        "template": template,
    }


def send(
    db: Session,
    *,
    biz: str,
    title: str,
    body: str = "",
    link: str = "",
    channels: Iterable[str] = ("app",),
    resident: Resident | None = None,
    staff: Staff | None = None,
    phone: str = "",
    http: httpx.Client | None = None,
    voice_confirm_key: str = "",
) -> list[NotifyMessage]:
    """给一个人发一条通知；收件人三选一：居民、员工、只有手机号。不 commit，跟调用方的事务一起提交。

    短信、外呼的发送失败**不回滚业务**：业务已经办成了（工单派了、药提醒到点了），通知发不出去要留下痕迹让人补发，
    不是让整件事失败。所以这里记「发送失败」+ 原因，不抛异常；站内信永远成功（写库就算发出）。
    """
    if sum(x is not None and x != "" for x in (resident, staff, phone)) != 1:
        raise ValueError("收件人要且只能给一个：resident、staff 或 phone")
    if resident is not None:
        target, target_id, to_phone = "resident", resident.id, resident.phone
    elif staff is not None:
        target, target_id, to_phone = "staff", staff.id, staff.phone
    else:
        target, target_id, to_phone = "phone", None, phone
    out = []
    for ch in channels:
        if ch not in CHANNELS:
            raise ValueError(f"没有这个渠道：{ch}")
        if ch == "app" and target == "phone":
            raise ValueError("站内信只能发给居民或员工")
        common = {
            "channel": ch,
            "target": target,
            "target_id": target_id,
            "phone": to_phone,
            "biz": biz,
            "title": title,
            "body": body,
            "link": link,
        }
        if ch == "app":
            fields = {"result": "sent"}
        elif ch == "sms":
            fields = _send_sms(biz, to_phone, title, body, http)
        elif ch == "voice":
            started_at = utcnow()
            fields = _send_voice(to_phone, title, body, http, voice_confirm_key)
            if voice_confirm_key:
                fields["created_at"] = started_at
        else:  # wechat：模板消息要先有 openid，授权（A3-03）没做之前一律记没发出
            fields = {"result": "logged", "reason": NO_OPENID}
        out.append(_record(db, **common, **fields))
    db.flush()
    return out


def _inbox(target: str, target_id: int):
    return select(NotifyMessage).where(
        NotifyMessage.target == target, NotifyMessage.target_id == target_id, NotifyMessage.channel == "app"
    )


def inbox(db: Session, resident: Resident, before: int | None = None, limit: int = 30) -> list[NotifyMessage]:
    q = _inbox("resident", resident.id)
    if before:
        q = q.where(NotifyMessage.id < before)
    return list(db.scalars(q.order_by(NotifyMessage.id.desc()).limit(limit)))


def unread(db: Session, resident: Resident) -> int:
    q = _inbox("resident", resident.id).where(NotifyMessage.read_at.is_(None))
    return db.scalar(select(func.count()).select_from(q.subquery())) or 0


def read(db: Session, resident: Resident, message_id: int | None = None) -> None:
    """点开一条（message_id）或全部标已读。"""
    q = update(NotifyMessage).where(
        NotifyMessage.target == "resident",
        NotifyMessage.target_id == resident.id,
        NotifyMessage.channel == "app",
        NotifyMessage.read_at.is_(None),
    )
    if message_id is not None:
        m = db.get(NotifyMessage, message_id)
        if not m or m.target != "resident" or m.target_id != resident.id:
            raise HTTPException(404, "没有这条消息")
        q = q.where(NotifyMessage.id == message_id)
    db.execute(q.values(read_at=utcnow()))
    db.commit()


def sent_to(db: Session, biz: str, **who) -> list[NotifyMessage]:
    """某功能发给某人的全部记录（测试、后台排查用）：sent_to(db, "medication", resident_id=3)。"""
    q = select(NotifyMessage).where(NotifyMessage.biz == biz)
    if "resident_id" in who:
        q = q.where(NotifyMessage.target == "resident", NotifyMessage.target_id == who["resident_id"])
    if "staff_id" in who:
        q = q.where(NotifyMessage.target == "staff", NotifyMessage.target_id == who["staff_id"])
    if "phone" in who:
        q = q.where(NotifyMessage.phone == who["phone"])
    return list(db.scalars(q.order_by(NotifyMessage.id)))
