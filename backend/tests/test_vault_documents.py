import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta
from io import BytesIO
from tempfile import SpooledTemporaryFile

import httpx
import pytest
from botocore.exceptions import EndpointConnectionError
from sqlalchemy import select
from test_vault_capsule import pilot as pilot
from test_vault_capsule import vault_pilot as vault_pilot

from app import config
from app.models.storage import StoredFile
from app.models.vault import VaultDocument
from app.rules import vault as rules
from app.services import jobs, vault_documents
from app.storage import client as storage
from app.timeutil import utcnow

ITEMS = "/api/vault/items"
PDF = b"%PDF-1.5\nSYNTHETIC-PRIVATE-DOCUMENT\n%%EOF"
TITLE = "测试产权合同"
FILENAME = "样本证件.pdf"
BUCKET = vault_documents.BUCKET


class ObjectStorage:
    def __init__(self):
        self.objects = {}
        self.reads = []
        self.fail_put = False
        self.fail_delete = False

    def put(self, bucket, key, data, content_type):
        assert bucket == BUCKET and not bucket.browser_upload and bucket.encrypted_only
        assert content_type == "application/octet-stream"
        self.objects[key] = data
        if self.fail_put:
            raise EndpointConnectionError(endpoint_url="http://127.0.0.1:1")

    @contextmanager
    def open(self, bucket, key):
        assert bucket == BUCKET
        self.reads.append(key)
        with BytesIO(self.objects[key]) as body:
            yield body, len(self.objects[key])

    def delete(self, bucket, key):
        assert bucket == BUCKET
        if self.fail_delete:
            raise EndpointConnectionError(endpoint_url="http://127.0.0.1:1")
        self.objects.pop(key, None)


@pytest.fixture
def objects(monkeypatch):
    service = ObjectStorage()
    monkeypatch.setattr(storage, "put_bytes", service.put)
    monkeypatch.setattr(storage, "open_object", service.open)
    monkeypatch.setattr(storage, "delete", service.delete)
    return service


def upload(client, headers, content=PDF, mime="application/pdf", category="property"):
    return client.post(
        ITEMS,
        headers=headers,
        data={"category": category, "title": TITLE, "note": "合成私档备注"},
        files={"file": (FILENAME, content, mime)},
    )


def test_document_crud_and_isolation(vault_pilot, objects):
    client, factory, headers, ids = vault_pilot
    assert client.get(ITEMS, headers=headers["elder"]).json()["items"] == []
    response = upload(client, headers["elder"])
    assert response.status_code == 201, response.text
    item = response.json()
    assert response.headers["Cache-Control"] == "private, no-store"
    assert item["title"] == TITLE and item["filename"] == FILENAME and item["size_bytes"] == len(PDF)
    assert set(item) == {
        "id",
        "title",
        "note",
        "filename",
        "category",
        "content_type",
        "size_bytes",
        "key_version",
        "created_at",
    }
    path = f"{ITEMS}/{item['id']}"
    object_key = next(iter(objects.objects))
    assert item["id"] in object_key and FILENAME not in object_key
    assert len(objects.objects[object_key]) == len(PDF) + 16 and b"%PDF" not in objects.objects[object_key]
    with factory() as db:
        row = db.scalars(select(VaultDocument)).one()
        assert row.house_id == 1 and row.metadata_nonce != row.content_nonce
        assert TITLE.encode() not in row.metadata_ciphertext and FILENAME.encode() not in row.metadata_ciphertext
        assert db.scalars(select(StoredFile)).first() is None

    for who, status in ((None, 401), ("admin", 401), ("duty", 401), ("tenant", 404), ("child", 404)):
        actor = headers[who] if who else {}
        for method, suffix in (("GET", ""), ("GET", "/content"), ("PATCH", ""), ("DELETE", "")):
            args = {"json": {"title": "越界编辑"}} if method == "PATCH" else {}
            denied = client.request(method, path + suffix, headers=actor, **args)
            assert denied.status_code == status, denied.text
            assert TITLE not in denied.text and FILENAME not in denied.text
    service = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}
    assert client.get(path + "/content", headers=service).status_code == 401
    assert client.get(ITEMS, headers=headers["outside"]).json()["code"] == "pilot_not_open"
    for who in ("tenant", "child"):
        assert client.get(ITEMS, headers=headers[who]).json()["items"] == []
    assert not objects.reads
    assert (
        client.post(
            "/api/storage/uploads",
            headers=headers["admin"],
            json={"service": "vault", "filename": FILENAME, "content_type": "application/pdf", "size": len(PDF)},
        ).status_code
        == 400
    )
    blocked = client.get(f"/api/vault/emergency/{item['id']}", headers=headers["duty"])
    assert blocked.status_code == 410 and TITLE not in blocked.text

    assert client.get(path, headers=headers["same"]).json() == item
    overview = client.get(ITEMS, headers=headers["same"]).json()
    assert overview["category_counts"]["property"] == 1 and overview["used_bytes"] == len(PDF)
    assert overview["quota_bytes"] == rules.DOCUMENT_QUOTA_BYTES
    edited = client.patch(path, headers=headers["same"], json={"title": "测试编辑", "category": "insurance"}).json()
    assert edited["title"] == "测试编辑" and edited["category"] == "insurance"
    assert client.get(ITEMS, headers=headers["elder"]).json()["category_counts"]["insurance"] == 1
    result = client.get(path + "/content", headers=headers["elder"])
    assert result.content == PDF and result.headers["Content-Type"] == "application/pdf"
    assert result.headers["X-Content-Type-Options"] == "nosniff"
    assert result.headers["Cache-Control"] == "private, no-store"
    assert len(objects.reads) == 1
    assert client.delete(path, headers=headers["same"]).status_code == 204
    assert not objects.objects
    assert client.get(path + "/content", headers=headers["elder"]).status_code == 404
    assert client.get(ITEMS, headers=headers["elder"]).json()["used_bytes"] == 0
    assert ids["elder"] != ids["same"]


