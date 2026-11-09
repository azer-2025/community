"""对象存储（A1-48、A1-49）。

不连存储的部分（桶定义、文件类型、申请直传时的检查）每次都跑；连真存储的部分（建桶、浏览器直传、存储端拒绝、
传完校验、下载）要 STORAGE_TEST_ENDPOINT，CI 的 backend-test 起了一个 RustFS，本地没起就跳过。
"""

import os

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.storage import client as storage
from app.storage.buckets import BUCKET_NAME, BUCKETS
from app.storage.kinds import KINDS, sniff

PASSWORD = "Hys@2026"
JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + b"x" * 200
PNG = b"\x89PNG\r\n\x1a\n" + b"x" * 200
SAMPLES = {
    "image/jpeg": JPEG,
    "image/png": PNG,
    "image/webp": b"RIFF\x00\x00\x00\x00WEBPVP8 ",
    "video/mp4": b"\x00\x00\x00\x20ftypisom\x00\x00",
    "audio/wav": b"RIFF\x00\x00\x00\x00WAVEfmt ",
    "audio/mpeg": b"ID3\x04\x00\x00\x00\x00",
    "audio/mp4": b"\x00\x00\x00\x20ftypM4A \x00\x00",
}
needs_storage = pytest.mark.skipif(
    not os.getenv("STORAGE_TEST_ENDPOINT"), reason="要连 RustFS：CI 的 backend-test 里跑，本地设 STORAGE_TEST_ENDPOINT"
)


