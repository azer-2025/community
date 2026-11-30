"""成长伙伴：儿童档案、儿童模式开关（B2-52，D-207）、拍题识别接口（B2-53）。

百炼看图用 httpx.MockTransport 模拟，对象存储换成内存里的字典，不连外网、不花钱。
"""

import json
from datetime import UTC, datetime

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import config
from app.ai import client, relay
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.study import KidsSession, StudyQuestion
from app.security import create_resident_token
from app.services import study
from app.storage import client as storage

JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + b"x" * 200
VISION = "POST relay.test/v1/chat/completions"
FILES: dict[str, bytes] = {}


def vision_reply(content: str) -> dict:
    return {"choices": [{"message": {"content": content}}], "usage": {"prompt_tokens": 900, "completion_tokens": 60}}


@pytest.fixture
def vision(monkeypatch):
    """千问看图：默认认出一道带图的题。测试里改 replies 模拟别的回复。"""
    replies = [vision_reply('```json\n{"question": "求下面圆的面积（π取3.14）。", "figure": "圆，半径3cm"}\n```')]
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert f"{request.method} {request.url.host}{request.url.path}" == VISION
        seen.append(json.loads(request.content))
        reply = replies.pop(0) if len(replies) > 1 else replies[0]
        return reply if isinstance(reply, httpx.Response) else httpx.Response(200, json=reply)

    # 看图走中转；config.DASHSCOPE_API_KEY 只是让路由的「有没有配模型」检查通过
    monkeypatch.setattr(relay, "AI_API_KEY", "test-key")
    monkeypatch.setattr(relay, "AI_BASE_URL", "https://relay.test/v1")
    monkeypatch.setattr(relay, "AI_VISION_MODEL", "test-vl")
    monkeypatch.setattr(relay, "sleep", lambda seconds: None)
    monkeypatch.setattr(client, "new_http", lambda: httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "test-key")
    return replies, seen


@pytest.fixture
def store(monkeypatch):
    FILES.clear()
    monkeypatch.setattr(storage, "presign_upload", lambda b, key, ct, size: {"url": "mem://", "fields": {"key": key}})
    monkeypatch.setattr(
        storage,
        "inspect",
        lambda b, key: storage.Stored(len(FILES[key]), "image/jpeg", FILES[key][:16]) if key in FILES else None,
    )
    monkeypatch.setattr(storage, "delete", lambda b, key: FILES.pop(key, None))
    monkeypatch.setattr(storage, "read", lambda b, key: FILES[key])
    return FILES


@pytest.fixture(autouse=True)
def daytime(monkeypatch):
    """认题要看时长和时段，固定在北京时间白天，夜里跑测试也不会被「夜间不能用」锁住。"""
    monkeypatch.setattr(study, "clock", lambda: datetime(2026, 11, 11, 2, 0, tzinfo=UTC).replace(tzinfo=None))


@pytest.fixture
def c(vision, store):
    with TestClient(app) as client_:
        yield client_


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    """A 房一位家长、一位同户家属；B 房一位业主。"""
    with TestClient(app), SessionLocal() as db:
        building = Building(name="成长伙伴测试楼")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0101"), House(building=building, unit="1", room="0102")
        rows = {
            "parent": Resident(house=a, name="学习家长", phone="19933330001", relation="业主", activated=True),
            "family": Resident(house=a, name="学习家属", phone="19933330002", relation="家属", activated=True),
            "other": Resident(house=b, name="别户家长", phone="19933330003", relation="业主", activated=True),
        }
        db.add_all([a, b, *rows.values()])
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


CHILD = {"nickname": "小雨", "grade": "六年级", "daily_minutes": 60, "consent": True}


def new_child(c, parent, **changes) -> int:
    r = c.post("/api/study/children", json={**CHILD, **changes}, headers=auth(parent))
    assert r.status_code == 200, r.text
    return r.json()["id"]