def test_quota_is_serialized_by_household_and_write_failures_are_recovered(vault_pilot, objects, monkeypatch):
    client, factory, headers, _ = vault_pilot
    monkeypatch.setattr(rules, "DOCUMENT_QUOTA_BYTES", len(PDF))
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda user: upload(client, headers[user]), ("elder", "same")))
    assert sorted(r.status_code for r in responses) == [201, 409]
    winner = next(r.json()["id"] for r in responses if r.status_code == 201)
    path = f"{ITEMS}/{winner}"
    objects.fail_delete = True
    assert client.delete(path, headers=headers["elder"]).status_code == 503
    assert client.get(path + "/content", headers=headers["elder"]).status_code == 404
    assert upload(client, headers["elder"]).status_code == 409
    assert len(objects.objects) == 1
    objects.fail_delete = False
    with factory() as db:
        assert jobs.run("vault.documents_cleanup", utcnow(), db=db).count == 1
    assert not objects.objects

    objects.fail_put = True
    assert upload(client, headers["elder"]).status_code == 503
    assert client.get(ITEMS, headers=headers["elder"]).json()["items"] == []
    assert len(objects.objects) == 1
    with factory() as db:
        assert jobs.run("vault.documents_cleanup", utcnow() + timedelta(hours=2), db=db).count == 1
    assert not objects.objects
    objects.fail_put = False
    assert upload(client, headers=headers["elder"]).status_code == 201


def test_plaintext_spoofing_and_tampered_ciphertext_fail_closed(vault_pilot, objects, monkeypatch):
    client, _, headers, _ = vault_pilot
    me = headers["elder"]
    assert upload(client, me, b"<html>fake</html>").status_code == 415
    assert upload(client, me, PDF, "image/png").status_code == 415
    assert upload(client, me, b"").status_code == 400
    assert upload(client, me, category="wrong-category").status_code == 422
    assert upload(client, me, PDF + b"x" * BUCKET.max_bytes).status_code == 413
    assert not objects.objects
    with monkeypatch.context() as scope:
        scope.setattr(SpooledTemporaryFile, "rollover", lambda _: pytest.fail("证件明文不能写临时文件"))
        result = upload(client, me, PDF + b"x" * (1024 * 1024))
    assert result.status_code == 201, result.text
    path = f"{ITEMS}/{result.json()['id']}/content"
    object_key, data = next(iter(objects.objects.items()))
    objects.objects[object_key] = data[:-1] + bytes([data[-1] ^ 1])
    denied = client.get(path, headers=me)
    assert denied.status_code == 503 and not denied.content.startswith(b"%PDF")


def test_private_bucket_refuses_all_browser_signing(monkeypatch):
    monkeypatch.setattr(storage, "public", lambda: pytest.fail("证件桶不应调用公网客户端"))
    with pytest.raises(ValueError):
        storage.presign_upload(BUCKET, "random.bin", "application/pdf", 5)
    with pytest.raises(ValueError):
        storage.presign_part(BUCKET, "random.bin", "upload-id", 1, 60)
    with pytest.raises(ValueError):
        storage.temp_link(BUCKET, "random.bin")


@pytest.mark.skipif(not os.getenv("STORAGE_TEST_ENDPOINT"), reason="需要 CI 私有 RustFS")
def test_rustfs_contains_only_ciphertext_and_denies_unsigned_reads(vault_pilot):
    client, _, headers, _ = vault_pilot
    storage.ensure_buckets({"vault": BUCKET})
    item = upload(client, headers["elder"])
    assert item.status_code == 201, item.text
    item_id = item.json()["id"]
    key = f"documents/{item_id}.bin"
    path = f"{ITEMS}/{item_id}"
    try:
        cryptogram = storage.read(BUCKET, key)
        assert len(cryptogram) == len(PDF) + 16 and PDF not in cryptogram
        unsigned = f"{config.STORAGE_PUBLIC_URL}/{BUCKET.name}/{key}"
        assert httpx.get(unsigned, trust_env=False).status_code == 403
        assert client.get(path + "/content", headers=headers["elder"]).content == PDF
    finally:
        assert client.delete(path, headers=headers["elder"]).status_code == 204
    assert storage.inspect(BUCKET, key) is None
