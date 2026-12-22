"""AI 相册老照片修复、黑白上色（A4-31、A4-32）与按次计费（A4-33）：百炼改图换成假的，核对调了哪个功能、
结果另存为带「AI 生成」标识的新照片、原图不动；每户每月 10 次免费，超出走模拟支付，没做成的不算次数、付的钱退回。

真模型的效果看 `python -m app.services.album fix-samples` 出的 10 + 10 张对比图（要 DASHSCOPE_API_KEY）。"""

import io
from datetime import timedelta

import pytest
from album_kit import add_photo, auth, clear_album, cn, fake_storage, jpeg, make_house  # noqa: F401
from fastapi.testclient import TestClient
from ledger_kit import assert_purchase
from PIL import Image
from sqlalchemy import select

from app.ai import client as ai_client
from app.ai import label
from app.ai.image import ImageResult
from app.db import SessionLocal
from app.main import app
from app.models.album import AlbumFix, AlbumPhoto, AlbumPhotoTag
from app.models.payments import PayOrder
from app.models.storage import StoredFile
from app.rules import album as rules
from app.services import album as svc
from app.services import notify
from app.timeutil import cn_day_start, cn_today, utcnow


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def home(c):
    return make_house("修复测试楼", "1994444")


class FakeBailian:
    """假的百炼改图：记下每次调的功能和参数，回一张指定大小的图；fail=True 时报错。"""

    def __init__(self):
        self.calls: list[tuple[str, dict]] = []
        self.size = (900, 600)
        self.fail = False

    def edit_image(self, http, db, path, prompt, *, function, caller, **kw):
        assert Image.open(path).format == "JPEG" and min(Image.open(path).size) >= rules.FIX_INPUT_MIN
        self.calls.append((function, kw))
        if self.fail:
            raise ai_client.AiError("百炼超时")
        return ImageResult([f"https://e.com/{len(self.calls)}.png"], 0.14)

    def download(self, http, url):
        out = io.BytesIO()
        Image.new("RGB", self.size if url.endswith("1.png") else (1800, 1200), (90, 140, 200)).save(out, "PNG")
        return out.getvalue()


@pytest.fixture
def bailian(monkeypatch, fake_storage):  # noqa: F811
    fake = FakeBailian()
    monkeypatch.setattr(svc.ai_image, "edit_image", fake.edit_image)
    monkeypatch.setattr(svc, "_download", fake.download)
    monkeypatch.setattr(svc, "DASHSCOPE_API_KEY", "test")
    return fake


@pytest.fixture
def photo(home, fake_storage):  # noqa: F811
    clear_album(home["owner"])
    return add_photo(fake_storage, home["owner"], cn(1988, 5, 1), data=jpeg((400, 300)), tags=("合影",))


def fix(c, r, photo_id, kind="restore"):
    return c.post(f"/api/album/photos/{photo_id}/fix", json={"kind": kind}, headers=auth(r))


def test_restore_makes_new_labeled_photo(c, home, photo, bailian, fake_storage):  # noqa: F811
    family = home["family"]
    out = fix(c, family, photo).json()
    assert (out["status"], out["free"], out["pay"]) == ("queued", True, None)
    assert svc.media_pending() == 1
    # 修复是「按描述修改」；结果短边 600 < 1200，再高清放大 2 倍
    assert [f for f, _ in bailian.calls] == ["description_edit", "super_resolution"]
    assert bailian.calls[1][1]["upscale_factor"] == 2
    done = c.get(f"/api/album/fixes/{out['id']}", headers=auth(family)).json()
    assert done["status"] == "done" and done["source"]["id"] == photo and done["result"]["url"]
    with SessionLocal() as db:
        new = db.get(AlbumPhoto, done["result"]["id"])
        old = db.get(AlbumPhoto, photo)
        assert (new.source_photo_id, new.fix_kind, new.taken_at, new.sort_at) == (
            photo,
            "restore",
            old.taken_at,
            old.sort_at,
        )
        assert new.uploader_id == family.id and (new.width, new.height) == (1800, 1200)
        assert db.scalars(select(AlbumPhotoTag.tag).where(AlbumPhotoTag.photo_id == new.id)).all() == ["合影"]
        data = fake_storage.files[db.get(StoredFile, new.file_id).key]
        assert label.read_aigc(data)["ProduceID"] == f"hys-album-fix-{out['id']}"  # 文件里的隐式标识
        assert fake_storage.files[db.get(StoredFile, old.file_id).key] == jpeg((400, 300))  # 原图没动
        assert notify.sent_to(db, "album", resident_id=family.id)[-1].title == "老照片修好了"
    # 大图接口：原照片带修复出来的，新照片指回原照片
    assert c.get(f"/api/album/photos/{photo}", headers=auth(family)).json()["derived"][0]["kind"] == "restore"
    assert c.get(f"/api/album/photos/{new.id}", headers=auth(family)).json()["source"]["id"] == photo