def kids_token(c, parent) -> str:
    r = c.post(f"/api/study/children/{new_child(c, parent)}/kids-mode", headers=auth(parent))
    assert r.status_code == 200, r.text
    return r.json()["token"]


# ---- 儿童档案 ----


def test_create_and_list(c, people):
    child_id = new_child(c, people["parent"], nickname=" 豆豆 ", grade="初二", daily_minutes=90)
    r = c.get("/api/study/children", headers=auth(people["parent"])).json()
    assert {
        "id": child_id,
        "nickname": "豆豆",
        "grade": "初二",
        "daily_minutes": 90,
        "window": ["06:00", "22:00"],
    } in r["children"]
    assert r["minutes"] == {"default": 60, "min": 20, "max": 120, "step": 10}
    assert r["grades"][0] == "一年级" and r["grades"][-1] == "初三"
    # 同户别的家属、别户的人都看不到（只有登记在档案里的家长能看，docs/rules/children.md）
    for who in ("family", "other"):
        ids = [x["id"] for x in c.get("/api/study/children", headers=auth(people[who])).json()["children"]]
        assert child_id not in ids


@pytest.mark.parametrize(
    ("changes", "detail"),
    [
        ({"nickname": " "}, "称呼要 1～10 个字"),
        ({"nickname": "小" * 11}, "称呼要 1～10 个字"),
        ({"grade": "高一"}, "请选择年级"),
        ({"daily_minutes": 10}, "每天时长要在 20～120 分钟之间，按 10 分钟一档"),
        ({"daily_minutes": 130}, "每天时长要在 20～120 分钟之间，按 10 分钟一档"),
        ({"daily_minutes": 45}, "每天时长要在 20～120 分钟之间，按 10 分钟一档"),
        ({"consent": False}, "要先阅读并同意儿童个人信息处理规则"),
    ],
)
def test_bad_child(c, people, changes, detail):
    r = c.post("/api/study/children", json={**CHILD, **changes}, headers=auth(people["parent"]))
    assert (r.status_code, r.json()["detail"]) == (400, detail)


# ---- 儿童模式开关 ----


def test_kids_token_only_for_kids_services(c, people):
    """开启后：儿童令牌能用成长伙伴，调别的服务一律 401；居民令牌调不了孩子的接口。"""
    token = kids_token(c, people["parent"])
    assert token.startswith("kid_")
    me = c.get("/api/study/kids/me", headers=bearer(token)).json()
    assert (me["nickname"], me["photo_max_mb"]) == ("小雨", 10)
    for path in ("/api/drawing/meta", "/api/album/summary", "/api/study/children"):
        assert c.get(path, headers=bearer(token)).status_code == 401, path
    assert c.get("/api/study/kids/me", headers=auth(people["parent"])).status_code == 401
    assert c.get("/api/study/kids/me").status_code == 401
    with SessionLocal() as db:  # 库里只有哈希
        assert db.scalar(select(KidsSession).where(KidsSession.token_hash == token)) is None


def test_only_guardian_can_start(c, people):
    child_id = new_child(c, people["parent"])
    for who in ("family", "other"):
        r = c.post(f"/api/study/children/{child_id}/kids-mode", headers=auth(people[who]))
        assert (r.status_code, r.json()["detail"]) == (404, "没有这个儿童档案")


