"""AI 相册回忆视频（A5-31）、视频异步任务（A5-32）、视频分享（A5-33）：挑照片、校验、排队；真用 ffmpeg 合成
（测试里画面缩小、帧率调低，时长照样 60 秒），做好发站内信；分享链接 7 天有效，过期、取消后打不开。"""

import io
import subprocess
from datetime import timedelta

import pytest
from album_kit import add_photo, album_id, auth, clear_album, cn, fake_storage, jpeg, make_house  # noqa: F401
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.ai import label
from app.db import SessionLocal
from app.main import app
from app.models.album import AlbumPhoto, AlbumVideo
from app.rules import album as rules
from app.services import album as svc
from app.services import notify
from app.timeutil import utcnow

COLORS = [(200, 80, 60), (60, 140, 200), (90, 180, 90), (220, 200, 80), (160, 90, 200), (240, 150, 60), (80, 80, 80)]


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def home(c):
    return make_house("视频测试楼", "1996666")


@pytest.fixture
def year(home, fake_storage):  # noqa: F811
    """2025 年 1～7 月每月一张（2 月三张，有一张修复过），2024 年一张。"""
    owner = home["owner"]
    clear_album(owner)
    ids = [
        add_photo(
            fake_storage, owner, cn(2025, m, 10), data=jpeg((480, 320), COLORS[m - 1]), tags=("聚餐",) if m == 2 else ()
        )
        for m in range(1, 8)
    ]
    extra = [add_photo(fake_storage, owner, cn(2025, 2, d)) for d in (11, 12)]
    old = add_photo(fake_storage, owner, cn(2024, 6, 1))
    fixed = add_photo(fake_storage, owner, cn(2025, 2, 10))
    with SessionLocal() as db:
        db.get(AlbumPhoto, fixed).source_photo_id = ids[1]  # 2 月那张修复后的版本
        db.commit()
    return {"months": ids, "extra": extra, "old": old, "fixed": fixed}


def new_video(c, r, photo_ids, **kw):
    body = {"year": 2025, "title": "2025 我们家", "music": "warm", "photo_ids": photo_ids, **kw}
    return c.post("/api/album/videos", json=body, headers=auth(r))


def test_options_and_pick(c, home, year):
    opts = c.get("/api/album/videos/options", headers=auth(home["family"])).json()
    assert opts["years"] == [{"year": 2025, "photos": 10}, {"year": 2024, "photos": 1}]
    assert [m["name"] for m in opts["music"]] == ["温暖", "轻快", "怀旧", "喜庆", "安静"]
    assert (opts["photos_min"], opts["photos_max"], opts["seconds"]) == (6, 20, 60)
    picked = [p["id"] for p in c.get("/api/album/videos/pick?year=2025", headers=auth(home["owner"])).json()["items"]]
    # 修复过的用修复后的那张，原图不要；按时间排
    assert year["fixed"] in picked and year["months"][1] not in picked and len(picked) == 9


def test_pick_spreads_months(home, year):
    with SessionLocal() as db:
        album = db.get(svc.Album, album_id(home["owner"]))
        picked = svc.pick_photos(db, album, 2025, limit=7)
    # 每个月轮着挑：只要 7 张时正好 1～7 月各一张
    months = sorted(p.sort_at.month for p in picked)
    assert months == [1, 2, 3, 4, 5, 6, 7]


def test_create_validation(c, home, year):
    owner, ok = home["owner"], year["months"][:6]
    assert new_video(c, owner, ok[:5]).status_code == 400  # 不到 6 张
    assert new_video(c, owner, ok, title="").status_code == 400
    assert new_video(c, owner, ok, title="很" * 17).status_code == 400
    assert new_video(c, owner, ok, music="摇滚").status_code == 400
    r = new_video(c, owner, [*ok[:5], year["old"]])  # 有一张不是 2025 年的
    assert r.status_code == 400 and "不是 2025 年" in r.json()["detail"]
    assert new_video(c, home["other"], ok).status_code == 400  # 别户的照片
    assert new_video(c, owner, ok).status_code == 201
    r = new_video(c, home["family"], ok)  # 一户同时只排一段
    assert r.status_code == 409


