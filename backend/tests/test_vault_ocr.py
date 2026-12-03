from base64 import b64decode
from io import BytesIO
from json import dumps, loads
from random import Random
from tempfile import SpooledTemporaryFile

import httpx
import pytest
from PIL import Image, PngImagePlugin
from sqlalchemy import select
from test_vault_capsule import AGREE, CAPSULE, CARD, CONSENT
from test_vault_capsule import pilot as pilot
from test_vault_capsule import vault_pilot as vault_pilot

from app import config
from app.ai import client as public_ai
from app.ai import local_compute
from app.models.ai import AiCall
from app.models.storage import StoredFile
from app.models.vault import VaultCapsule
from app.routers.vault import OCR_REQUEST_BYTES
from app.rules import vault as rules

OCR = f"{CAPSULE}/ocr-draft"
LOCAL = "http://127.0.0.1:9801/v1/chat/completions"
MARKER = "仅测试的原图元数据"
FIELDS = {
    "blood_type": "O型",
    "allergies": ["合成过敏原"],
    "conditions": ["合成诊断"],
    "implants": [],
    "emergency_med_location": "",
}


def photo(width=30, height=20):
    with Image.new("RGB", (width, height), "white") as image, BytesIO() as buf:
        info = PngImagePlugin.PngInfo()
        info.add_itxt("fixture", MARKER)
        image.save(buf, "PNG", pnginfo=info)
        return buf.getvalue()


def files(*images):
    return [("file", ("unused-filename.png", data, "image/png")) for data in images]


def reply(fields, *, fenced=False):
    content = dumps(fields)
    if fenced:
        content = f"```json\n{content}\n```"
    raw = dumps({"choices": [{"message": {"content": content}}]}).encode()
    return httpx.Response(200, stream=httpx.ByteStream(raw))


@pytest.fixture
def outbound(monkeypatch):
    monkeypatch.setattr(config, "VAULT_LOCAL_VLM_URL", LOCAL)
    monkeypatch.setattr(config, "VAULT_LOCAL_VLM_MODEL", "test-local-vlm")
    monkeypatch.setattr(config, "VAULT_LOCAL_VLM_API_KEY", "")
    real_client = httpx.Client
    calls = []

    def new_client(handler):
        def connect(**kwargs):
            assert kwargs["trust_env"] is False and kwargs["follow_redirects"] is False

            def capture(request):
                calls.append(request)
                return handler(request)

            return real_client(transport=httpx.MockTransport(capture), **kwargs)

        monkeypatch.setattr(local_compute.httpx, "Client", connect)
        return calls

    def unexpected_public_request(*args, **kwargs):
        pytest.fail("急救卡识图不能调用通用公网模型")

    monkeypatch.setattr(public_ai, "post", unexpected_public_request)
    return new_client


