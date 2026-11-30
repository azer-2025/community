from datetime import timedelta

from album_kit import add_photo, auth, cn, fake_storage, jpeg, make_house  # noqa: F401
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.album_collection import AlbumCollection
from app.timeutil import utcnow

ROOT = "/api/album/collections"


def test_cross_household_memory_workflow(fake_storage):  # noqa: F811
    home = make_house("共享相册测试楼", "1370021")
    owner, guest, outsider = (home[key] for key in ("owner", "other", "family"))
    original = add_photo(fake_storage, owner, cn(2024, 2, 10), tags=("聚餐",))
    duplicate = add_photo(fake_storage, owner, cn(2024, 2, 12))
    guest_photo = add_photo(fake_storage, guest, cn(2024, 2, 14), data=jpeg(color=(40, 90, 100)))
    outsider_photo = add_photo(fake_storage, outsider, cn(2024, 2, 14))

    with TestClient(app) as c:
        created = c.post(ROOT, headers=auth(owner), json={"title": "爸妈的老照片"})
        assert created.status_code == 200, created.text
        book_id = created.json()["id"]
        path = f"{ROOT}/{book_id}"
        assert c.get(path, headers=auth(guest)).status_code == 404
        invite = c.post(f"{path}/invite", headers=auth(owner), json={"phone": guest.phone}).json()
        assert c.post(f"{ROOT}/join", headers=auth(outsider), json=invite).status_code == 404
        assert c.post(f"{ROOT}/join", headers=auth(guest), json=invite).status_code == 200
        assert c.post(f"{ROOT}/join", headers=auth(guest), json=invite).status_code == 404
        assert book_id in {book["id"] for book in c.get(ROOT, headers=auth(guest)).json()}
        assert c.post(f"{path}/photos", headers=auth(owner), json={"photo_id": outsider_photo}).status_code == 403

        assert c.post(f"{path}/photos", headers=auth(owner), json={"photo_id": original}).status_code == 204
        assert c.post(f"{path}/photos", headers=auth(owner), json={"photo_id": duplicate}).status_code == 409
        assert (
            c.post(
                f"{path}/photos", headers=auth(owner), json={"photo_id": duplicate, "allow_duplicate": True}
            ).status_code
            == 204
        )
        assert c.post(f"{path}/photos", headers=auth(guest), json={"photo_id": guest_photo}).status_code == 204
        assert c.get(f"{path}/photos/{guest_photo}/image", headers=auth(owner)).status_code == 200
        assert c.get(f"{path}/photos/{guest_photo}/image", headers=auth(outsider)).status_code == 404
        assert c.get(f"/api/album/photos/{guest_photo}", headers=auth(owner)).status_code == 404

        assert (
            c.patch(
                f"{path}/photos/{original}",
                headers=auth(owner),
                json={"people": "爸爸、妈妈", "caption": "春节聚餐"},
            ).status_code
            == 204
        )
        search = c.post(f"{path}/search", headers=auth(guest), json={"query": "2024年春节爸爸的照片"}).json()
        assert search["ids"] == [original]
        assert search["people"] == ["爸爸"]
        draft = c.get(f"{path}/memory/suggest", headers=auth(owner)).json()
        assert [item["photo_id"] for item in draft["items"]] == [original, guest_photo]
        assert c.put(f"{path}/memory", headers=auth(owner), json=draft).status_code == 204
        assert c.post(f"{path}/share", headers=auth(owner)).status_code == 403

        draft["title"] = "春节 <团聚>"
        draft["items"] = [{"photo_id": original, "caption": "<家人的照片>"}]
        assert c.put(f"{path}/memory", headers=auth(owner), json=draft).status_code == 204
        link = c.post(f"{path}/share", headers=auth(owner)).json()["path"]
        page = c.get(link)
        assert page.status_code == 200 and "&lt;团聚&gt;" in page.text and "&lt;家人的照片&gt;" in page.text
        asset = f"{link}/image/{original}"
        assert c.get(asset).status_code == 200
        assert c.get(f"{link}/image/{guest_photo}").status_code == 404
        assert c.delete(f"{path}/share", headers=auth(owner)).status_code == 204
        assert c.get(link).status_code == c.get(asset).status_code == 404

        expired = c.post(f"{path}/share", headers=auth(owner)).json()["path"]
        with SessionLocal() as db:
            db.get(AlbumCollection, book_id).share_expires_at = utcnow() - timedelta(seconds=1)
            db.commit()
        assert c.get(expired).status_code == 404
        assert c.delete(f"{path}/members/{guest.id}", headers=auth(owner)).status_code == 204
        assert c.get(path, headers=auth(guest)).status_code == 404
        assert c.get(f"{path}/photos/{guest_photo}/image", headers=auth(guest)).status_code == 404
        assert c.delete(f"{path}/photos/{guest_photo}", headers=auth(guest)).status_code == 204
