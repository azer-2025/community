import base64
import hashlib
import hmac
import json
import secrets
import time

from .config import (
    ENTERPRISE_TOKEN_TTL_HOURS,
    MERCHANT_TOKEN_TTL_HOURS,
    RESIDENT_TOKEN_TTL_HOURS,
    SECRET_KEY,
    TOKEN_TTL_HOURS,
)

_ITER = 200_000


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), _ITER).hex()
    return f"pbkdf2${_ITER}${salt}${digest}"


def verify_password(password: str, stored: str) -> bool:
    _, iterations, salt, digest = stored.split("$")
    calc = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), int(iterations)).hex()
    return hmac.compare_digest(calc, digest)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _sign(payload: str, key: bytes) -> str:
    return _b64(hmac.new(key, payload.encode(), hashlib.sha256).digest())


def _issue(claims: dict, ttl_hours: int, key: bytes) -> str:
    payload = _b64(json.dumps({**claims, "exp": int(time.time()) + ttl_hours * 3600}).encode())
    return f"{payload}.{_sign(payload, key)}"


def _read(token: str, key: bytes) -> dict | None:
    """签名正确且未过期时返回令牌内容，否则返回 None。"""
    payload, _, sig = token.partition(".")
    if not sig or not hmac.compare_digest(sig, _sign(payload, key)):
        return None
    data = json.loads(_unb64(payload))
    return data if data["exp"] >= time.time() else None


# 后台账号、居民、企业端、商户令牌用不同的签名密钥（由 SECRET_KEY 派生），一种令牌拿去当另一种用时签名就对不上
_STAFF_KEY = SECRET_KEY.encode()
_RESIDENT_KEY = hmac.new(SECRET_KEY.encode(), b"hys/resident-session", hashlib.sha256).digest()
_ENTERPRISE_KEY = hmac.new(SECRET_KEY.encode(), b"hys/enterprise-session", hashlib.sha256).digest()
_MERCHANT_KEY = hmac.new(SECRET_KEY.encode(), b"hys/merchant-session", hashlib.sha256).digest()


def create_token(staff_id: int, version: int) -> str:
    """后台账号令牌：账号 id、令牌版本（staff.token_version，签发后账号的版本变了令牌就作废）、过期时间。"""
    return _issue({"sub": staff_id, "ver": version}, TOKEN_TTL_HOURS, _STAFF_KEY)


def read_token(token: str) -> tuple[int, int | None] | None:
    """签名正确且未过期时返回 (账号 id, 令牌版本)，否则返回 None。没有版本的旧令牌，版本是 None。"""
    data = _read(token, _STAFF_KEY)
    return (int(data["sub"]), data.get("ver")) if data else None


def create_resident_token(resident_id: int, house_id: int) -> str:
    """居民会话令牌：居民编号、房屋编号、过期时间（A3-05 在居民登录绑定后签发；A2-17 网关据此注入身份）。"""
    return _issue({"sub": resident_id, "house": house_id}, RESIDENT_TOKEN_TTL_HOURS, _RESIDENT_KEY)


def read_resident_token(token: str) -> tuple[int, int] | None:
    """签名正确且未过期时返回 (居民编号, 房屋编号)，否则返回 None。"""
    data = _read(token, _RESIDENT_KEY)
    return (int(data["sub"]), int(data["house"])) if data else None


def create_enterprise_token(member_id: int, enterprise_id: int) -> str:
    """企业端令牌：成员编号、企业编号（D-106，一个手机号在几家企业时登录后选的那家）、过期时间。A2-39 登录后签发。"""
    return _issue({"sub": member_id, "ent": enterprise_id}, ENTERPRISE_TOKEN_TTL_HOURS, _ENTERPRISE_KEY)


def read_enterprise_token(token: str) -> tuple[int, int] | None:
    """签名正确且未过期时返回 (成员编号, 企业编号)，否则返回 None。"""
    data = _read(token, _ENTERPRISE_KEY)
    return (int(data["sub"]), int(data["ent"])) if data else None


def create_merchant_token(user_id: int) -> str:
    """商户账号令牌：商户账号编号（merchant_user.id）、过期时间。账号停用、商户停用靠每次请求查库生效（D-201）。"""
    return _issue({"sub": user_id}, MERCHANT_TOKEN_TTL_HOURS, _MERCHANT_KEY)


def read_merchant_token(token: str) -> int | None:
    """签名正确且未过期时返回商户账号编号，否则返回 None。"""
    data = _read(token, _MERCHANT_KEY)
    return int(data["sub"]) if data else None


def new_agent_token() -> tuple[str, str, str]:
    """返回 (完整令牌, 展示用前缀, 哈希)。"""
    token = "hys_" + secrets.token_urlsafe(24)
    return token, token[:10], hashlib.sha256(token.encode()).hexdigest()