def test_render_notify_and_share(c, home, year, fake_storage, monkeypatch):  # noqa: F811
    owner, family = home["owner"], home["family"]
    out = new_video(c, family, year["months"]).json()
    assert out["status"] == "queued" and out["ahead"] == 0 and len(out["photos"]) == 7
    # 测试里画面缩小、帧率调低，合成一样走 ffmpeg
    real = svc.run_video
    monkeypatch.setattr(svc, "run_video", lambda db, v: real(db, v, size=(320, 180), fps=4))
    assert svc.media_pending() == 1
    data = c.get(f"/api/album/videos/{out['id']}", headers=auth(owner)).json()
    assert data["status"] == "done" and data["url"] and data["cover"]
    assert abs(data["seconds"] - 60) < 0.5 and data["can_delete"] is True
    with SessionLocal() as db:
        video = db.get(AlbumVideo, out["id"])
        mp4 = fake_storage.files[video.file_key]
        assert Image.open(io.BytesIO(fake_storage.files[video.cover_key])).size == (320, 180)
        msg = notify.sent_to(db, "album", resident_id=family.id)[-1]
        assert (msg.title, msg.link, msg.channel) == ("回忆视频做好了", f"/s/album/videos/{out['id']}", "app")
    probe = subprocess.run(
        [label.ffmpeg(), "-hide_banner", "-i", "pipe:0"], input=mp4, capture_output=True, check=False
    )
    info = probe.stderr.decode()
    assert "Video: h264" in info and "Audio: aac" in info and "320x180" in info

    # 分享（A5-33）：7 天有效，不用登录能看
    share = c.post(f"/api/album/videos/{out['id']}/share", headers=auth(owner)).json()
    assert share["expired"] is False and share["path"].startswith("/api/album/share/")
    page = c.get(share["path"])
    assert page.status_code == 200 and "<video" in page.text and "2025 我们家" in page.text
    assert c.post(f"/api/album/videos/{out['id']}/share", headers=auth(owner)).json()["token"] == share["token"]
    with SessionLocal() as db:
        video = db.get(AlbumVideo, out["id"])
        assert timedelta(days=6, hours=23) < video.share_expires_at - utcnow() <= timedelta(days=7)
        video.share_expires_at = utcnow() - timedelta(seconds=1)  # 过期
        db.commit()
    gone = c.get(share["path"])
    assert gone.status_code == 410 and "过期" in gone.text
    assert c.get(f"/api/album/videos/{out['id']}", headers=auth(owner)).json()["share"]["expired"] is True
    again = c.post(f"/api/album/videos/{out['id']}/share", headers=auth(owner)).json()
    assert again["token"] != share["token"] and again["expired"] is False  # 过期后再分享换新链接
    assert c.delete(f"/api/album/videos/{out['id']}/share", headers=auth(owner)).status_code == 200
    assert c.get(again["path"]).status_code == 410
    assert c.get("/api/album/share/nope").status_code == 410

    # 删视频：家属做的，户主能删；文件跟着删
    assert c.delete(f"/api/album/videos/{out['id']}", headers=auth(owner)).status_code == 200
    assert video.file_key not in fake_storage.files
    assert c.get("/api/album/videos", headers=auth(owner)).json()["items"] == []


def test_queue_and_failures(c, home, year, monkeypatch):
    owner = home["owner"]
    first = new_video(c, owner, year["months"][:6]).json()
    with SessionLocal() as db:
        db.get(AlbumVideo, first["id"]).status = "running"  # 上次做到一半服务重启
        db.add(
            AlbumVideo(
                album_id=db.get(AlbumVideo, first["id"]).album_id,
                resident_id=owner.id,
                resident_name=owner.name,
                title="第二段",
                year=2025,
                music="calm",
                photo_ids=year["months"][:6],
                status="queued",
            )
        )
        db.commit()
        second = db.scalars(select(AlbumVideo).where(AlbumVideo.title == "第二段")).one()
    assert c.get(f"/api/album/videos/{second.id}", headers=auth(owner)).json()["ahead"] == 1
    # 排着队时照片被删得只剩 5 张：做不成，发消息
    for pid in year["months"][:2]:
        c.delete(f"/api/album/photos/{pid}", headers=auth(owner))
    assert svc.media_pending() == 1
    with SessionLocal() as db:
        assert db.get(AlbumVideo, first["id"]).error == "处理中途服务重启，没做完"
        failed = db.get(AlbumVideo, second.id)
        assert failed.status == "failed" and "不到 6 张" in failed.error
        assert notify.sent_to(db, "album", resident_id=owner.id)[-1].title == "回忆视频没做成"
    # 做失败的、别人做的视频，家属删不了别人的
    r = c.delete(f"/api/album/videos/{second.id}", headers=auth(home["family"]))
    assert r.status_code == 403


def test_synth_music():
    for key in rules.MUSIC:
        wave = svc.synth_music(key, 6, rate=8000)
        assert wave.shape == (48000, 2)
        assert 0.5 < abs(wave).max() <= 0.81 and abs(wave[-10:]).max() < 0.02  # 归一、结尾淡出


def test_render_video_small(tmp_path):
    slides = [svc.Slide(Image.new("RGB", (300, 200), col), f"2025年{i + 1}月") for i, col in enumerate(COLORS[:6])]
    out = tmp_path / "v.mp4"
    cover = svc.render_video(slides, "标题", "副标题", "festive", out, size=(160, 90), fps=2, seconds=12)
    assert abs(svc.video_duration(out) - 12) < 0.5
    assert Image.open(io.BytesIO(cover)).size == (160, 90)
