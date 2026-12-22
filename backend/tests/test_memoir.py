"""家族回忆录（D-132）：建书（默认章节）→ 打字 / 录音口述 → AI 整理成正文（带 AI 生成标识）→ 改正文 → 配照片（现传、
从自家 AI 相册选）→ 成书预览 → 申请印制；同户成员共用，别的户看不到。语音识别、大模型换成假的，对象存储换成字典。"""

import pytest
from community_fixtures import FILES, fake_storage, jpeg
from g2_kit import auth, new_house, upload
from points_kit import ConfirmingClient as TestClient

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.album import Album, AlbumPhoto
from app.models.storage import UPLOAD_DONE, StoredFile
from app.routers import memoir as router
from app.rules import memoir as rules
from app.rules.ai_label import TEXT_FOOTER
from app.services import household
from app.services import memoir as svc
from app.timeutil import utcnow

RAW = "我是五三年生的，生在汉阳乡下，屋里兄弟姊妹五个，我是老三，小时候最喜欢夏天到塘里摸鱼。"
WRITTEN = "我是一九五三年生的，生在汉阳乡下。\n\n小时候我最喜欢夏天到塘里摸鱼。"


@pytest.fixture(autouse=True)
def storage(monkeypatch):
    return fake_storage(monkeypatch)


@pytest.fixture
def model(monkeypatch):
    calls: list = []

    async def fake(messages, tools):
        calls.append(messages)
        return {"content": WRITTEN}

    monkeypatch.setattr(router, "_complete", fake)
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    monkeypatch.setattr(svc, "DASHSCOPE_API_KEY", "test-key")
    monkeypatch.setattr(svc, "transcribe", lambda http, db, path: f"（{path.suffix}）小时候家里穷")
    return calls


@pytest.fixture
def c():
    with TestClient(app) as client_:
        yield client_


def new_book(c, who, title="我这一辈子"):
    r = c.post("/api/memoir/books", json={"title": title, "narrator": "爷爷"}, headers=auth(who))
    assert r.status_code == 200, r.text
    return r.json()


def test_book_flow(c, model):
    owner, family, tenant = new_house("回忆甲", "业主", "家属", "租户")
    (stranger,) = new_house("回忆乙")
    book = new_book(c, owner)
    assert [ch["title"] for ch in book["chapter_list"]] == list(rules.DEFAULT_CHAPTERS)
    childhood = book["chapter_list"][0]["id"]

    # 同户（业主组）家人能看能录；租户组、别的户看不到
    assert c.get(f"/api/memoir/books/{book['id']}", headers=auth(family)).status_code == 200
    assert c.get(f"/api/memoir/books/{book['id']}", headers=auth(tenant)).status_code == 404
    assert c.get(f"/api/memoir/chapters/{childhood}", headers=auth(stranger)).status_code == 404
    assert c.get("/api/memoir/books", headers=auth(stranger)).json()["items"] == []

    # 口述太少不整理
    r = c.post(f"/api/memoir/chapters/{childhood}/notes", json={"text": "小时候"}, headers=auth(family))
    assert r.status_code == 200 and "（打字" in r.json()["raw"]
    assert c.post(f"/api/memoir/chapters/{childhood}/write", headers=auth(owner)).status_code == 400

    # 录音转文字
    r = c.post(
        f"/api/memoir/chapters/{childhood}/voice",
        files={"file": ("voice.webm", b"\x1aE\xdf\xa3fake-webm", "audio/webm")},
        headers=auth(owner),
    )
    assert r.status_code == 200, r.text
    assert r.json()["heard"] == "（.webm）小时候家里穷" and "（录音" in r.json()["chapter"]["raw"]
    bad = c.post(
        f"/api/memoir/chapters/{childhood}/voice",
        files={"file": ("voice.exe", b"MZ", "application/octet-stream")},
        headers=auth(owner),
    )
    assert bad.status_code == 415

    c.post(f"/api/memoir/chapters/{childhood}/notes", json={"text": RAW}, headers=auth(owner))
    r = c.post(f"/api/memoir/chapters/{childhood}/write", headers=auth(owner))
    assert r.status_code == 200, r.text
    ch = r.json()
    assert ch["text"] == WRITTEN and ch["ai_written"] and ch["ai_footer"] == TEXT_FOOTER
    prompt = model[-1]
    assert "第一人称" in prompt[0]["content"] and "不编造" in prompt[0]["content"] and RAW in prompt[1]["content"]

    # 家人改正文，AI 标识还在
    r = c.patch(
        f"/api/memoir/chapters/{childhood}", json={"text": WRITTEN + "\n\n后来我进了城。"}, headers=auth(family)
    )
    assert r.json()["text"].endswith("后来我进了城。") and r.json()["ai_footer"] == TEXT_FOOTER
    assert c.patch(f"/api/memoir/chapters/{childhood}", json={"text": "x"}, headers=auth(stranger)).status_code == 404

    # 预览只排写好的章节
    pv = c.get(f"/api/memoir/books/{book['id']}/preview", headers=auth(owner)).json()
    assert [p["title"] for p in pv["pages"]] == ["童年"] and pv["written"] == 1

    # 加章、删章
    r = c.post(f"/api/memoir/books/{book['id']}/chapters", json={"title": "当兵那几年"}, headers=auth(owner))
    assert r.status_code == 200
    assert c.delete(f"/api/memoir/chapters/{r.json()['id']}", headers=auth(owner)).status_code == 204
    assert (
        c.post(f"/api/memoir/books/{book['id']}/chapters", json={"title": ""}, headers=auth(owner)).status_code == 400
    )


