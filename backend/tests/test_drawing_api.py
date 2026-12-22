"""AI 绘画居民端接口（B2-43～B2-47）：头像、贺卡、排队与进度、同户每月免费次数。

百炼用 httpx.MockTransport 模拟，对象存储换成内存里的字典（连真存储的直传测试在 tests/test_storage.py、test_album.py），
不连外网、不花钱。
"""

import io
from datetime import date, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.ai import client, label
from app.db import SessionLocal
from app.main import app
from app.models.ai import AiCall
from app.models.drawing import DrawingWork
from app.models.houses import Building, House, Resident
from app.models.storage import StoredFile
from app.routers import drawing as router
from app.rules.drawing import GREETING_MAX, MONTHLY_FREE
from app.security import create_resident_token
from app.services import drawing
from app.storage import client as storage
from app.timeutil import cn_day_start, cn_today, utcnow


def jpeg(size=(400, 500)) -> bytes:
    """居民上传的照片：一张真能打开的 JPEG（开画前要过识图审核，B4-65）。"""
    out = io.BytesIO()
    Image.new("RGB", size, (90, 140, 200)).save(out, "JPEG")
    return out.getvalue()


JPEG = jpeg()


def png(size=(600, 1000)) -> bytes:
    """万相出的结果图：一张真能打开的 PNG（中台要转成 WebP）。"""
    out = io.BytesIO()
    Image.new("RGB", size, (200, 120, 80)).save(out, "PNG")
    return out.getvalue()


PNG = png()
SUBMIT = "POST dashscope.test/api/v1/services/aigc/image-generation/generation"
TASK = "GET dashscope.test/api/v1/tasks/t-1"
RESULT = "GET oss.test/result.png"
VISION = "POST dashscope.test/compatible-mode/v1/chat/completions"  # 识图审核（B4-65）


def seen(answer: str = "能用") -> dict:
    """识图模型的回答。"""
    return {"choices": [{"message": {"content": answer}}], "usage": {"prompt_tokens": 800, "completion_tokens": 6}}


FILES: dict[str, bytes] = {}  # 假的对象存储：key → 内容


def task(status="SUCCEEDED"):
    if status == "SUCCEEDED":
        output = {"task_status": status, "results": [{"url": "https://oss.test/result.png"}]}
    else:
        output = {"task_status": status, "code": "InvalidParameter", "message": "no face"}
    return {"output": output, "usage": {"image_count": 1}}


class Fake:
    """按「方法 主机路径」返回预设响应；值是列表的按调用次数依次返回，异常就抛出。"""

    def __init__(self, routes):
        self.routes = routes

    def __call__(self, request: httpx.Request) -> httpx.Response:
        handler = self.routes[f"{request.method} {request.url.host}{request.url.path}"]
        if isinstance(handler, list):
            handler = handler.pop(0)
        if isinstance(handler, Exception):
            raise handler
        if isinstance(handler, bytes):
            return httpx.Response(200, content=handler)
        return handler if isinstance(handler, httpx.Response) else httpx.Response(200, json=handler)


@pytest.fixture
def bailian(monkeypatch):
    """百炼：默认一张图画成功。测试里改 routes 模拟失败。"""
    routes = {SUBMIT: {"output": {"task_id": "t-1"}}, TASK: task(), RESULT: PNG, VISION: seen()}
    monkeypatch.setattr(client, "DASHSCOPE_API_KEY", "test-key")
    monkeypatch.setattr(client, "DASHSCOPE_BASE_URL", "https://dashscope.test")
    monkeypatch.setattr(client, "sleep", lambda seconds: None)
    monkeypatch.setattr(client, "new_http", lambda: httpx.Client(transport=httpx.MockTransport(Fake(routes))))
    monkeypatch.setattr(router, "DASHSCOPE_API_KEY", "test-key")
    return routes


@pytest.fixture
def store(monkeypatch):
    """对象存储换成字典：直传表单、传完核对、删除、绘画自己的读写和临时链接（mem://<key>）。"""
    files = FILES
    files.clear()
    monkeypatch.setattr(
        storage, "presign_upload", lambda bucket, key, ct, size: {"url": "mem://", "fields": {"key": key}}
    )
    monkeypatch.setattr(
        storage,
        "inspect",
        lambda bucket, key: storage.Stored(len(files[key]), "image/jpeg", files[key][:16]) if key in files else None,
    )
    monkeypatch.setattr(storage, "delete", lambda bucket, key: files.pop(key, None))
    monkeypatch.setattr(drawing, "put_bytes", lambda key, data, content_type: files.__setitem__(key, data))
    monkeypatch.setattr(drawing, "read_bytes", lambda key: files[key])
    monkeypatch.setattr(drawing, "link", lambda key: f"mem://{key}")
    return files


@pytest.fixture
def kicks(monkeypatch):
    """不起后台线程：测试里自己调 draw_all()。返回被叫醒的次数。"""
    count = []
    monkeypatch.setattr(drawing, "kick", lambda: count.append(1))
    return count