def login(c: TestClient, username: str) -> dict[str, str]:
    token = c.post("/api/auth/login", json={"username": username, "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        client.headers.update(login(client, "kefu"))
        yield client


def apply(c: TestClient, data: bytes, content_type: str = "image/jpeg", service: str = "tickets", **extra):
    body = {"service": service, "filename": "漏水.jpg", "content_type": content_type, "size": len(data), **extra}
    return c.post("/api/storage/uploads", json=body)


def browser_post(form: dict, data: bytes, content_type: str = "image/jpeg", **override) -> httpx.Response:
    """模拟浏览器：表单字段原样带上（可改其中某个），文件放最后。"""
    fields = {**form["fields"], **override}
    return httpx.post(form["url"], data=fields, files={"file": ("漏水.jpg", data, content_type)})


# ---- 不连存储 ----


def test_buckets_one_per_service():
    assert {"tickets", "album", "medication", "health", "security_home", "patrol", "ai"} <= BUCKETS.keys()
    for domain, bucket in BUCKETS.items():
        assert bucket.domain == domain
        assert BUCKET_NAME.match(bucket.name), bucket.name
        assert set(bucket.kinds) <= KINDS.keys()
        assert bucket.owner in ("A", "B")
    assert BUCKETS["security_home"].name == "hys-test-security-home"
    assert len({b.name for b in BUCKETS.values()}) == len(BUCKETS)


def test_sniff_by_file_header():
    for content_type, head in SAMPLES.items():
        assert sniff(head) == content_type
    assert sniff(b"<html><body>") is None  # 纯文本没有文件头，不靠文件头认（企业知识库的 txt 只排除不认）
    assert sniff(b"GIF89a\x01\x00") is None
    assert sniff(b"%PDF-1.7") == "application/pdf"  # 企业知识库收 PDF（A2-43）


def test_apply_checks_service_type_and_size(c):
    assert apply(c, JPEG, service="nope").status_code == 400
    assert "没有「ai」" in apply(c, JPEG, service="ai").json()["detail"]  # 只能由中台写的桶不给前端直传
    r = apply(c, b"<html>", content_type="text/html")
    assert r.status_code == 400
    assert "JPEG 图片" in r.json()["detail"]
    assert apply(c, b"", size=0).status_code == 400
    r = apply(c, JPEG, size=10 * 1024 * 1024 + 1)
    assert r.status_code == 400
    assert "10 MB" in r.json()["detail"]
    assert apply(c, JPEG, service="album", size=20 * 1024 * 1024).status_code == 200


def test_apply_needs_login(c):
    body = {"service": "tickets", "filename": "a.jpg", "content_type": "image/jpeg", "size": 10}
    assert c.post("/api/storage/uploads", json=body, headers={"Authorization": ""}).status_code == 401


def test_apply_returns_signed_form(c):
    r = apply(c, JPEG)
    assert r.status_code == 200
    form = r.json()
    assert form["url"] == f"{os.environ['STORAGE_PUBLIC_URL']}/hys-test-tickets"
    key = form["fields"]["key"]
    assert key.endswith(".jpg") and key.count("/") == 3  # 2026/11/04/<随机>.jpg
    assert form["fields"]["Content-Type"] == "image/jpeg"
    assert {"policy", "x-amz-signature", "x-amz-credential"} <= form["fields"].keys()
    assert form["expires_in"] == storage.UPLOAD_EXPIRES


def test_complete_only_by_uploader(c):
    form = apply(c, JPEG).json()
    other = login(c, "guanjia")
    assert c.post(f"/api/storage/uploads/{form['id']}/complete", headers=other).status_code == 404
    assert c.post("/api/storage/uploads/999999/complete").status_code == 404


# ---- 连真存储 ----


@pytest.fixture(scope="module")
def buckets():
    storage.ensure_buckets(BUCKETS)
    assert storage.ensure_buckets(BUCKETS) == []  # 再跑一遍不新建
    return BUCKETS


@needs_storage
def test_browser_upload_then_download(c, buckets):
    form = apply(c, JPEG).json()
    assert c.post(f"/api/storage/uploads/{form['id']}/complete").status_code == 400  # 还没传

    assert browser_post(form, JPEG).status_code == 204
    r = c.post(f"/api/storage/uploads/{form['id']}/complete")
    assert r.status_code == 200
    done = r.json()
    assert done["status"] == "done" and done["size"] == len(JPEG) and done["filename"] == "漏水.jpg"
    assert httpx.get(done["url"]).content == JPEG  # 临时链接能下载
    assert storage.read(buckets["tickets"], form["fields"]["key"]) == JPEG
    assert c.post(f"/api/storage/uploads/{form['id']}/complete").status_code == 200  # 重复确认没问题

    bare = f"{os.environ['STORAGE_PUBLIC_URL']}/{buckets['tickets'].name}/{form['fields']['key']}"
    assert httpx.get(bare).status_code == 403  # 桶是私有的，不带签名下不了


@needs_storage
def test_storage_rejects_tampered_upload(c, buckets):
    form = apply(c, JPEG).json()
    assert browser_post(form, JPEG + b"x").status_code == 400  # 比申请的大
    assert browser_post(form, PNG[: len(JPEG)], "image/png", **{"Content-Type": "image/png"}).status_code == 400
    assert browser_post(form, JPEG, key="2026/01/01/别人的.jpg").status_code == 400  # 换路径
    assert storage.inspect(buckets["tickets"], form["fields"]["key"]) is None


@needs_storage
def test_complete_rejects_disguised_file(c, buckets):
    fake = b"<html>" + b"x" * 200  # 声明是 JPEG，内容其实是网页
    form = apply(c, fake).json()
    assert browser_post(form, fake).status_code == 204  # 存储只认表单，拦不住
    r = c.post(f"/api/storage/uploads/{form['id']}/complete")
    assert r.status_code == 400
    assert "不是 JPEG 图片" in r.json()["detail"]
    assert storage.inspect(buckets["tickets"], form["fields"]["key"]) is None  # 已从存储删掉
    assert c.post(f"/api/storage/uploads/{form['id']}/complete").status_code == 400


@needs_storage
def test_cors_for_browser_buckets(buckets):
    origin = {"Origin": "http://resident.example", "Access-Control-Request-Method": "POST"}
    r = httpx.options(f"{os.environ['STORAGE_PUBLIC_URL']}/{buckets['tickets'].name}", headers=origin)
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] in ("*", "http://resident.example")
