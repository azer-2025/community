import io
import wave
from datetime import timedelta

from album_kit import add_photo, auth, cn, fake_storage, make_house  # noqa: F401
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.album_collection import AlbumCollection
from app.services import album_story
from app.timeutil import utcnow

ROOT = "/api/album/collections"


def recording() -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", ""))
        wav.writeframes(b"\0\0" * 16000)
    return buffer.getvalue()


def test_voice_story_permissions_and_share(fake_storage, monkeypatch):  # noqa: F811
    home = make_house("语音相册测试楼", "1370023")
    owner, guest, outsider = (home[key] for key in ("owner", "other", "family"))
    photo = add_photo(fake_storage, owner, cn(2024, 2, 10))
    monkeypatch.setattr(album_story, "transcribe", lambda db, story: "这张照片摄于春节。")

    with TestClient(app) as c:
        book = c.post(ROOT, headers=auth(owner), json={"title": "春节的故事"}).json()
        base = f"{ROOT}/{book['id']}"
        invitation = c.post(f"{base}/invite", headers=auth(owner), json={"phone": guest.phone}).json()
        assert c.post(f"{ROOT}/join", headers=auth(guest), json=invitation).status_code == 200
        assert c.post(f"{base}/photos", headers=auth(owner), json={"photo_id": photo}).status_code == 204
        path = f"{base}/photos/{photo}/stories"
        assert (
            c.post(path, headers=auth(outsider), files={"file": ("voice.wav", recording(), "audio/wav")}).status_code
            == 404
        )
        assert (
            c.post(path, headers=auth(guest), files={"file": ("bad.wav", b"bad data", "audio/wav")}).status_code == 400
        )
        created = c.post(path, headers=auth(guest), files={"file": ("voice.wav", recording(), "audio/wav")})
        assert created.status_code == 201, created.text
        story = created.json()["id"]
        item = f"{path}/{story}"
        assert c.get(path, headers=auth(owner)).json() == []
        assert c.get(f"{item}/audio", headers=auth(owner)).status_code == 404
        assert c.post(f"{item}/transcribe", headers=auth(owner)).status_code == 404
        assert c.post(f"{item}/transcribe", headers=auth(guest)).json()["text"] == "这张照片摄于春节。"

        text = {"text": "那年春节，我们在家吃团圆饭。<回忆>"}
        assert c.put(item, headers=auth(guest), json=text).status_code == 200
        assert c.get(path, headers=auth(owner)).json()[0]["text"] == text["text"]
        audio = c.get(f"{item}/audio", headers=auth(owner))
        assert audio.status_code == 200 and audio.headers["content-type"] == "audio/mpeg" and audio.content
        assert c.get(f"{item}/audio", headers=auth(outsider)).status_code == 404
        assert (
            c.put(
                f"{base}/memory",
                headers=auth(owner),
                json={
                    "title": "春节回忆",
                    "items": [{"photo_id": photo}],
                },
            ).status_code
            == 204
        )

        without = c.post(f"{base}/share", headers=auth(owner), json={"include_audio": True}).json()["path"]
        assert "<audio" not in c.get(without).text
        assert c.get(f"{without}/audio/{story}").status_code == 404

        approved = {**text, "allow_publish": True}
        assert c.put(item, headers=auth(guest), json=approved).status_code == 200
        default = c.post(f"{base}/share", headers=auth(owner)).json()["path"]
        assert "<audio" not in c.get(default).text

        preview = c.post(f"{base}/share/preview", headers=auth(owner), json={"include_audio": True}).json()
        assert preview["stories"][str(story)] == {"photo_id": photo, "text": text["text"]}
        publish = {"include_audio": True, "preview_hash": preview["preview_hash"]}
        link = c.post(f"{base}/share", headers=auth(owner), json=publish).json()["path"]
        assert "&lt;回忆&gt;" in c.get(link).text and "<audio" in c.get(link).text
        public_audio = f"{link}/audio/{story}"
        assert c.get(public_audio).content == audio.content
        partial = c.get(public_audio, headers={"Range": "bytes=2-13"})
        assert partial.status_code == 206 and partial.content == audio.content[2:14]

        assert c.put(item, headers=auth(guest), json=text).status_code == 200
        assert c.post(f"{base}/share", headers=auth(owner), json=publish).status_code == 409
        assert "<audio" not in c.get(link).text
        assert c.get(public_audio).status_code == 404

        assert c.put(item, headers=auth(guest), json=approved).status_code == 200
        assert c.get(public_audio).status_code == 404
        expired = c.post(f"{base}/share", headers=auth(owner), json={"include_audio": True}).json()["path"]
        with SessionLocal() as db:
            db.get(AlbumCollection, book["id"]).share_expires_at = utcnow() - timedelta(seconds=1)
            db.commit()
        assert c.get(f"{expired}/audio/{story}").status_code == 404
        link = c.post(f"{base}/share", headers=auth(owner), json={"include_audio": True}).json()["path"]
        assert c.delete(f"{base}/share", headers=auth(owner)).status_code == 204
        assert c.get(f"{link}/audio/{story}").status_code == 404
        last = c.post(f"{base}/share", headers=auth(owner), json={"include_audio": True}).json()["path"]
        assert c.delete(item, headers=auth(owner)).status_code == 404
        assert c.delete(item, headers=auth(guest)).status_code == 204
        assert c.get(f"{last}/audio/{story}").status_code == 404
        assert c.get(path, headers=auth(owner)).json() == []
