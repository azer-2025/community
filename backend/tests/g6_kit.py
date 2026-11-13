"""私人助理、求职、写作翻译三个测试共用：每次一户新居民、假的大模型（按系统提示词认出是哪种请求）。"""

import json

from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.security import create_resident_token

_seq = iter(range(1, 10000))


def new_resident(tag: str) -> Resident:
    n = next(_seq)
    with TestClient(app), SessionLocal() as db:
        b = Building(name=f"{tag}测试楼{n}")
        house = House(building=b, unit="1", room=f"{n:04d}")
        r = Resident(
            house=house,
            name=f"{tag}居民",
            phone=f"1985{abs(hash(tag)) % 1000:03d}{n:04d}",
            relation="业主",
            activated=True,
        )
        db.add_all([b, house, r])
        db.commit()
        db.refresh(r)
        db.expunge(r)
        return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


class FakeModel:
    """rules 是 [(系统提示词里含的字, 回复)]，回复是 dict 就转成 JSON。没对上的回 default。"""

    def __init__(self, rules: list[tuple[str, object]], default: object = "好的"):
        self.rules = rules
        self.default = default
        self.calls: list[list[dict]] = []
        self.fail = False

    async def __call__(self, messages: list[dict], tools: list[dict]) -> dict:
        self.calls.append(messages)
        if self.fail:
            raise RuntimeError("模型超时")
        system = messages[0]["content"]
        reply = next((r for key, r in self.rules if key in system), self.default)
        return {"content": json.dumps(reply, ensure_ascii=False) if isinstance(reply, dict) else reply}