@pytest.fixture
def clean():
    with SessionLocal() as db:
        db.query(DrawingWork).delete()
        db.commit()
    yield
    # 冲印到驿站时登记进快递驿站的包裹（B4-64）：测完删掉，不影响快递驿站测试按演示数据数件数
    from app.models.parcels import Parcel

    with SessionLocal() as db:
        db.query(Parcel).filter(Parcel.tracking_no.like("HYSPRINT%") | (Parcel.tracking_no == "YT9988776655")).delete(
            synchronize_session=False
        )
        db.commit()


@pytest.fixture
def c(bailian, store, kicks, clean):
    with TestClient(app) as client_:
        yield client_


@pytest.fixture
def c_thread(bailian, store, clean):
    """不换掉 kick：提交后真起后台线程画。"""
    with TestClient(app) as client_:
        yield client_


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    """两套房：A 房有业主、家属、租户、还没绑定的人；B 房一位业主。"""
    with TestClient(app), SessionLocal() as db:  # 先启动一次，演示数据灌好再加
        building = Building(name="绘画测试楼")
        db.add(building)
        db.flush()
        house_a = House(building=building, unit="1", room="0101")
        house_b = House(building=building, unit="1", room="0102")
        db.add_all([house_a, house_b])
        db.flush()
        rows = {
            "owner": Resident(house=house_a, name="绘画业主", phone="19922220001", relation="业主", activated=True),
            "family": Resident(house=house_a, name="绘画家属", phone="19922220002", relation="家属", activated=True),
            "tenant": Resident(house=house_a, name="绘画租户", phone="19922220003", relation="租户", activated=True),
            "unbound": Resident(house=house_a, name="绘画未绑", phone="19922220004", relation="家属", activated=False),
            "other": Resident(house=house_b, name="别户业主", phone="19922220005", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def upload(c, who, photo=JPEG, content_type="image/jpeg"):
    """申请直传 → 「浏览器」把文件放进存储 → 返回文件编号；申请被拒时返回响应。"""
    r = c.post(
        "/api/drawing/uploads",
        json={"filename": "我.jpg", "content_type": content_type, "size": len(photo)},
        headers=auth(who),
    )
    if r.status_code != 200:
        return r
    FILES[r.json()["fields"]["key"]] = photo
    return r.json()["id"]


def submit(c, who, kind="avatar", style="cartoon3d", photo=JPEG, text=""):
    file_id = upload(c, who, photo)
    assert isinstance(file_id, int), file_id.text
    body = {"kind": kind, "style": style, "text": text, "file_id": file_id}
    return c.post("/api/drawing/works", json=body, headers=auth(who))


def get(c, who, work_id):
    return c.get(f"/api/drawing/works/{work_id}", headers=auth(who))


def add_works(who: Resident, n: int, status="done", created_at=None) -> None:
    with SessionLocal() as db:
        for _ in range(n):
            db.add(
                DrawingWork(
                    house_id=who.house_id,
                    resident_id=who.id,
                    kind="avatar",
                    style="cartoon3d",
                    status=status,
                    created_at=created_at or utcnow(),
                )
            )
        db.commit()


# ---- 头像：提交、排队、画好（B2-43、B2-44） ----


def test_meta(c, people):
    body = c.get("/api/drawing/meta", headers=auth(people["owner"])).json()
    assert [s["key"] for s in body["styles"]] == ["cartoon3d", "watercolor", "guochao", "clay", "badge"], (
        "B3-37 加 2 种"
    )
    assert [t["name"] for t in body["templates"]] == ["春节", "元旦", "生日"]
    assert all(len(t["greetings"]) == 3 for t in body["templates"])
    quota = body["quota"]
    assert (quota["used"], quota["limit"], quota["left"]) == (0, MONTHLY_FREE, MONTHLY_FREE)
    assert quota["resets_on"] == drawing.next_month(cn_today()).isoformat()
    assert body["kinds"]["avatar"] == {"name": "卡通头像", "cost": 1, "open": True}
    assert body["kinds"]["animate"] == {"name": "画作变动画", "cost": 2, "open": True}
    assert [m["key"] for m in body["motions"]] == ["alive", "breeze", "magic"]


def test_avatar_queued_then_done(c, people, kicks):
    me = people["owner"]
    r = submit(c, me)
    assert r.status_code == 200, r.text
    work = r.json()
    assert work["status"] == "queued" and work["status_name"] == "排队中"
    assert work["ahead"] == 0 and work["wait_seconds"] == drawing.SECONDS_PER_WORK
    assert work["photo"].startswith("mem://") and work["images"] == []
    assert work["quota"]["used"] == 1, "排队中的先算上"
    assert kicks, "提交后要叫醒后台线程"

    assert drawing.draw_all() == 1
    done = get(c, me, work["id"]).json()
    assert done["status"] == "done" and done["done_at"]
    assert "ahead" not in done
    (url,) = done["images"]
    (thumb_url,) = done["thumbs"]
    full = Image.open(io.BytesIO(FILES[url.removeprefix("mem://")]))
    thumb = Image.open(io.BytesIO(FILES[thumb_url.removeprefix("mem://")]))
    assert (full.format, full.size) == ("WEBP", (600, 1000)), "原尺寸转成 WebP"
    assert (thumb.format, thumb.size) == ("WEBP", (288, drawing.THUMB_SIDE)), "缩略图长边 480、比例不变"
    with SessionLocal() as db:
        saved = db.get(DrawingWork, work["id"])
        photo, result = db.get(StoredFile, saved.source_file_id), db.get(StoredFile, saved.result_file_ids[0])
        assert (photo.service, photo.status, photo.uploader) == ("drawing", "done", f"resident:{me.id}")
        assert (result.service, result.content_type, result.uploader) == ("drawing", "image/webp", "system:drawing")
        assert result.size == len(FILES[result.key]) < len(PNG)
        calls = db.scalars(select(AiCall).order_by(AiCall.id.desc()).limit(3)).all()
        assert [(x.capability, x.caller, x.ok) for x in reversed(calls)] == [
            ("vision", "drawing-review", True),
            ("style_repaint", "drawing", True),
            ("vision", "drawing-review", True),
        ], "照片开画前、作品存之前各审一次（B4-65）"


def test_queue_position(c, people):
    a = submit(c, people["owner"]).json()
    b = submit(c, people["other"]).json()
    assert (a["ahead"], b["ahead"]) == (0, 1)
    assert b["wait_seconds"] == 2 * drawing.SECONDS_PER_WORK
    assert drawing.draw_all() == 2
    assert get(c, people["other"], b["id"]).json()["status"] == "done"


def test_failed_is_not_counted(c, people, bailian):
    me = people["owner"]
    bailian[TASK] = task("FAILED")
    work = submit(c, me).json()
    drawing.draw_all()
    failed = get(c, me, work["id"]).json()
    assert failed["status"] == "failed" and "没有扣次数" in failed["error"]
    assert "InvalidParameter" not in failed["error"], "百炼的错误码只记库，不给居民看"
    with SessionLocal() as db:
        assert "InvalidParameter" in db.get(DrawingWork, work["id"]).error
    assert c.get("/api/drawing/meta", headers=auth(me)).json()["quota"]["used"] == 0


def test_download_retried(c, people, bailian):
    bailian[RESULT] = [httpx.ConnectTimeout("handshake"), PNG]
    work = submit(c, people["owner"]).json()
    drawing.draw_all()
    assert get(c, people["owner"], work["id"]).json()["status"] == "done"


def test_result_not_image_failed(c, people, bailian):
    bailian[RESULT] = b"<html>not found</html>"
    work = submit(c, people["owner"]).json()
    drawing.draw_all()
    assert get(c, people["owner"], work["id"]).json()["status"] == "failed"
    with SessionLocal() as db:
        assert "不是图片" in db.get(DrawingWork, work["id"]).error


def test_relabel_old_works(c, people):
    """B3-34 之前存的作品（PNG、没标识、没缩略图）：补标识、转 WebP、出缩略图，旧文件和记录删掉；补过的不再动。"""
    me = people["owner"]
    with SessionLocal() as db:
        old = drawing.store(db, PNG, "image/png", "work-old.png")
        work = DrawingWork(house_id=me.house_id, resident_id=me.id, kind="avatar", style="cartoon3d", status="done")
        work.result_file_ids = [old.id]
        db.add(work)
        db.commit()
        old_id, old_key, work_id = old.id, old.key, work.id
    assert drawing.relabel_old() == 1
    assert drawing.relabel_old() == 0
    assert old_key not in FILES
    with SessionLocal() as db:
        assert db.get(StoredFile, old_id) is None
        assert db.get(DrawingWork, work_id).labeled
    body = get(c, me, work_id).json()
    assert len(body["images"]) == len(body["thumbs"]) == 1
    data = FILES[body["images"][0].removeprefix("mem://")]
    assert Image.open(io.BytesIO(data)).format == "WEBP"
    assert label.read_aigc(data)["ProduceID"] == f"hys-drawing-{work_id}"


def test_leftover_running_marked_failed(c, people):
    me = people["owner"]
    add_works(me, 1, status="running")
    drawing.draw_all()
    with SessionLocal() as db:
        work = db.scalars(select(DrawingWork).where(DrawingWork.resident_id == me.id)).one()
        assert work.status == "failed" and "服务重启" in work.error


def test_background_thread_draws(c_thread, people):
    me = people["owner"]
    work = submit(c_thread, me).json()
    worker = drawing._worker
    if worker is not None:
        worker.join(timeout=10)
    assert get(c_thread, me, work["id"]).json()["status"] == "done"
    assert drawing._worker is None, "画完后线程退出"


# ---- 次数（B2-45） ----


def test_quota_exceeded(c, people):
    me = people["owner"]
    add_works(me, MONTHLY_FREE)
    resets = drawing.next_month(cn_today())
    detail = f"本月 {MONTHLY_FREE} 次免费次数用完了，{resets.month} 月 {resets.day} 日恢复"
    r = upload(c, me)
    assert (r.status_code, r.json()["detail"]) == (403, detail), "没次数了，照片不用传"


def test_quota_checked_again_when_submitting(c, people):
    me = people["owner"]
    file_id = upload(c, me)
    add_works(me, MONTHLY_FREE)  # 传照片的工夫，家里人把次数用完了
    r = c.post(
        "/api/drawing/works", json={"kind": "avatar", "style": "cartoon3d", "file_id": file_id}, headers=auth(me)
    )
    assert r.status_code == 403


def test_quota_this_month_and_not_failed(c, people):
    me, other = people["owner"], people["other"]
    last_month = cn_day_start(cn_today().replace(day=1)) - timedelta(minutes=1)
    add_works(me, 3, created_at=last_month)
    add_works(me, 2, status="failed")
    add_works(me, 4)
    add_works(other, 5)
    with SessionLocal() as db:
        assert drawing.quota(db, db.get(Resident, me.id)).used == 4
        assert drawing.quota(db, db.get(Resident, other.id)).left == MONTHLY_FREE - 5


def test_quota_shared_by_household(c, people):
    """业主和家属一户，共用次数；同一套房的租户是另一户（D-109）。"""
    add_works(people["family"], MONTHLY_FREE)
    assert upload(c, people["owner"]).status_code == 403
    assert isinstance(upload(c, people["tenant"]), int)


@pytest.mark.parametrize(
    ("today", "resets"),
    [("2026-11-05", "2026-12-01"), ("2026-12-31", "2027-01-01"), ("2027-01-01", "2027-02-01")],
)
def test_next_month(today, resets):
    assert drawing.next_month(date.fromisoformat(today)).isoformat() == resets


# ---- 贺卡模板（B2-47） ----


def test_card_default_greeting(c, people):
    work = submit(c, people["owner"], kind="card", style="spring").json()
    assert work["kind_name"] == "节日贺卡" and work["style_name"] == "春节"
    assert work["text"] == drawing.load_templates()["spring"].greetings[0]


def test_card_own_greeting_and_style(c, people):
    me = people["owner"]
    work = submit(c, me, kind="card", style="birthday", text="  奶奶生日快乐  ").json()
    assert work["text"] == "奶奶生日快乐"
    drawing.draw_all()
    assert get(c, me, work["id"]).json()["status"] == "done"


@pytest.mark.parametrize(
    ("kind", "style", "text", "detail"),
    [
        ("card", "spring", "福" * (GREETING_MAX + 1), f"祝福语不能超过 {GREETING_MAX} 个字"),
        ("card", "mid-autumn", "", "没有这套贺卡模板，请重新选"),
        ("avatar", "spring", "", "没有这种风格，请重新选"),
        ("animate", "cartoon3d", "", "没有这种动法，请重新选"),
        ("video", "cartoon3d", "", "不认识的作品类型"),
    ],
)
def test_bad_choices(c, people, kind, style, text, detail):
    r = submit(c, people["owner"], kind=kind, style=style, text=text)
    assert (r.status_code, r.json()["detail"]) == (400, detail)


# ---- 照片、身份 ----


@pytest.mark.parametrize(
    ("photo", "content_type", "status", "detail"),
    [
        (b"", "image/jpeg", 400, "文件是空的"),
        (JPEG, "image/heic", 415, "只能上传JPEG 图片、PNG 图片、WebP 图片"),
        (JPEG + b"x" * (10 * 1024 * 1024), "image/jpeg", 413, "文件不能超过 10 MB"),
    ],
    ids=["empty", "heic", "too_big"],  # 照片字节做用例名太长，Windows 上放不进环境变量 PYTEST_CURRENT_TEST
)
def test_bad_upload(c, people, photo, content_type, status, detail):
    r = upload(c, people["owner"], photo, content_type)
    assert (r.status_code, r.json()["detail"]) == (status, detail)


def test_not_a_photo(c, people):
    r = submit(c, people["owner"], photo=b"just text, pretending to be a photo")
    assert (r.status_code, r.json()["detail"]) == (415, "文件内容不是 JPEG 图片，已删除，请重新选择")


def test_cannot_use_others_photo(c, people):
    file_id = upload(c, people["other"])
    body = {"kind": "avatar", "style": "cartoon3d", "file_id": file_id}
    r = c.post("/api/drawing/works", json=body, headers=auth(people["owner"]))
    assert (r.status_code, r.json()["detail"]) == (404, "没有这次上传")


def test_needs_resident_token(c, people):
    me = people["owner"]
    assert c.get("/api/drawing/meta").status_code == 401
    staff = c.post("/api/auth/login", json={"username": "admin", "password": "Hys@2026"}).json()["token"]
    assert c.get("/api/drawing/meta", headers={"Authorization": f"Bearer {staff}"}).status_code == 401
    moved = create_resident_token(me.id, me.house_id + 1000)
    assert c.get("/api/drawing/meta", headers={"Authorization": f"Bearer {moved}"}).status_code == 401
    assert c.get("/api/drawing/meta", headers=auth(people["unbound"])).status_code == 401


def test_cannot_see_others_work(c, people):
    work = submit(c, people["owner"]).json()
    for who in ("family", "other"):
        assert get(c, people[who], work["id"]).status_code == 404, "作品只有本人能看"
    assert c.get("/api/drawing/works", headers=auth(people["other"])).json()["total"] == 0


def test_list_works(c, people):
    me = people["owner"]
    submit(c, me)
    submit(c, me, kind="card", style="newyear")
    body = c.get("/api/drawing/works", headers=auth(me)).json()
    assert body["total"] == 2 and body["counts"] == {"avatar": 1, "card": 1, "animate": 0}
    assert [w["kind"] for w in body["items"]] == ["card", "avatar"], "新的在前"
    only = c.get("/api/drawing/works?kind=avatar", headers=auth(me)).json()
    assert [w["kind"] for w in only["items"]] == ["avatar"] and only["counts"]["card"] == 1


def test_no_key_503(c, people, monkeypatch):
    monkeypatch.setattr(router, "DASHSCOPE_API_KEY", "")
    r = submit(c, people["owner"])
    assert (r.status_code, r.json()["detail"]) == (503, "AI 绘画暂时不能用，请稍后再试")


# ---- 贺卡排成整张、作品带标识（B3-31、B3-34） ----


def stored(url: str) -> bytes:
    return FILES[url.removeprefix("mem://")]


def test_card_composed_and_labeled(c, people):
    me = people["owner"]
    work = submit(c, me, kind="card", style="spring", text="祝爸妈新年快乐").json()
    drawing.draw_all()
    done = get(c, me, work["id"]).json()
    full = stored(done["images"][0])
    img = Image.open(io.BytesIO(full))
    assert img.size == (drawing.CARD_W, drawing.CARD_H), "贺卡是排好的整张，不是插画"
    paper = drawing._hex(drawing.load_templates()["spring"].paper)
    assert img.convert("RGB").getpixel((10, drawing.CARD_H // 2)) == pytest.approx(paper, abs=6), "底色是模板 paper"
    meta = label.read_aigc(full)
    assert meta == label.read_aigc(stored(done["thumbs"][0]))
    assert (meta["Label"], meta["ProduceID"]) == ("1", f"hys-drawing-{work['id']}")


def test_label_visible_bottom_right():
    """右下角的标识：深色底白字，字高不低于短边 5%。"""
    img = label.stamp(Image.new("RGB", (600, 1000), (255, 255, 255)))
    mark = label.badge(600)
    corner = img.crop((600 - mark.width - 30, 1000 - mark.height - 30, 600, 1000)).convert("L")
    assert corner.getextrema()[0] < 140, "右下角有深色底"
    assert img.crop((0, 0, 300, 300)).convert("L").getextrema() == (255, 255), "别处不动"
    left, top, right, bottom = label._text_font(30).getbbox(label.LABEL_TEXT)
    assert bottom - top >= 30


# ---- 画作变动画（B3-32） ----

VIDEO_SUBMIT = "POST dashscope.test/api/v1/services/aigc/video-generation/video-synthesis"
VIDEO_RESULT = "GET oss.test/result.mp4"


@pytest.fixture(scope="module")
def mp4(tmp_path_factory) -> bytes:
    import subprocess

    out = tmp_path_factory.mktemp("v") / "raw.mp4"
    subprocess.run(
        [label.ffmpeg(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=480x352:rate=8:duration=1"]
        + ["-c:v", "libx264", "-pix_fmt", "yuv420p", str(out)],
        check=True,
    )
    return out.read_bytes()


def test_animate_video_labeled(c, people, bailian, mp4, tmp_path):
    me = people["owner"]
    bailian[VIDEO_SUBMIT] = {"output": {"task_id": "t-1"}}
    bailian[TASK] = {
        "output": {"task_status": "SUCCEEDED", "video_url": "https://oss.test/result.mp4"},
        "usage": {"duration": 5, "SR": 480},
    }
    bailian[VIDEO_RESULT] = mp4
    big = io.BytesIO()
    Image.new("RGB", (2400, 1800), (250, 240, 200)).save(big, "JPEG")
    work = submit(c, me, kind="animate", style="alive", photo=big.getvalue()).json()
    assert work["cost"] == 2 and work["media"] == "video" and work["style_name"] == "动起来"
    assert work["wait_seconds"] == drawing.SECONDS_PER_VIDEO
    assert work["quota"]["used"] == 2
    drawing.draw_all()
    done = get(c, me, work["id"]).json()
    assert done["status"] == "done", done
    video = tmp_path / "out.mp4"
    video.write_bytes(stored(done["images"][0]))
    assert label.read_video_aigc(video)["ProduceID"] == f"hys-drawing-{work['id']}"
    cover = stored(done["thumbs"][0])
    assert Image.open(io.BytesIO(cover)).format == "WEBP" and label.read_aigc(cover)
    assert done["print_sizes"] == [], "动画不能冲印"
    with SessionLocal() as db:
        calls = db.scalars(select(AiCall).order_by(AiCall.id.desc()).limit(3)).all()
        assert [(x.capability, x.caller) for x in reversed(calls)] == [
            ("vision", "drawing-review"),
            ("image_to_video", "drawing"),
            ("vision", "drawing-review"),
        ], "照片、第一帧各审一次"
        assert db.get(DrawingWork, work["id"]).labeled


def test_animate_input_fits_wanx_limits(tmp_path):
    for size, check in (((4000, 3000), lambda w, h: max(w, h) <= 1920), ((300, 600), lambda w, h: min(w, h) >= 360)):
        raw = io.BytesIO()
        Image.new("RGB", size).save(raw, "PNG")
        out = drawing.video_input(raw.getvalue(), tmp_path / "in.jpg")
        assert check(*Image.open(out).size)


def test_animate_result_not_video_failed(c, people, bailian):
    bailian[VIDEO_SUBMIT] = {"output": {"task_id": "t-1"}}
    bailian[TASK] = {
        "output": {"task_status": "SUCCEEDED", "video_url": "https://oss.test/result.mp4"},
        "usage": {"duration": 5, "SR": 480},
    }
    bailian[VIDEO_RESULT] = b"<html>not found</html>"
    work = submit(c, people["owner"], kind="animate", style="breeze").json()
    drawing.draw_all()
    assert get(c, people["owner"], work["id"]).json()["status"] == "failed"


def test_motions_file():
    motions = drawing.load_motions()
    assert len(motions) == 3
    assert all("保持原画" in m.prompt for m in motions.values()), "孩子要认得出是自己的画"


# ---- 分享（B3-33） ----


def done_work(who: Resident, kind="avatar", text="") -> int:
    with SessionLocal() as db:
        full = drawing.store(db, b"RIFF0000WEBPfull", "image/webp", "f.webp")
        thumb = drawing.store(db, b"RIFF0000WEBPthumb", "image/webp", "t.webp")
        work = DrawingWork(
            house_id=who.house_id,
            resident_id=who.id,
            kind=kind,
            style="spring" if kind == "card" else "cartoon3d",
            status="done",
            text=text,
            labeled=True,
        )
        work.result_file_ids, work.thumb_file_ids = [full.id], [thumb.id]
        db.add(work)
        db.commit()
        return work.id


def test_share_page_public_then_cancelled(c, people):
    me = people["owner"]
    work_id = done_work(me, "card", "新春快乐<script>")
    r = c.post(f"/api/drawing/works/{work_id}/share", headers=auth(me))
    assert r.status_code == 200
    path = r.json()["path"]
    assert c.post(f"/api/drawing/works/{work_id}/share", headers=auth(me)).json()["path"] == path, (
        "再点一次还是同一个链接"
    )
    page = c.get(path)
    assert page.status_code == 200 and "送你一张节日贺卡" in page.text
    assert "新春快乐&lt;script&gt;" in page.text, "祝福语转义"
    assert "mem://" in page.text and "photo" not in page.text
    assert c.post(f"/api/drawing/works/{work_id}/share", headers=auth(people["other"])).status_code == 404
    assert c.delete(f"/api/drawing/works/{work_id}/share", headers=auth(me)).status_code == 200
    gone = c.get(path)
    assert gone.status_code == 404 and "已经取消或过期" in gone.text


def test_share_needs_done(c, people):
    me = people["owner"]
    work = submit(c, me).json()
    assert c.post(f"/api/drawing/works/{work['id']}/share", headers=auth(me)).status_code == 409


# ---- 冲印下单、后台流转（B3-35、B3-36） ----


def staff_token(role: str) -> dict[str, str]:
    from app.models.staff import Staff
    from app.security import create_token

    with SessionLocal() as db:
        s = db.scalars(select(Staff).where(Staff.username == f"print-{role}")).first()
        if s is None:
            from app.security import hash_password

            s = Staff(
                username=f"print-{role}", name=f"冲印测试{role}", role=role, password_hash=hash_password("x" * 10)
            )
            db.add(s)
            db.commit()
        return {"Authorization": f"Bearer {create_token(s.id, s.token_version)}"}


def test_print_sizes_by_kind(c, people):
    me = people["owner"]
    avatar, card = done_work(me), done_work(me, "card", "x")
    assert get(c, me, avatar).json()["print_sizes"] == ["6in", "7in", "8in-frame"]
    assert get(c, me, card).json()["print_sizes"] == ["6in", "7in", "8in-frame", "card"]
    r = c.post("/api/drawing/prints", json={"work_id": avatar, "size": "card", "qty": 1}, headers=auth(me))
    assert (r.status_code, r.json()["detail"]) == (400, "这件作品不能印这个尺寸")
    r = c.post("/api/drawing/prints", json={"work_id": avatar, "size": "6in", "qty": 21}, headers=auth(me))
    assert r.status_code == 422
    other = c.post(
        "/api/drawing/prints", json={"work_id": avatar, "size": "6in", "qty": 1}, headers=auth(people["other"])
    )
    assert other.status_code == 404


def test_print_flow(c, people):
    """居民下单付款 → 冲印商印好 → 驿站员到站（取件码）→ 取件；角色不对、顺序不对都拒绝。"""
    me = people["owner"]
    body = c.post(
        "/api/drawing/prints", json={"work_id": done_work(me, "card", "x"), "size": "card", "qty": 2}, headers=auth(me)
    ).json()
    order_id = body["order"]["id"]
    assert body["order"]["amount_fen"] == 2400
    printer, station = staff_token("printer"), staff_token("station")
    assert c.post(f"/api/drawing/admin/prints/{order_id}/next", headers=printer).status_code == 404, "没付款后台看不到"
    c.post(body["pay"]["prepay"]["mock_pay"], headers=auth(me))

    listed = c.get("/api/drawing/admin/prints?status=paid", headers=printer).json()
    item = next(i for i in listed["items"] if i["id"] == order_id)
    assert item["next"] == {"status": "accepted", "role": "printer", "label": "接单"}
    assert item["resident"]["phone_tail"] == me.phone[-4:]
    assert c.get(f"/api/drawing/admin/prints/{order_id}/file", headers=printer).json()["url"].startswith("mem://")

    assert c.post(f"/api/drawing/admin/prints/{order_id}/next", headers=station).status_code == 403
    accepted = c.post(f"/api/drawing/admin/prints/{order_id}/next", headers=printer).json()
    assert accepted["status"] == "accepted" and accepted["accepted_at"]
    assert accepted["next"]["label"] == "印好了，送驿站"
    assert c.post(f"/api/drawing/admin/prints/{order_id}/next", headers=printer).json()["status"] == "printed"
    assert c.post(f"/api/drawing/admin/prints/{order_id}/next", headers=printer).status_code == 403
    arrived = c.post(f"/api/drawing/admin/prints/{order_id}/next", headers=station).json()
    assert arrived["status"] == "arrived" and len(arrived["pickup_code"]) == 6
    mine = c.get(f"/api/drawing/prints/{order_id}", headers=auth(me)).json()
    assert (mine["status_name"], mine["pickup_code"]) == ("待取件", arrived["pickup_code"])
    assert c.post(f"/api/drawing/admin/prints/{order_id}/next", headers=station).json()["status"] == "picked"
    assert c.post(f"/api/drawing/admin/prints/{order_id}/next", headers=station).status_code == 409
    assert c.get("/api/drawing/admin/prints", headers=auth(me)).status_code == 401, "居民令牌进不了后台"


# ---- 冲印配送：接单、驿站入库、通知、取件（B4-64） ----


def test_print_order_to_pickup_full_flow(c, people):
    """下单 → 付款 → 冲印商接单（通知）→ 印好送驿站 → 驿站到站：快递驿站里登记一件、取件码相同、居民收到「可以取了」
    （站内信 + 短信只记录）→ 取件：包裹记已取、居民收到「已取走」；居民端「消息」里看得到、点开到冲印单。"""
    from app.models.notify import NotifyMessage
    from app.models.parcels import Parcel
    from app.services import notify

    me = people["owner"]
    with SessionLocal() as db:  # 前面的冲印测试也给这位居民发过
        db.query(NotifyMessage).filter(NotifyMessage.target_id == me.id, NotifyMessage.target == "resident").delete()
        db.commit()
    work_id = done_work(me, "card", "新春快乐")
    body = c.post("/api/drawing/prints", json={"work_id": work_id, "size": "6in", "qty": 3}, headers=auth(me)).json()
    order_id = body["order"]["id"]
    assert c.post(body["pay"]["prepay"]["mock_pay"], headers=auth(me)).status_code == 200
    assert c.get(f"/api/drawing/prints/{order_id}", headers=auth(me)).json()["status_name"] == "待接单"
    printer, station = staff_token("printer"), staff_token("station")
    nxt = f"/api/drawing/admin/prints/{order_id}/next"
    with SessionLocal() as db:
        assert notify.sent_to(db, "drawing", resident_id=me.id) == [], "付款不发冲印通知"

    assert c.post(nxt, headers=printer).json()["status_name"] == "冲印中"
    with SessionLocal() as db:
        (accepted,) = notify.sent_to(db, "drawing", resident_id=me.id)
        assert (accepted.channel, accepted.title) == ("app", "冲印商接单了")
        assert accepted.link == f"/s/drawing/prints/{order_id}"
    assert c.post(nxt, headers=printer).json()["status_name"] == "送驿站中"

    arrived = c.post(nxt, headers=station).json()
    code = arrived["pickup_code"]
    with SessionLocal() as db:
        parcel = db.scalars(select(Parcel).where(Parcel.tracking_no == f"HYSPRINT{order_id:06d}")).one()
        assert (parcel.pickup_code, parcel.status, parcel.house_id) == (code, "waiting", me.house_id)
        assert (parcel.carrier, parcel.phone_tail) == ("其他", me.phone[-4:])
        sent = notify.sent_to(db, "drawing", resident_id=me.id)[1:]
        assert [(m.channel, m.result) for m in sent] == [("app", "sent"), ("sms", "logged")], "短信只记录不假装发出"
        assert all(code in m.title and code in m.body for m in sent)
    day = c.get("/api/parcels", headers=station).json()
    assert any(p["tracking_no"] == f"HYSPRINT{order_id:06d}" and p["pickup_code"] == code for p in day["items"]), (
        "驿站员在驿站页当天入库里看得到冲印件"
    )

    inbox = c.get("/api/notify/inbox", headers=auth(me)).json()
    assert inbox["items"][0]["title"] == f"冲印照片到驿站了，取件码 {code}" and inbox["unread"] >= 2

    assert c.post(nxt, headers=station).json()["status_name"] == "已取件"
    with SessionLocal() as db:
        parcel = db.scalars(select(Parcel).where(Parcel.tracking_no == f"HYSPRINT{order_id:06d}")).one()
        assert parcel.status == "picked" and parcel.out_at
        last = notify.sent_to(db, "drawing", resident_id=me.id)[-1]
        assert (last.channel, last.title) == ("app", "冲印照片已取走")
    mine = c.get(f"/api/drawing/prints/{order_id}", headers=auth(me)).json()
    assert mine["status"] == "picked" and mine["picked_at"] and mine["next"] is None


def test_pickup_code_avoids_waiting_parcels(c, people, monkeypatch):
    """取件码和驿站里还没取的快递不重复：随机到一样的就再抽一个。"""
    from app.models.parcels import Parcel

    with SessionLocal() as db:
        db.query(Parcel).filter(Parcel.pickup_code.in_(["111111", "222222"])).delete()
        db.add(Parcel(tracking_no="YT9988776655", carrier="圆通", phone_tail="0001", pickup_code="111111"))
        db.commit()
        codes = iter([111111, 222222])
        monkeypatch.setattr(drawing.secrets, "randbelow", lambda n: next(codes))
        assert drawing._pickup_code(db) == "222222"


# ---- 内容安全（B4-65） ----


def test_greeting_banned_words_rejected(c, people):
    me = people["owner"]
    r = submit(c, me, kind="card", style="spring", text="新年快乐，加 微 信领红包，转账有礼")
    assert r.status_code == 400
    assert r.json()["detail"] == "祝福语里有不合适的词：加微信、转账，改一下再提交"
    ok = submit(c, me, kind="card", style="birthday", text="祝您延年益寿，最好的祝福给您")
    assert ok.status_code == 200, "广告法用语在祝福语里是正常的话"


def test_photo_blocked_before_drawing(c, people, bailian):
    """照片识图判为不能用：不调万相、记「没通过审核」、告诉原因、不扣次数。"""
    me = people["owner"]
    bailian[VISION] = seen("不能用：裸露")
    bailian[SUBMIT] = AssertionError("照片没过审核不能拿去画")
    work = submit(c, me).json()
    assert drawing.draw_all() == 1
    out = get(c, me, work["id"]).json()
    assert (out["status"], out["status_name"]) == ("blocked", "没通过审核")
    assert out["error"] == "照片没通过审核：裸露。没有扣次数，换一张合适的照片再试"
    assert out["images"] == []
    assert c.get("/api/drawing/meta", headers=auth(me)).json()["quota"]["used"] == 0
    assert c.post(f"/api/drawing/works/{work['id']}/share", headers=auth(me)).status_code == 409


def test_result_blocked_not_stored(c, people, bailian):
    """画出来的作品判为不能用：不存、不给看，记「没通过审核」。"""
    me = people["owner"]
    bailian[VISION] = [seen("能用"), seen("不能用：画面血腥。")]
    work = submit(c, me).json()
    before = set(FILES)
    drawing.draw_all()
    out = get(c, me, work["id"]).json()
    assert out["status"] == "blocked" and out["error"].startswith("画出来的作品没通过审核：画面血腥。")
    assert set(FILES) == before, "没通过审核的作品不写进存储"
    with SessionLocal() as db:
        assert db.get(DrawingWork, work["id"]).result_file_ids == []
    assert out["print_sizes"] == []


def test_review_error_fails_not_passes(c, people, bailian):
    """识图模型出错：作品记失败（不扣次数），不放行去画。"""
    me = people["owner"]
    bailian[VISION] = httpx.Response(500, json={"code": "InternalError", "message": "busy"})
    bailian[SUBMIT] = AssertionError("审核没做成不能拿去画")
    work = submit(c, me).json()
    drawing.draw_all()
    out = get(c, me, work["id"]).json()
    assert out["status"] == "failed" and "没有扣次数" in out["error"]


def test_judge_parses_answer(c, people, bailian):
    img = Image.new("RGB", (3000, 2000))
    with SessionLocal() as db, client.new_http() as http:
        assert drawing.judge(http, db, img, drawing.PHOTO_PROMPT) == ""
        bailian[VISION] = seen("不能用")
        assert drawing.judge(http, db, img, drawing.PHOTO_PROMPT) == "内容不合适"


def test_paid_avatar_after_free_quota(c, people):
    me = people["owner"]
    file_id = upload(c, me)
    add_works(me, MONTHLY_FREE)
    data = {"kind": "avatar", "style": "cartoon3d", "file_id": file_id, "points": True}
    url = "/api/drawing/works"
    quote = c.post(url, json=data, headers=auth(me))
    assert quote.status_code == 428
    headers = {**auth(me), "X-Points-Quote": "avatar:50", "X-Points-Key": "draw" * 8}
    result = c.post(url, json=data, headers=headers)
    assert result.status_code == 200
    assert drawing.draw_all() == 1
    account = c.get("/api/resident/points", headers=auth(me)).json()
    assert account["balance"] == 50 and account["entries"][0]["kind"] == "consume"
    assert result.json()["quota"]["used"] == MONTHLY_FREE