def test_photo_only_generates_a_draft_until_explicit_save(vault_pilot, outbound):
    client, factory, headers, _ = vault_pilot
    me = headers["elder"]
    captured = outbound(lambda _: reply({**FIELDS, "raw_text": MARKER, "confidence_note": MARKER}, fenced=True))
    assert client.post(CONSENT, headers=me, json=AGREE).status_code == 200
    success = client.post(OCR, headers=me, files=files(photo(), photo(28, 16)))
    assert success.status_code == 200, success.text
    assert success.headers["Cache-Control"] == "private, no-store"
    draft = success.json()
    assert {field: draft[field] for field in FIELDS} == FIELDS
    assert draft["local_compute"] is True and MARKER not in success.text
    assert "raw_text" not in draft
    assert len(captured) == 1 and str(captured[0].url) == LOCAL
    assert "Authorization" not in captured[0].headers
    request = loads(captured[0].content)
    assert request["model"] == "test-local-vlm"
    images = request["messages"][0]["content"][:2]
    assert len(images) == 2 and all(item["type"] == "image_url" for item in images)
    for item, size in zip(images, ((30, 20), (28, 16)), strict=True):
        scheme, payload = item["image_url"]["url"].split(",", 1)
        assert scheme == "data:image/jpeg;base64"
        with Image.open(BytesIO(b64decode(payload))) as sent:
            assert sent.format == "JPEG" and sent.size == size and not sent.getexif()
            assert "fixture" not in sent.info
    assert client.get(CAPSULE, headers=me).json()["capsule"] is None
    with factory() as db:
        assert db.scalars(select(VaultCapsule)).first() is None
        assert db.scalars(select(AiCall)).first() is None
        assert db.scalars(select(StoredFile)).first() is None

    confirmed = {**CARD, **FIELDS, "blood_type": "B型", "source": "ocr_confirmed"}
    assert client.put(CAPSULE, headers=me, json=confirmed).json()["capsule"] == confirmed
    assert client.post(OCR, headers=me, files=files(photo())).status_code == 200
    assert client.get(CAPSULE, headers=me).json()["capsule"] == confirmed
    with factory() as db:
        assert FIELDS["conditions"][0].encode() not in db.scalars(select(VaultCapsule)).one().payload_ciphertext


def test_reading_a_photo_requires_pilot_membership_and_current_consent(vault_pilot, outbound):
    client, _, headers, ids = vault_pilot
    calls = outbound(lambda _: reply(FIELDS))
    member = f"{OCR}?member_id={ids['elder']}"
    for who, status in ((None, 401), ("duty", 401), ("outside", 403), ("elder", 403), ("same", 403)):
        assert client.post(member, headers=headers[who] if who else {}, files=files(photo())).status_code == status
    assert client.post(CONSENT, headers=headers["elder"], json=AGREE).status_code == 200
    for who in ("tenant", "child"):
        assert client.post(member, headers=headers[who], files=files(photo())).status_code == 404
    assert not calls
    assert client.post(member, headers=headers["same"], files=files(photo())).status_code == 200
    assert client.delete(CONSENT, headers=headers["elder"]).status_code == 204
    assert client.post(member, headers=headers["same"], files=files(photo())).status_code == 403
    assert len(calls) == 1


@pytest.mark.parametrize("renew", [False, True])
def test_rechecks_consent_before_returning_draft(vault_pilot, outbound, renew):
    client, _, headers, _ = vault_pilot
    me = headers["elder"]
    assert client.post(CONSENT, headers=me, json=AGREE).status_code == 200

    def withdraw_during_inference(_):
        assert client.delete(CONSENT, headers=me).status_code == 204
        if renew:
            assert client.post(CONSENT, headers=me, json=AGREE).status_code == 200
        return reply(FIELDS)

    calls = outbound(withdraw_during_inference)
    result = client.post(OCR, headers=me, files=files(photo()))
    assert result.status_code == 403 and FIELDS["allergies"][0] not in result.text
    assert len(calls) == 1


def test_large_allowed_photo_stays_in_memory(vault_pilot, outbound, monkeypatch):
    client, _, headers, _ = vault_pilot
    me = headers["elder"]
    calls = outbound(lambda _: reply(FIELDS))
    assert client.post(CONSENT, headers=me, json=AGREE).status_code == 200

    def unexpected_rollover(self):
        pytest.fail("病历照片不能滚动到临时磁盘文件")

    monkeypatch.setattr(SpooledTemporaryFile, "rollover", unexpected_rollover)
    size = (750, 600)
    pixels = Random(0).randbytes(size[0] * size[1] * 3)  # noqa: S311 — 合成测试图
    with Image.frombytes("RGB", size, pixels) as image, BytesIO() as buf:
        image.save(buf, "PNG")
        raw = buf.getvalue()
    assert len(raw) > 1024 * 1024
    assert client.post(OCR, headers=me, files=files(raw)).status_code == 200
    assert len(calls) == 1