def test_colorize_and_no_upscale_when_big(c, home, photo, bailian):
    bailian.size = (1600, 1200)
    out = fix(c, home["owner"], photo, "colorize").json()
    svc.media_pending()
    assert [f for f, _ in bailian.calls] == ["colorization"]
    assert c.get(f"/api/album/fixes/{out['id']}", headers=auth(home["owner"])).json()["kind_name"] == "黑白上色"
    bailian.calls.clear()
    bailian.size = (1600, 1200)
    fix(c, home["owner"], photo, "restore")
    svc.media_pending()
    assert [f for f, _ in bailian.calls] == ["description_edit"]  # 修好的已经够大，不再放大


def test_bad_requests(c, home, photo, bailian):
    assert fix(c, home["owner"], photo, "animate").status_code == 400
    assert fix(c, home["other"], photo).status_code == 404  # 别户的照片
    fix(c, home["owner"], photo)
    r = fix(c, home["owner"], photo)  # 同一张同一种正在排队
    assert r.status_code == 409 and "正在老照片修复" in r.json()["detail"]
    assert c.get(f"/api/album/fixes/{999999}", headers=auth(home["owner"])).status_code == 404


def test_fix_input_size():
    big = svc.fix_input(jpeg((5000, 3000)), _tmp("big.jpg"))
    small = svc.fix_input(jpeg((300, 200)), _tmp("small.jpg"))
    assert max(Image.open(big).size) == 4096
    assert min(Image.open(small).size) == 512


def _tmp(name: str):
    import tempfile
    from pathlib import Path

    return Path(tempfile.mkdtemp()) / name


def test_failure_not_counted_and_notified(c, home, photo, bailian):
    bailian.fail = True
    out = fix(c, home["owner"], photo).json()
    svc.media_pending()
    data = c.get(f"/api/album/fixes/{out['id']}", headers=auth(home["owner"])).json()
    assert data["status"] == "failed" and "百炼超时" in data["error"]
    assert c.get("/api/album/fix/quota", headers=auth(home["owner"])).json()["used"] == 0
    with SessionLocal() as db:
        assert notify.sent_to(db, "album", resident_id=home["owner"].id)[-1].title == "老照片修复没做成"


def test_source_deleted_while_queued(c, home, photo, bailian):
    out = fix(c, home["owner"], photo).json()
    c.delete(f"/api/album/photos/{photo}", headers=auth(home["owner"]))
    svc.media_pending()
    data = c.get(f"/api/album/fixes/{out['id']}", headers=auth(home["owner"])).json()
    assert data["status"] == "failed" and data["error"] == "原照片已经删了" and bailian.calls == []


def test_no_key_fails_clearly(c, home, photo, bailian, monkeypatch):
    monkeypatch.setattr(svc, "DASHSCOPE_API_KEY", "")
    out = fix(c, home["owner"], photo).json()
    svc.media_pending()
    assert "DASHSCOPE_API_KEY" in c.get(f"/api/album/fixes/{out['id']}", headers=auth(home["owner"])).json()["error"]


# ---- 按次计费（A4-33） ----


def fill_quota(album_id: int, photo_id: int, n: int, when=None) -> None:
    with SessionLocal() as db:
        for _ in range(n):
            db.add(
                AlbumFix(
                    album_id=album_id,
                    photo_id=photo_id,
                    kind="colorize",
                    resident_id=0,
                    status="done",
                    free=True,
                    created_at=when or utcnow(),
                )
            )
        db.commit()


