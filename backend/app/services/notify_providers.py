"""短信、语音外呼的真发通道（A3-25、A3-28、A3-29）：阿里云短信 dysmsapi。

`services/notify.py` 只调这里，自己不管签名和报文。三个原则：

1. **服务商报错不算异常**：钥匙错、签名没过审、号码非法、欠费、限流，都返回 `Outcome(ok=False, code=..., message=...)`，
   由调用方记成「发送失败」并把原因留给运营方查；只有网络层错误（连不上、超时）才抛给调用方。
2. **不重试**：短信按条计费，重试可能重复扣费也可能给居民发两条。请求肯定没被处理（ConnectError）时才重试一次。
3. **不在日志里打印正文和手机号**：通知内容可能含住址、用药，手机号是个人信息（A1-28）。

签名算法是阿里云 POP RPC 风格（HMAC-SHA1），见官方「RPC 签名机制」。短信、语音共用一组 AccessKey。
"""

import base64
import hashlib
import hmac
import json
import time
import uuid
from dataclasses import dataclass
from urllib.parse import quote

import httpx

from .. import config

API_VERSION = "2017-05-25"
REGION = "cn-hangzhou"
TIMEOUT = httpx.Timeout(10.0, connect=5.0)
CONNECT_RETRY = 1  # 只对「肯定没发出去」的连不上重试
OK_CODE = "OK"


@dataclass(frozen=True)
class Outcome:
    """一次真发的结果。ok=False 时 code/message 原样留着给运营方排查（服务商的错误码，如 isv.SMS_SIGNATURE_ILLEGAL）。"""

    ok: bool
    provider_msg_id: str = ""
    code: str = ""
    message: str = ""


def enabled() -> bool:
    """短信通道配全了没有：没配全就当没通道，仍走「只记录没发出」。"""
    return bool(
        config.SMS_PROVIDER == "aliyun"
        and config.ALIYUN_ACCESS_KEY_ID
        and config.ALIYUN_ACCESS_KEY_SECRET
        and config.SMS_SIGN_NAME
    )


def voice_enabled() -> bool:
    return enabled() and bool(config.VOICE_TTS_CODE and config.VOICE_CALLED_SHOW)


def checkin_voice_enabled() -> bool:
    return bool(
        config.SMS_PROVIDER == "aliyun"
        and config.ALIYUN_ACCESS_KEY_ID
        and config.ALIYUN_ACCESS_KEY_SECRET
        and config.VOICE_CALLED_SHOW
        and config.CHECKIN_VOICE_START_CODE
    )


def _percent(value: str) -> str:
    """RFC 3986：除 A-Z a-z 0-9 - _ . ~ 之外全部转义，空格是 %20 不是 +。"""
    return quote(str(value), safe="~")


def sign(params: dict[str, str], secret: str, method: str = "POST") -> str:
    """POP RPC 签名：参数按名字排序拼成规范串，HMAC-SHA1，密钥是 AccessKeySecret + "&"。"""
    canonical = "&".join(f"{_percent(k)}={_percent(v)}" for k, v in sorted(params.items()))
    string_to_sign = f"{method}&{_percent('/')}&{_percent(canonical)}"
    digest = hmac.new(f"{secret}&".encode(), string_to_sign.encode(), hashlib.sha1).digest()
    return base64.b64encode(digest).decode()


def _params(action: str, business: dict[str, str]) -> dict[str, str]:
    params = {
        "Action": action,
        "Version": API_VERSION,
        "Format": "JSON",
        "RegionId": REGION,
        "AccessKeyId": config.ALIYUN_ACCESS_KEY_ID,
        "SignatureMethod": "HMAC-SHA1",
        "SignatureVersion": "1.0",
        "SignatureNonce": uuid.uuid4().hex,
        "Timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        **business,
    }
    params["Signature"] = sign(params, config.ALIYUN_ACCESS_KEY_SECRET)
    return params


def _post(params: dict[str, str], http: httpx.Client | None, endpoint: str) -> httpx.Response:
    """发一次请求；只有「肯定没发出去」的连不上重试一次。"""
    for attempt in range(CONNECT_RETRY + 1):
        try:
            if http is None:
                return httpx.post(endpoint, data=params, timeout=TIMEOUT)
            return http.post(endpoint, data=params, timeout=TIMEOUT)
        except (httpx.ConnectError, httpx.ConnectTimeout):
            if attempt == CONNECT_RETRY:
                raise
    raise AssertionError("unreachable")  # pragma: no cover


def _call(action: str, business: dict[str, str], http: httpx.Client | None, *, endpoint: str = "") -> Outcome:
    """服务商返回的业务错误（钥匙、签名、模板、号码、欠费、限流）转成 Outcome，不抛异常。"""
    response = _post(_params(action, business), http, endpoint or config.ALIYUN_SMS_ENDPOINT)
    try:
        body = response.json()
    except ValueError:
        return Outcome(False, code=f"http_{response.status_code}", message=response.text[:200])
    code = str(body.get("Code", "")) or f"http_{response.status_code}"
    if code == OK_CODE:
        # 短信回执在 BizId，语音在 CallId
        return Outcome(True, provider_msg_id=str(body.get("BizId") or body.get("CallId") or ""), code=code)
    return Outcome(False, code=code, message=str(body.get("Message", ""))[:200])


def send_sms(phone: str, template_code: str, params: dict[str, str], http: httpx.Client | None = None) -> Outcome:
    """发一条短信。params 是模板里的变量，键名要和报备的模板占位符一致（如 {"content": "..."}）。"""
    business = {
        "PhoneNumbers": phone,
        "SignName": config.SMS_SIGN_NAME,
        "TemplateCode": template_code,
        "TemplateParam": json.dumps(params, ensure_ascii=False),
    }
    return _call("SendSms", business, http)


def call_voice(phone: str, tts_code: str, params: dict[str, str], http: httpx.Client | None = None) -> Outcome:
    """打一通语音外呼，念报备过的 TTS 模板。呼救链路（银发守护）用它，比短信更能叫醒人。"""
    business = {
        "CalledNumber": phone,
        "CalledShowNumber": config.VOICE_CALLED_SHOW,
        "TtsCode": tts_code,
        "TtsParam": json.dumps(params, ensure_ascii=False),
    }
    return _call("SingleCallByTts", business, http)


def call_checkin_voice(phone: str, key: str, http: httpx.Client | None) -> Outcome:
    """交互外呼。开场音用已审核且无需变量的模板或音频，按键回执按 CallId 关联。"""
    business = {
        "CalledNumber": phone,
        "CalledShowNumber": config.VOICE_CALLED_SHOW,
        "StartCode": config.CHECKIN_VOICE_START_CODE,
        "MenuKeyMap.1.Key": key,
    }
    return _call("IvrCall", business, http, endpoint=config.ALIYUN_VOICE_ENDPOINT)