def test_rejects_unbounded_or_invalid_image_input_before_model(vault_pilot, outbound):
    client, _, headers, _ = vault_pilot
    me = headers["elder"]
    calls = outbound(lambda _: reply(FIELDS))
    assert client.post(CONSENT, headers=me, json=AGREE).status_code == 200
    assert client.post(OCR, headers=me, json={"file_ids": [1]}).status_code == 415
    assert client.post(OCR, headers=me, files=files(b"not an image")).status_code == 415
    assert client.post(OCR, headers=me, files=files(photo(rules.OCR_IMAGE_SIDE + 1, 1))).status_code == 415
    assert client.post(OCR, headers=me, files=files(b"x" * (rules.OCR_IMAGE_BYTES + 1))).status_code == 413
    assert client.post(OCR, headers=me, files=files(photo(), photo(), photo())).status_code == 400
    assert client.post(OCR, headers=me, files=files(b"x" * OCR_REQUEST_BYTES)).status_code == 413
    assert not calls


@pytest.mark.parametrize(
    "endpoint",
    [
        "",
        "https://example.com/v1/chat/completions",
        "http://1.1.1.1/v1/chat/completions",
        "http://169.254.169.254/v1/chat/completions",
        "http://0.0.0.0/v1/chat/completions",
        "http://[::ffff:127.0.0.1]/v1/chat/completions",
        "http://localhost/v1/chat/completions",
        "http://user@127.0.0.1/v1/chat/completions",
        f"{LOCAL}?proxy=other",
        f"{LOCAL}#fragment",
    ],
)
def test_disallowed_endpoint_is_rejected_before_any_connection(vault_pilot, outbound, monkeypatch, endpoint):
    client, _, headers, _ = vault_pilot
    me = headers["elder"]
    calls = outbound(lambda _: pytest.fail("未核验的地址不能收到请求"))
    monkeypatch.setattr(config, "VAULT_LOCAL_VLM_URL", endpoint)
    assert client.post(CONSENT, headers=me, json=AGREE).status_code == 200
    result = client.post(OCR, headers=me, files=files(photo()))
    assert result.status_code == 503 and result.json()["code"] == "unavailable"
    assert not calls


@pytest.mark.parametrize("address", ["127.0.0.1", "10.0.0.7", "172.31.0.3", "192.168.1.4", "[::1]", "[fd00::2]"])
def test_allowed_addresses(address):
    endpoint = f"http://{address}:9801/v1/chat/completions"
    assert str(local_compute.require_local_endpoint(endpoint)) == endpoint


@pytest.mark.parametrize("outcome", ["timeout", "redirect", "unavailable", "invalid", "oversized", "encoded"])
def test_local_failures_do_not_retry_or_fall_back(vault_pilot, outbound, outcome):
    client, _, headers, _ = vault_pilot
    me = headers["elder"]
    assert client.post(CONSENT, headers=me, json=AGREE).status_code == 200

    def respond(request):
        if outcome == "timeout":
            raise httpx.ReadTimeout(MARKER, request=request)
        if outcome == "redirect":
            return httpx.Response(307, headers={"Location": "https://example.com/v1/chat/completions"})
        if outcome == "unavailable":
            return httpx.Response(503, text=MARKER)
        if outcome == "invalid":
            return reply({**FIELDS, "blood_type": MARKER})
        if outcome == "oversized":
            return httpx.Response(200, stream=httpx.ByteStream(b"a" * (local_compute.MAX_REPLY_BYTES + 1)))
        return httpx.Response(200, headers={"Content-Encoding": "gzip"}, stream=httpx.ByteStream(b"gzip data"))

    calls = outbound(respond)
    result = client.post(OCR, headers=me, files=files(photo()))
    assert result.status_code == 502 and result.json()["code"] == "upstream_error"
    assert MARKER not in result.text and result.headers["Cache-Control"] == "private, no-store"
    assert len(calls) == 1 and str(calls[0].url) == LOCAL
