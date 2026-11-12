"""docs/resident-api.md（A3-07～A3-09）和中台一致：清单里「已有」的接口真有、「待做」的还没有；每个接口一成功一失败示例；
失败示例的错误码对得上状态码；错误码表和 app/errors.py 一致；用居民令牌的服务都列进了「已有的服务接口」。
「已有」接口的失败示例真打一遍（写了「失败时的请求」的照它发），返回要和文档一字不差。"""

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import errors
from app.main import app

ROOT = Path(__file__).resolve().parents[2]
DOC = (ROOT / "docs" / "resident-api.md").read_text(encoding="utf-8")


def section(title: str) -> str:
    match = re.search(rf"^## {re.escape(title)}\n(.*?)(?=^## |\Z)", DOC, re.S | re.M)
    assert match, f"docs/resident-api.md 缺少「## {title}」一节"
    return match.group(1)


def tables(text: str) -> list[list[list[str]]]:
    """一段文字里的每张表（只要数据行）。"""
    out, cur = [], []
    for line in [*text.splitlines(), ""]:
        if line.startswith("|"):
            cur.append([c.strip() for c in line.strip().strip("|").split("|")])
        elif cur:
            out.append(cur[2:])
            cur = []
    return out


def norm(path: str) -> str:
    return re.sub(r"\{[^}]+\}", "{}", path)


LIST = [
    {"method": m, "path": p, "owner": row[3], "no": row[4], "state": row[5]}
    for row in tables(section("接口清单"))[0]
    for m, p in [row[1].strip("`").split(" ", 1)]
]
ROUTES = {(m.upper(), norm(path)) for path, ops in app.openapi()["paths"].items() for m in ops}


def examples(method: str, path: str) -> str:
    match = re.search(rf"^### `{re.escape(method)} {re.escape(path)}`\n(.*?)(?=^##|\Z)", DOC, re.S | re.M)
    assert match, f"{method} {path} 没有示例"
    return match.group(1)


def failure(method: str, path: str) -> tuple[int, str, dict]:
    text = examples(method, path)
    match = re.search(r"失败 `(\d{3}) ([a-z_]+)`：\n\n```json\n(.*?)\n```", text, re.S)
    assert match, f"{method} {path} 没有失败示例"
    return int(match.group(1)), match.group(2), json.loads(match.group(3))


def test_list_matches_backend():
    assert len(LIST) >= 20
    assert {e["state"] for e in LIST} <= {"已有", "待做"}
    assert {e["owner"] for e in LIST} <= {"A", "B"}
    for e in LIST:
        exists = (e["method"], norm(e["path"])) in ROUTES
        if e["state"] == "已有":
            assert exists, f"{e['method']} {e['path']} 标了「已有」，中台没有"
        else:
            assert not exists, f"{e['method']} {e['path']} 中台已经有了，把状态改成「已有」"
        assert re.fullmatch(r"([AB]\d-\d\d(～[AB]\d-\d\d)?)(、[AB]\d-\d\d)*|待定", e["no"]), e["no"]
    # 计划表要求的七类都有
    cats = {row[0] for row in tables(section("接口清单"))[0]}
    assert {"登录与身份", "绑定", "对话", "上传", "工单", "评价", "通知活动"} <= cats


def test_every_api_has_success_and_failure_example():
    for e in LIST:
        text = examples(e["method"], e["path"])
        ok = re.search(r"成功 `(\d{3})`：", text)
        assert ok and ok.group(1).startswith("2"), f"{e['method']} {e['path']} 没有成功示例"
        for block in re.findall(r"```json\n(.*?)\n```", text, re.S):
            json.loads(block)  # 示例都是合法 JSON
        status, code, body = failure(e["method"], e["path"])
        assert set(body) == {"code", "message", "detail"}
        assert body["code"] == code
        assert code == errors.code_of(status) or errors.EXTRA_CODES.get(code, (0,))[0] == status, (e["path"], code)
        assert body["message"] and re.search(r"[一-鿿]", body["message"]), "提示要写中文"


def test_error_tables_match_code():
    main, extra = tables(section("错误码"))[:2]
    assert {int(s): (c, w, d) for s, c, w, d in main} == errors.CODES
    assert {c: (int(s), w, d) for c, s, w, d in extra} == errors.EXTRA_CODES


def test_services_listed():
    listed = {row[1].strip("`") for row in tables(section("已有的服务接口"))[0]}
    for f in sorted((ROOT / "backend" / "app" / "routers").glob("*.py")):
        src = f.read_text(encoding="utf-8")
        if "current_resident" not in src or "DEV_ONLY = True" in src:
            continue
        prefixes = set(re.findall(r'APIRouter\(prefix="(/api/[^"]+)"', src))
        assert prefixes & listed, f"{f.name} 用居民令牌，没列进「已有的服务接口」"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def failure_request(method: str, path: str) -> dict:
    """失败示例前写了「失败时的请求：」就照它发（GET 放在地址上），没写就什么都不带。"""
    match = re.search(r"失败时的请求：\n\n```json\n(.*?)\n```", examples(method, path), re.S)
    if not match:
        return {}
    data = json.loads(match.group(1))
    return {"params": data} if method == "GET" else {"json": data}


def test_existing_failure_examples_are_real(c):
    for e in [e for e in LIST if e["state"] == "已有"]:
        status, _, body = failure(e["method"], e["path"])
        path = re.sub(r"\{[^}]+\}", "1", e["path"])
        extra = failure_request(e["method"], e["path"])
        r = c.request(e["method"], path, headers={"Authorization": "Bearer expired-token"}, **extra)
        assert (r.status_code, r.json()) == (status, body), e["path"]


# ---- 错误格式本身（A3-09）----


def test_validation_errors_in_chinese(c):
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models.houses import Resident
    from app.security import create_resident_token

    with SessionLocal() as db:
        me = db.scalar(select(Resident).where(Resident.activated).order_by(Resident.id))
        token = create_resident_token(me.id, me.house_id)
    r = c.post("/api/health/ask", json={}, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 422
    body = r.json()
    assert body["code"] == "invalid_argument" and body["message"] == "缺少 text"
    assert body["detail"][0]["loc"] == ["body", "text"]  # 老代码读 detail 照旧
    r = c.post("/api/health/ask", json={"text": "x" * 3000}, headers={"Authorization": f"Bearer {token}"})
    assert r.json()["message"] == "text 太长了，最多 2000 个字"
    r = c.get("/api/health/chats/abc", headers={"Authorization": f"Bearer {token}"})
    assert r.json()["message"] == "chat_id 要填数字"


def test_not_found_route_and_default_message(c):
    r = c.get("/api/no-such-api")
    assert r.status_code == 404 and r.json()["code"] == "not_found"
    assert errors.body(503, None) == {"code": "unavailable", "message": errors.CODES[503][2], "detail": None}
    assert errors.body(418, "x")["code"] == "invalid_argument" and errors.body(599, "")["code"] == "server_error"


def test_fail_codes():
    with pytest.raises(ValueError):
        errors.Fail(404, "请先绑定房屋", code="not_bound")
    with pytest.raises(ValueError):
        errors.Fail(403, "随便", code="whatever")
    assert (
        errors.body(403, "请先绑定房屋", errors.Fail(403, "请先绑定房屋", code="not_bound").code)["code"] == "not_bound"
    )