def test_exit_with_parent_code(c, people):
    """退出要家长手机上的验证码（D-114）：发给开启的家长，开发模式下页面直接拿到；输错不退出，输对后令牌作废。"""
    token = kids_token(c, people["parent"])
    r = c.post("/api/study/kids/exit-code", headers=bearer(token)).json()
    assert r["phone"] == "199****0001"
    code = r["dev_code"]
    wrong = f"{(int(code) + 1) % 10**6:06d}"
    r = c.post("/api/study/kids/exit", json={"code": wrong}, headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (400, "验证码不对，还能再试 4 次")
    assert c.get("/api/study/kids/me", headers=bearer(token)).status_code == 200
    assert c.post("/api/study/kids/exit", json={"code": code}, headers=bearer(token)).json() == {"ok": True}
    r = c.get("/api/study/kids/me", headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (401, "儿童模式已经退出，请家长重新开启")


def test_exit_code_outside_dev(c, people, monkeypatch):
    """短信通道接好前，正式环境发不了验证码，也就退不出：宁可退不出，也不能让孩子自己点了就退出。"""
    token = kids_token(c, people["other"])
    monkeypatch.setattr(config, "DEV_MODE", False)
    r = c.post("/api/study/kids/exit-code", headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (503, "短信通道还没开通，暂时发不了验证码，请联系运营方")
    r = c.post("/api/study/kids/exit", json={"code": "123456"}, headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (400, "验证码已失效，请重新获取")
    assert c.get("/api/study/kids/me", headers=bearer(token)).status_code == 200


def test_deleting_profile_ends_kids_mode(c, people):
    token = kids_token(c, people["parent"])
    with SessionLocal() as db:
        session = db.scalars(select(KidsSession).order_by(KidsSession.id.desc())).first()
        db.delete(session.child)
        db.commit()
    assert c.get("/api/study/kids/me", headers=bearer(token)).status_code == 401


# ---- 拍题识别 ----


def upload(c, token, photo=JPEG, content_type="image/jpeg"):
    r = c.post(
        "/api/study/kids/uploads",
        json={"filename": "题.jpg", "content_type": content_type, "size": len(photo)},
        headers=bearer(token),
    )
    if r.status_code != 200:
        return r
    FILES[r.json()["fields"]["key"]] = photo
    return r.json()["id"]


def test_recognize(c, people, vision):
    _, seen = vision
    token = kids_token(c, people["parent"])
    r = c.post("/api/study/kids/questions", json={"file_id": upload(c, token)}, headers=bearer(token))
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["question"], body["figure"]) == ("求下面圆的面积（π取3.14）。", "圆，半径3cm")
    assert body["message"] == "（图：圆，半径3cm）求下面圆的面积（π取3.14）。"
    content = seen[0]["messages"][0]["content"]
    assert content[0]["image_url"]["url"].startswith("data:image/jpeg;base64,")
    assert "只输出一个 JSON 对象" in content[1]["text"]
    with SessionLocal() as db:
        q = db.get(StudyQuestion, body["id"])
        assert (q.question, q.photo_file_id is not None) == ("求下面圆的面积（π取3.14）。", True)


@pytest.mark.parametrize(
    ("reply", "status", "detail"),
    [
        (vision_reply("图片太模糊了，看不清。"), 422, "没看清这道题，换个角度、拍清楚一点再试试"),
        (vision_reply('{"question": "", "figure": ""}'), 422, "没看清这道题，换个角度、拍清楚一点再试试"),
        (
            httpx.Response(400, json={"code": "InvalidParameter", "message": "bad image"}),
            502,
            "认题的服务暂时连不上，请稍后再试",
        ),
    ],
)
def test_recognize_fails(c, people, vision, reply, status, detail):
    replies, _ = vision
    replies[:] = [reply]
    token = kids_token(c, people["parent"])
    r = c.post("/api/study/kids/questions", json={"file_id": upload(c, token)}, headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (status, detail)


def test_upload_rules(c, people):
    token = kids_token(c, people["parent"])
    r = upload(c, token, photo=JPEG + b"x" * (10 * 1024 * 1024))
    assert (r.status_code, r.json()["detail"]) == (413, "文件不能超过 10 MB")
    # 别的孩子的上传不能拿来用
    other = kids_token(c, people["other"])
    file_id = upload(c, other)
    r = c.post("/api/study/kids/questions", json={"file_id": file_id}, headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (404, "没有这次上传")


def test_no_key_503(c, people, monkeypatch):
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "")
    token = kids_token(c, people["parent"])
    r = c.post("/api/study/kids/questions", json={"file_id": upload(c, token)}, headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (503, "认题功能暂时不能用，请稍后再试")
