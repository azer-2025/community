"""儿童学习服务（口语陪练、作文批改、绘本伴读、学情周报，D-135）测试共用：居民、儿童令牌、内存对象存储、假模型。

模型、听写、认字、生图一律换成假的，不连外网、不花钱；时间固定在北京时间白天（不被「夜间不能用」锁住）。
"""

import itertools
import json
from collections.abc import Callable
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.security import create_resident_token
from app.services import study
from app.storage import client as storage

DAY = datetime(2026, 11, 11, 2, 0, tzinfo=UTC).replace(tzinfo=None)  # 北京时间周三 10:00
_seq = itertools.count(1)


class FakeModel:
    """假的 DeepSeek：按系统提示词里的一句话认出是哪个任务，回对应的 JSON 或文字。calls 记下每次的 messages。"""

    def __init__(self, routes: dict[str, Callable[[list[dict]], object]]):
        self.routes = routes
        self.calls: list[list[dict]] = []

    async def __call__(self, messages: list[dict], tools: list[dict]) -> dict:
        self.calls.append(messages)
        system = messages[0]["content"]
        for key, make in self.routes.items():
            if key in system:
                got = make(messages)
                return {"content": got if isinstance(got, str) else json.dumps(got, ensure_ascii=False)}
        raise AssertionError(f"没想到的模型调用：{system[:60]}")


@pytest.fixture(autouse=True)
def daytime(monkeypatch):
    monkeypatch.setattr(study, "clock", lambda: DAY)


@pytest.fixture
def keys(monkeypatch):
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "test-key")


@pytest.fixture
def files(monkeypatch) -> dict[str, bytes]:
    """对象存储换成内存里的字典：直传就是往字典里放。"""
    mem: dict[str, bytes] = {}
    monkeypatch.setattr(storage, "presign_upload", lambda b, key, ct, size: {"url": "mem://", "fields": {"key": key}})

    def inspect(b, key):
        if key not in mem:
            return None
        head = mem[key][:16]
        kind = "audio/wav" if head[:4] == b"RIFF" else "image/png" if head[:4] == b"\x89PNG" else "image/jpeg"
        return storage.Stored(len(mem[key]), kind, head)

    monkeypatch.setattr(storage, "inspect", inspect)
    monkeypatch.setattr(storage, "delete", lambda b, key: mem.pop(key, None))
    monkeypatch.setattr(storage, "read", lambda b, key: mem[key])
    monkeypatch.setattr(storage, "put_bytes", lambda b, key, data, ct: mem.__setitem__(key, data))
    monkeypatch.setattr(storage, "temp_link", lambda b, key, expires=600: f"https://files.test/{key}")
    return mem


@pytest.fixture
def c():
    with TestClient(app) as client_:
        yield client_


def make_people(tag: str) -> dict[str, Resident]:
    """A 房一位家长、一位同户家属；B 房一位业主。手机号按 tag 区分，各测试文件不撞。"""
    n = next(_seq)
    with TestClient(app), SessionLocal() as db:
        building = Building(name=f"{tag}测试楼{n}")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0101"), House(building=building, unit="1", room="0102")
        base = 19000000000 + sum(map(ord, tag)) % 1000 * 10000 + n * 10
        rows = {
            "parent": Resident(house=a, name="家长", phone=str(base + 1), relation="业主", activated=True),
            "family": Resident(house=a, name="家属", phone=str(base + 2), relation="家属", activated=True),
            "other": Resident(house=b, name="别户", phone=str(base + 3), relation="业主", activated=True),
        }
        db.add_all([a, b, *rows.values()])
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def new_child(c, parent, grade: str = "三年级") -> int:
    r = c.post(
        "/api/study/children",
        json={"nickname": "小测", "grade": grade, "daily_minutes": 60, "consent": True},
        headers=auth(parent),
    )
    assert r.status_code == 200, r.text
    return r.json()["id"]


def kid(c, parent, grade: str = "三年级") -> tuple[int, dict[str, str]]:
    """建一个孩子、开儿童模式，返回 (孩子编号, 儿童令牌请求头)。"""
    child_id = new_child(c, parent, grade)
    r = c.post(f"/api/study/children/{child_id}/kids-mode", headers=auth(parent))
    assert r.status_code == 200, r.text
    return child_id, bearer(r.json()["token"])


def upload(c, files: dict[str, bytes], path: str, headers: dict, data: bytes, content_type: str) -> int:
    """申请直传 → 往内存存储里放 → 返回 file_id（确认由业务接口做）。"""
    r = c.post(path, json={"filename": "f", "content_type": content_type, "size": len(data)}, headers=headers)
    assert r.status_code == 200, r.text
    files[r.json()["fields"]["key"]] = data
    return r.json()["id"]


def lock_up(monkeypatch):
    """把时间拨到北京时间夜里 23 点：儿童服务都该锁定。"""
    monkeypatch.setattr(study, "clock", lambda: DAY.replace(hour=15))