def test_print_request(c, model):
    (owner,) = new_house("印制")
    book = new_book(c, owner)
    body = {"size": "a5", "copies": 3, "contact": "王女士", "phone": "13800000000", "note": "生日前"}
    r = c.post(f"/api/memoir/books/{book['id']}/prints", json=body, headers=auth(owner))
    assert r.status_code == 400 and "还没有写好的章节" in r.json()["message"]
    chapter = book["chapter_list"][1]["id"]
    c.patch(f"/api/memoir/chapters/{chapter}", json={"text": "我读书读到初中。"}, headers=auth(owner))
    assert (
        c.post(f"/api/memoir/books/{book['id']}/prints", json={**body, "size": "a3"}, headers=auth(owner)).status_code
        == 400
    )
    over = {**body, "copies": rules.PRINT_COPIES_MAX + 1}
    assert c.post(f"/api/memoir/books/{book['id']}/prints", json=over, headers=auth(owner)).status_code == 400
    r = c.post(f"/api/memoir/books/{book['id']}/prints", json=body, headers=auth(owner))
    assert r.status_code == 200 and r.json()["status_text"] == "已提交"
    assert c.get(f"/api/memoir/books/{book['id']}", headers=auth(owner)).json()["prints"][0]["copies"] == 3
    (stranger,) = new_house("印制乙")
    assert c.post(f"/api/memoir/books/{book['id']}/prints", json=body, headers=auth(stranger)).status_code == 404


def album_photo(owner) -> int:
    """在这位居民家的 AI 相册里放一张照片（直接建记录，存储是字典）。"""
    with SessionLocal() as db:
        album = Album(house_id=owner.house_id, household=household.group_of(owner))
        db.add(album)
        db.flush()
        key = "album/old.jpg"
        FILES[key] = jpeg(640, 480, (150, 120, 90))
        f = StoredFile(
            service="album",
            key=key,
            filename="old.jpg",
            content_type="image/jpeg",
            size=len(FILES[key]),
            uploader=f"resident:{owner.id}",
            status=UPLOAD_DONE,
            done_at=utcnow(),
        )
        db.add(f)
        db.flush()
        p = AlbumPhoto(
            album_id=album.id,
            file_id=f.id,
            thumb_key=key,
            thumb_size=1,
            size=f.size,
            width=640,
            height=480,
            sort_at=utcnow(),
            uploader_id=owner.id,
            uploader_name=owner.name,
        )
        db.add(p)
        db.commit()
        return p.id


def test_photos(c, model):
    (owner,) = new_house("配图甲")
    (stranger,) = new_house("配图乙")
    book = new_book(c, owner)
    chapter = book["chapter_list"][2]["id"]

    fid = upload(c, owner)
    r = c.post(
        f"/api/memoir/chapters/{chapter}/photos", json={"file_id": fid, "caption": "厂门口"}, headers=auth(owner)
    )
    assert r.status_code == 200, r.text
    (p,) = r.json()["photo_list"]
    assert p["caption"] == "厂门口" and p["source"] == "upload" and p["url"].startswith("mem://")

    pid = album_photo(owner)
    assert (
        c.post(
            f"/api/memoir/chapters/{chapter}/photos", json={"album_photo_id": pid}, headers=auth(stranger)
        ).status_code
        == 404
    )
    r = c.post(f"/api/memoir/chapters/{chapter}/photos", json={"album_photo_id": pid}, headers=auth(owner))
    assert r.status_code == 200 and r.json()["photo_list"][1]["source"] == "album"
    # 别人家的相册照片选不了
    other_book = new_book(c, stranger)
    other_chapter = other_book["chapter_list"][0]["id"]
    r = c.post(f"/api/memoir/chapters/{other_chapter}/photos", json={"album_photo_id": pid}, headers=auth(stranger))
    assert r.status_code == 404
    # 别人的上传用不了；二选一
    assert (
        c.post(
            f"/api/memoir/chapters/{other_chapter}/photos", json={"file_id": fid}, headers=auth(stranger)
        ).status_code
        == 404
    )
    assert c.post(f"/api/memoir/chapters/{chapter}/photos", json={}, headers=auth(owner)).status_code == 400

    r = c.patch(f"/api/memoir/photos/{p['id']}", json={"caption": "一九七二年厂门口"}, headers=auth(owner))
    assert r.json()["photo_list"][0]["caption"] == "一九七二年厂门口"
    assert c.delete(f"/api/memoir/photos/{p['id']}", headers=auth(stranger)).status_code == 404
    key = p["url"].removeprefix("mem://")
    r = c.delete(f"/api/memoir/photos/{p['id']}", headers=auth(owner))
    assert len(r.json()["photo_list"]) == 1 and key not in FILES

    # 删书连章节、照片一起删
    assert c.delete(f"/api/memoir/books/{book['id']}", headers=auth(owner)).status_code == 204
    assert c.get(f"/api/memoir/books/{book['id']}", headers=auth(owner)).status_code == 404
