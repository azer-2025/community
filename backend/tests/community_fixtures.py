"""邻里社区、附近商圈测试共用：居民、对象存储换成字典、直传一张照片。"""

import io

from PIL import Image

from app.storage import client as storage

FILES: dict[str, bytes] = {}


def jpeg(w: int = 800, h: int = 600, color=(120, 160, 200)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (w, h), color).save(out, "JPEG")
    return out.getvalue()


def fake_storage(monkeypatch) -> dict[str, bytes]:
    FILES.clear()
    monkeypatch.setattr(storage, "presign_upload", lambda b, key, ct, size: {"url": "mem://", "fields": {"key": key}})
    monkeypatch.setattr(
        storage,
        "inspect",
        lambda b, key: storage.Stored(len(FILES[key]), "image/jpeg", FILES[key][:16]) if key in FILES else None,
    )
    monkeypatch.setattr(storage, "put_bytes", lambda b, key, data, ct: FILES.__setitem__(key, data))
    monkeypatch.setattr(storage, "read", lambda b, key: FILES[key])
    monkeypatch.setattr(storage, "temp_link", lambda b, key, expires=600: f"mem://{key}")
    monkeypatch.setattr(storage, "delete", lambda b, key: FILES.pop(key, None))
    return FILES


def upload(c, path: str, headers: dict, data: bytes | None = None) -> int:
    """像浏览器一样：申请直传 → 传上去，返回 file_id。"""
    data = data or jpeg()
    r = c.post(path, json={"filename": "a.jpg", "content_type": "image/jpeg", "size": len(data)}, headers=headers)
    assert r.status_code == 200, r.text
    FILES[r.json()["fields"]["key"]] = data
    return r.json()["id"]
