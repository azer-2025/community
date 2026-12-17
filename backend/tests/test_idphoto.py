"""证件照（D-132）：自拍 → 证件照（按规格像素、底色补平、6 寸冲印版、AI 生成标识）/ 职业形象照；规格与底色校验、
每天次数、生成失败不扣次数、别人的看不到、删除连文件。图像模型换成假的，对象存储换成字典。"""

import io

import pytest
from community_fixtures import FILES, fake_storage, jpeg
from fastapi.testclient import TestClient
from g2_kit import auth, new_house, upload
from PIL import Image

from app.ai import client, label
from app.db import SessionLocal
from app.main import app
from app.models.idphoto import IdPhotoWork
from app.rules import idphoto as rules
from app.services import idphoto as svc

BLUE = rules.BACKGROUNDS["blue"][1]


def png(size, color) -> bytes:
    """假的图像模型结果：底色接近要的颜色（差一点），中间一块当人。"""
    img = Image.new("RGB", size, color)
    w, h = size
    img.paste((200, 160, 140), (w // 3, h // 4, 2 * w // 3, h))
    out = io.BytesIO()
    img.save(out, "PNG")
    return out.getvalue()


@pytest.fixture(autouse=True)
def storage(monkeypatch):
    return fake_storage(monkeypatch)


@pytest.fixture
def model(monkeypatch):
    seen: dict = {"prompts": [], "strengths": [], "colors": [], "fail": None}

    def fake(http, db, path, prompt, strength):
        seen["prompts"].append(prompt)
        seen["strengths"].append(strength)
        seen["input"] = Image.open(path).size
        if seen["fail"]:
            raise seen["fail"]
        selected = next((color for _, color in rules.BACKGROUNDS.values() if color in prompt), BLUE)
        color = seen["colors"].pop(0) if seen["colors"] else svc.hex_rgb(selected)
        return png((768, 1070), color), 0.14

    monkeypatch.setattr(svc, "edit", fake)
    monkeypatch.setattr(svc, "DASHSCOPE_API_KEY", "test-key")
    monkeypatch.setattr(svc.faces, "installed", lambda: False)
    return seen


@pytest.fixture
def c():
    with TestClient(app) as client_:
        yield client_


def stored(link: str) -> Image.Image:
    return Image.open(io.BytesIO(FILES[link.removeprefix("mem://")]))


def make(c, who, **body):
    fid = upload(c, who, jpeg(900, 1200))
    return c.post("/api/idphoto/works", json={"file_id": fid, **body}, headers=auth(who))


def test_id_photo_with_sheet(c, model):
    (me,) = new_house("证件甲")
    model["colors"] = [(70, 140, 215)]
    meta = c.get("/api/idphoto/meta", headers=auth(me)).json()
    assert meta["left_today"] == rules.DAILY_MAX and [s["key"] for s in meta["specs"]] == list(rules.SPECS)

    r = make(c, me, kind="id", spec="one_inch", background="blue")
    assert r.status_code == 200, r.text
    work_id = r.json()["id"]
    w = c.get(f"/api/idphoto/works/{work_id}", headers=auth(me)).json()
    assert w["status"] == "done", w
    assert r.json()["result_bytes"] is None  # stale/queued response has not generated a file
    assert w["result_bytes"] == len(FILES[w["result"].removeprefix("mem://")])
    listed = c.get("/api/idphoto/works", headers=auth(me)).json()["items"]
    assert listed[0]["result_bytes"] == w["result_bytes"]
    assert "蓝色" in model["prompts"][0] and BLUE in model["prompts"][0]
    assert min(model["input"]) >= svc.MODEL_MIN_SIDE  # 给模型的图放大到够大
    photo = stored(w["result"])
    assert photo.size == (295, 413) and photo.info.get("dpi")[0] == pytest.approx(300, abs=1)
    corner = photo.convert("RGB").getpixel((2, 2))  # 背景补成准确色值（存 JPEG 有一两个数的误差）
    assert all(abs(a - b) <= 3 for a, b in zip(corner, (0x43, 0x8E, 0xDB), strict=True))
    assert label.read_aigc(FILES[w["result"].removeprefix("mem://")])["Label"] == "1"
    sheet = stored(w["sheet"])
    assert sheet.size == rules.SHEET_PX and w["sheet_count"] == 10
    assert w["title"] == "一寸 · 蓝色底" and w["ai_label"] == "AI 生成"
    assert c.get("/api/idphoto/meta", headers=auth(me)).json()["left_today"] == rules.DAILY_MAX - 1
    assert model["strengths"] == [0.7]


def test_wrong_background_retries_and_checks_new_result(c, model):
    (me,) = new_house("换底重试")
    model["colors"] = [(238, 235, 230), (70, 140, 215)]
    work_id = make(c, me, kind="id", spec="one_inch", background="blue").json()["id"]
    work = c.get(f"/api/idphoto/works/{work_id}", headers=auth(me)).json()

    assert model["strengths"] == [0.7, 0.85]
    assert work["status"] == "done" and work["sheet_count"] == 10
    assert stored(work["result"]).getpixel((2, 2)) == pytest.approx(svc.hex_rgb(BLUE), abs=3)
    with SessionLocal() as db:
        assert db.get(IdPhotoWork, work_id).cost_yuan == pytest.approx(0.28)


def test_wrong_background_returns_failure_without_consuming_quota(c, model):
    (me,) = new_house("换底失败")
    model["colors"] = [(238, 235, 230), (238, 235, 230)]
    work_id = make(c, me, kind="id", spec="one_inch", background="blue").json()["id"]
    work = c.get(f"/api/idphoto/works/{work_id}", headers=auth(me)).json()

    assert model["strengths"] == [0.7, 0.85]
    assert work["status"] == "failed" and "不扣次数" in work["error"]
    assert work["result"] is None and work["sheet"] is None
    assert c.get("/api/idphoto/meta", headers=auth(me)).json()["left_today"] == rules.DAILY_MAX


def test_pro_portrait(c, model):
    (me,) = new_house("形象")
    r = make(c, me, kind="pro", outfit="suit")
    w = c.get(f"/api/idphoto/works/{r.json()['id']}", headers=auth(me)).json()
    assert w["status"] == "done" and w["sheet"] is None
    assert stored(w["result"]).size == rules.PRO_SIZE_PX
    assert "深色西装" in model["prompts"][0]
    assert model["strengths"] == [0.75]


def test_choices_checked(c, model):
    (me,) = new_house("规格")
    assert make(c, me, kind="id", spec="passport", background="blue").status_code == 400
    assert make(c, me, kind="id", spec="huge", background="white").status_code == 400
    assert make(c, me, kind="pro", outfit="armor").status_code == 400
    assert make(c, me, kind="cartoon").status_code == 400
    small = upload(c, me, jpeg(200, 260))
    r = c.post("/api/idphoto/works", json={"file_id": small, "kind": "pro", "outfit": "shirt"}, headers=auth(me))
    assert r.status_code == 400 and "太小" in r.json()["message"]


def test_failed_does_not_count_and_daily_limit(c, model, monkeypatch):
    (me,) = new_house("次数")
    model["fail"] = client.AiError("百炼返回 HTTP 400")
    w = make(c, me, kind="id", spec="two_inch", background="white").json()
    got = c.get(f"/api/idphoto/works/{w['id']}", headers=auth(me)).json()
    assert got["status"] == "failed" and "不扣次数" in got["error"] and got["result"] is None
    model["fail"] = None
    monkeypatch.setattr(svc.rules, "DAILY_MAX", 1)
    assert make(c, me, kind="id", spec="two_inch", background="white").status_code == 200
    r = make(c, me, kind="id", spec="two_inch", background="white")
    assert r.status_code == 429


def test_only_mine_and_delete(c, model):
    (me,) = new_house("删除甲")
    (other,) = new_house("删除乙")
    w = make(c, me, kind="id", spec="small_one", background="red").json()
    assert c.get(f"/api/idphoto/works/{w['id']}", headers=auth(other)).status_code == 404
    assert c.delete(f"/api/idphoto/works/{w['id']}", headers=auth(other)).status_code == 404
    assert c.get("/api/idphoto/works", headers=auth(other)).json()["items"] == []
    # 别人的上传拿不来用
    fid = upload(c, me)
    r = c.post(
        "/api/idphoto/works",
        json={"file_id": fid, "kind": "id", "spec": "one_inch", "background": "white"},
        headers=auth(other),
    )
    assert r.status_code == 404
    done = c.get(f"/api/idphoto/works/{w['id']}", headers=auth(me)).json()
    keys = [done[k].removeprefix("mem://") for k in ("source", "result", "sheet")]
    assert all(k in FILES for k in keys)
    assert c.delete(f"/api/idphoto/works/{w['id']}", headers=auth(me)).status_code == 204
    assert not any(k in FILES for k in keys)
    assert c.get(f"/api/idphoto/works/{w['id']}", headers=auth(me)).status_code == 404


def test_crop_box_follows_face():
    # 脸在右上：裁出来的框按规格比例，脸在框里水平居中（照片边上的挪进来）
    box = svc.crop_box((1000, 1400), 295 / 413, (600, 300, 800, 560), "id")
    left, top, right, bottom = box
    assert abs((right - left) / (bottom - top) - 295 / 413) < 0.01
    assert left <= 600 and right >= 800 and top <= 300 and bottom >= 560
    # 没有脸：按中间偏上，不出界
    left, top, right, bottom = svc.crop_box((1200, 800), 1.0, None, "id")
    assert (left, top, right, bottom) == (200, 0, 1000, 800)
