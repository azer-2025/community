from io import BytesIO

from album_kit import add_photo, auth, cn, fake_storage, make_house  # noqa: F401
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.main import app

ROOT = "/api/album/collections"


def _photo_bytes(size: int, quality: int, *, vertical: bool = False) -> bytes:
    image = Image.new("RGB", (size, size), "#db8d47")
    draw = ImageDraw.Draw(image)
    rectangle = (size // 7, size // 4, size // 2, size * 3 // 4)
    if vertical:
        rectangle = (size // 2, size // 8, size * 6 // 7, size // 2)
    draw.rectangle(rectangle, fill="#2d393f")
    draw.ellipse((size // 17, size // 17, size // 4, size // 5), fill="#faf3ee")
    output = BytesIO()
    image.save(output, "JPEG", quality=quality)
    return output.getvalue()


def test_campaign_contributions_grouping_and_share_preview(fake_storage):  # noqa: F811
    family = make_house("共同回忆册测试楼", "1370024")
    owner, guest, outsider = (family[key] for key in ("owner", "other", "family"))
    day = cn(2025, 1, 29)
    primary = add_photo(fake_storage, owner, day, data=_photo_bytes(640, 92))
    similar = add_photo(fake_storage, guest, day, data=_photo_bytes(320, 80))
    unapproved = add_photo(fake_storage, guest, day, data=_photo_bytes(320, 80, vertical=True))

    with TestClient(app) as c:
        book = c.post(ROOT, headers=auth(owner), json={"title": "家庭相册"}).json()
        path = f"{ROOT}/{book['id']}"
        token = c.post(f"{path}/invite", headers=auth(owner), json={"phone": guest.phone}).json()
        assert c.post(f"{ROOT}/join", headers=auth(guest), json=token).status_code == 200
        assert c.post(f"{path}/campaign", headers=auth(guest), json={"title": "无权征集"}).status_code == 404
        event = c.post(f"{path}/campaign", headers=auth(owner), json={"title": "一起过春节"}).json()
        assert event["open"]
        assert c.post(f"{path}/campaign", headers=auth(owner), json={"title": "重复开启"}).status_code == 409
        assert (
            c.post(
                f"{path}/photos", headers=auth(guest), json={"photo_id": similar, "campaign_id": "invalid"}
            ).status_code
            == 409
        )
        for resident, photo_id, allow in ((owner, primary, False), (guest, similar, True), (guest, unapproved, False)):
            reply = c.post(
                f"{path}/photos",
                headers=auth(resident),
                json={
                    "photo_id": photo_id,
                    "campaign_id": event["id"],
                    "allow_publish": allow,
                },
            )
            assert reply.status_code == 204, reply.text
        assert (
            c.patch(f"{path}/photos/{similar}", headers=auth(guest), json={"caption": "家人补写的春节说明"}).status_code
            == 204
        )

        record = c.get(path, headers=auth(owner)).json()["campaign"]
        assert sorted(sorted(member["photos"]) for member in record["contributors"]) == [
            [primary],
            [similar, unapproved],
        ]
        assert c.get(path, headers=auth(outsider)).status_code == 404
        assert c.delete(f"{path}/campaign", headers=auth(owner)).status_code == 204
        assert (
            c.post(
                f"{path}/photos", headers=auth(guest), json={"photo_id": similar, "campaign_id": event["id"]}
            ).status_code
            == 409
        )
        draft = c.get(f"{path}/memory/suggest", params={"campaign_id": event["id"]}, headers=auth(owner)).json()
        assert draft["title"] == "一起过春节 · 回忆"
        assert len(draft["items"]) == 2
        assert any({primary, similar} == set(group) for group in draft["groups"])

        draft["items"] = [
            {"photo_id": similar, "caption": "家人补写的春节说明"},
            {"photo_id": primary, "caption": "主图"},
            {"photo_id": unapproved, "caption": "待授权"},
        ]
        assert c.put(f"{path}/memory", headers=auth(owner), json=draft).status_code == 204
        denied = c.post(f"{path}/share/preview", headers=auth(guest), json={})
        assert denied.status_code == 404
        blocked = c.post(f"{path}/share/preview", headers=auth(owner), json={}).json()
        assert blocked["blocked"] == [unapproved]
        assert (
            c.post(f"{path}/share", headers=auth(owner), json={"preview_hash": blocked["preview_hash"]}).status_code
            == 403
        )

        draft["items"].pop()
        assert c.put(f"{path}/memory", headers=auth(owner), json=draft).status_code == 204
        first = c.post(f"{path}/share/preview", headers=auth(owner), json={}).json()
        draft["items"].reverse()
        assert c.put(f"{path}/memory", headers=auth(owner), json=draft).status_code == 204
        assert (
            c.post(f"{path}/share", headers=auth(owner), json={"preview_hash": first["preview_hash"]}).status_code
            == 409
        )
        latest = c.post(f"{path}/share/preview", headers=auth(owner), json={}).json()
        assert latest["items"] == draft["items"]
        published = c.post(f"{path}/share", headers=auth(owner), json={"preview_hash": latest["preview_hash"]}).json()
        html = c.get(published["path"]).text
        assert html.index("主图") < html.index("家人补写的春节说明")
        assert "待授权" not in html