def album_of(r):
    from album_kit import album_id

    return album_id(r)


def test_quota_counts_month_and_household(c, home, photo):
    aid = album_of(home["owner"])
    last_month = cn_day_start(cn_today().replace(day=1)) - timedelta(hours=1)
    fill_quota(aid, photo, 4, last_month)  # 上个月的不算
    fill_quota(aid, photo, 3)
    q = c.get("/api/album/fix/quota", headers=auth(home["family"])).json()  # 同户成员共用
    assert (q["used"], q["left"], q["limit"], q["price_fen"]) == (3, 7, 10, 100)
    assert c.get("/api/album/fix/quota", headers=auth(home["other"])).json()["used"] == 0  # 别户不算


def test_pay_after_free_used_up(c, home, photo, bailian):
    owner = home["owner"]
    fill_quota(album_of(owner), photo, rules.FIX_MONTHLY_FREE)
    out = fix(c, owner, photo).json()
    assert out["status"] == "unpaid" and out["free"] is False
    pay = out["pay"]
    assert (pay["amount_fen"], pay["biz"], pay["status"]) == (100, "album_fix", "unpaid")
    assert svc.media_pending() == 0  # 没付钱不做
    paid = c.post(pay["prepay"]["mock_pay"], headers=auth(owner)).json()
    assert paid["status"] == "paid"
    assert c.get(f"/api/album/fixes/{out['id']}", headers=auth(owner)).json()["status"] == "queued"
    assert svc.media_pending() == 1
    data = c.get(f"/api/album/fixes/{out['id']}", headers=auth(owner)).json()
    assert data["status"] == "done" and data["pay"]["status"] == "paid"


def test_paid_failure_refunded(c, home, photo, bailian):
    owner = home["owner"]
    fill_quota(album_of(owner), photo, rules.FIX_MONTHLY_FREE)
    out = fix(c, owner, photo).json()
    c.post(out["pay"]["prepay"]["mock_pay"], headers=auth(owner))
    bailian.fail = True
    svc.media_pending()
    data = c.get(f"/api/album/fixes/{out['id']}", headers=auth(owner)).json()
    assert data["status"] == "failed" and data["pay"]["status"] == "refunded"
    assert_purchase(c, auth(owner), out["pay"]["no"], biz="album_fix", paid_fen=100, refunded_fen=100)
    with SessionLocal() as db:
        assert "已原路退回" in notify.sent_to(db, "album", resident_id=owner.id)[-1].body


def test_unpaid_closes_after_30_minutes(c, home, photo):
    owner = home["owner"]
    fill_quota(album_of(owner), photo, rules.FIX_MONTHLY_FREE)
    out = fix(c, owner, photo).json()
    with SessionLocal() as db:
        order = db.scalars(select(PayOrder).where(PayOrder.no == out["pay"]["no"])).one()
        order.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    data = c.get(f"/api/album/fixes/{out['id']}", headers=auth(owner)).json()
    assert data["status"] == "closed" and data["pay"]["status"] == "closed"


@pytest.mark.parametrize("failed", [False, True])
def test_points_after_free_used(c, home, photo, bailian, failed):
    owner = home["family" if failed else "owner"]
    fill_quota(album_of(owner), photo, rules.FIX_MONTHLY_FREE)
    h = auth(owner)
    body = {"kind": "restore", "points": True}
    path = f"/api/album/photos/{photo}/fix"
    assert c.post(path, json=body, headers=h).status_code == 428
    result = c.post(path, json=body, headers={**h, "X-Points-Quote": "restore:100", "X-Points-Key": "a" * 32}).json()
    assert not result["pay"] and result["status"] == "queued"
    assert c.get("/api/resident/points", headers=h).json()["entries"][0]["kind"] == "hold"
    bailian.fail = failed
    assert svc.media_pending() == 1
    wallet = c.get("/api/resident/points", headers=h).json()
    assert wallet["balance"] == (100 if failed else 0)
    assert wallet["entries"][0]["kind"] == ("released" if failed else "consume")
