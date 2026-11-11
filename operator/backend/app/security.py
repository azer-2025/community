"""密码哈希（PBKDF2）和登录令牌（HMAC 签名，12 小时有效）。"""

import base64
import hashlib
import hmac
import json
import os
import time

from .config import SECRET_KEY

TOKEN_HOURS = 12


def hash_password(pw: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, 200_000)
    return f"pbkdf2${salt.hex()}${dk.hex()}"


def check_password(pw: str, stored: str) -> bool:
    _, salt, dk = stored.split("$")
    got = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 200_000)
    return hmac.compare_digest(got.hex(), dk)


def _sign(body: bytes) -> str:
    return hmac.new(SECRET_KEY.encode(), body, hashlib.sha256).hexdigest()


def create_token(user_id: int) -> str:
    body = base64.urlsafe_b64encode(json.dumps({"u": user_id, "e": int(time.time()) + TOKEN_HOURS * 3600}).encode())
    return f"{body.decode()}.{_sign(body)}"


def read_token(token: str) -> int | None:
    body, _, sig = token.partition(".")
    if not sig or not hmac.compare_digest(_sign(body.encode()), sig):
        return None
    data = json.loads(base64.urlsafe_b64decode(body))
    return data.get("u") if data["e"] > time.time() else None


def create_partner_token(provider_id: int) -> str:
    """服务商端（/p/）登录令牌：和运营账号的令牌分开（字段 p），互相不能顶用"""
    body = base64.urlsafe_b64encode(json.dumps({"p": provider_id, "e": int(time.time()) + TOKEN_HOURS * 3600}).encode())
    return f"{body.decode()}.{_sign(body)}"


def read_partner_token(token: str) -> int | None:
    body, _, sig = token.partition(".")
    if not sig or not hmac.compare_digest(_sign(body.encode()), sig):
        return None
    data = json.loads(base64.urlsafe_b64decode(body))
    return data.get("p") if data["e"] > time.time() else None
