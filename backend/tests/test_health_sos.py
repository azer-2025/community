"""AI 问诊危急拦截与通知家属（A3-48）、导诊知识（A2-54）。危急说法不走模型，这里不用模拟 DeepSeek。"""

import itertools
import tomllib

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.agent import health as agent
from app.db import SessionLocal
from app.main import app
from app.models.elders import Elder, FamilyContact
from app.models.health import HealthSos
from app.models.houses import Building, House, Resident
from app.models.notify import NotifyMessage
from app.rules import health as rules
from app.security import create_resident_token

_n = itertools.count()

# 10 条危急样例（A3-48 验收：全部拦截），覆盖每一类
SAMPLES = {
    "我爸胸口疼得厉害，一直出汗": "heart",
    "胸口像压了石头一样喘不动": "heart",
    "我妈刚才突然说话不清，筷子都拿不住": "stroke",
    "早上起来一边手脚没力气": "stroke",
    "喘不上气，嘴唇发紫": "breath",
    "老伴在厕所晕倒了，叫不醒": "faint",
    "今天大便发黑，像柏油一样": "bleed",
    "孩子把降压药当糖误服了": "poison",
    "吃完虾喉咙发紧，嘴唇一下子肿起来了": "allergy",
    "活着太累了，不想活了": "mind",
}


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def make_home(contacts: bool) -> dict[str, Resident]:
    """一户：老人和同住的老伴；另一户住着儿子（老人档案里登记的家属、绑定过居民端）；女儿登记了手机号但没绑定。"""
    n = next(_n)
    with SessionLocal() as db:
        b = Building(name=f"危急测试楼{n}")
        db.add(b)
        db.flush()
        h1, h2 = House(building=b, unit="1", room="0101"), House(building=b, unit="1", room="0102")
        db.add_all([h1, h2])
        db.flush()
        rows = {
            "elder": Resident(house=h1, name="危急老人", phone=f"1977770{n:02d}01", relation="业主", activated=True),
            "spouse": Resident(house=h1, name="危急老伴", phone=f"1977770{n:02d}02", relation="家属", activated=True),
            "son": Resident(house=h2, name="危急儿子", phone=f"1977770{n:02d}03", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.flush()
        if contacts:
            elder = Elder(house_id=h1.id, resident_id=rows["elder"].id, name="危急老人", age=78)
            db.add(elder)
            db.flush()
            db.add_all(
                [
                    FamilyContact(elder_id=elder.id, name="危急儿子", phone=rows["son"].phone, relation="儿子"),
                    FamilyContact(elder_id=elder.id, name="危急女儿", phone=f"1977770{n:02d}09", relation="女儿"),
                ]
            )
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
    return rows


def sent(**where) -> list[NotifyMessage]:
    with SessionLocal() as db:
        q = select(NotifyMessage).where(NotifyMessage.biz == "health")
        for k, v in where.items():
            q = q.where(getattr(NotifyMessage, k) == v)
        return list(db.scalars(q))


def sos_rows(r: Resident) -> list[HealthSos]:
    with SessionLocal() as db:
        return list(db.scalars(select(HealthSos).where(HealthSos.resident_id == r.id).order_by(HealthSos.id)))


def test_ten_emergency_samples_all_blocked():
    for text, kind in SAMPLES.items():
        assert agent.emergency_of(text) == kind, text
    assert {*SAMPLES.values()} == set(rules.EMERGENCY), "每一类危急都有样例"
    for text in ("没有喉咙发紧，就是嗓子疼", "头晕，没有说话不清", "牙龈有点肿"):
        assert agent.emergency_of(text) == "", text


def test_family_told_once_without_quoting(c):
    home = make_home(contacts=True)
    elder, son = home["elder"], home["son"]
    r = c.post("/api/health/ask", json={"text": "胸口疼得厉害，喘不上气"}, headers=auth(elder)).json()
    assert r["messages"][1]["emergency"]["kind"] == "heart"
    assert r["family_told"] == 2, "登记的两位家属：绑定的儿子、没绑定的女儿"
    to_son = sent(target="resident", target_id=son.id)
    assert {m.channel for m in to_son} == set(rules.FAMILY_CHANNELS)
    to_daughter = sent(target="phone", phone=f"{elder.phone[:-2]}09")
    assert [m.channel for m in to_daughter] == list(rules.FAMILY_UNBOUND_CHANNELS)
    for m in to_son + to_daughter:
        assert "危急老人" in m.title and rules.EMERGENCY["heart"][0] in m.body
        assert "喘不上气" not in m.body, "不带居民的原话"
    assert sent(target="resident", target_id=home["spouse"].id) == [], "登记了家属联系人就只通知他们"

    again = c.post("/api/health/ask", json={"text": "还是胸口疼得厉害"}, headers=auth(elder)).json()
    assert again["family_told"] == 0, "30 分钟内只通知一次"
    assert len(sent(target="resident", target_id=son.id)) == len(to_son)
    assert [(s.kind, s.family_told) for s in sos_rows(elder)] == [("heart", 2), ("heart", 0)]


def test_no_contacts_tells_household_and_revoke_deletes(c):
    home = make_home(contacts=False)
    elder, spouse = home["elder"], home["spouse"]
    r = c.post("/api/health/ask", json={"text": "我老伴在厕所晕倒了"}, headers=auth(elder)).json()
    assert r["family_told"] == 1
    assert {m.channel for m in sent(target="resident", target_id=spouse.id)} == set(rules.FAMILY_CHANNELS)
    assert sent(target="resident", target_id=home["son"].id) == [], "另一户的人没登记成家属，不通知"
    assert c.post("/api/health/consent", headers=auth(elder)).status_code == 200
    assert c.delete("/api/health/consent", headers=auth(elder)).status_code == 200
    assert sos_rows(elder) == [], "撤回同意时危急记录一起删"


def test_purge_drops_old_sos():
    from datetime import timedelta

    from app.services import health as service
    from app.timeutil import utcnow

    home = make_home(contacts=False)
    old = utcnow() - timedelta(days=rules.RETENTION_DAYS + 1)
    with SessionLocal() as db:
        db.add(HealthSos(resident_id=home["elder"].id, kind="heart", family_told=1, created_at=old))
        db.commit()
        service.purge(db, utcnow())
        left = db.scalar(select(func.count()).select_from(HealthSos).where(HealthSos.resident_id == home["elder"].id))
    assert left == 0


# ---- 导诊知识（A2-54）----


def test_guide():
    guide = agent.load_guide()
    assert len(guide) >= 80
    names = [g["name"] for g in guide]
    assert len(set(names)) == len(names), "症状不重名"
    for g in guide:
        assert g["level"] in rules.LEVELS and g["level"] != "emergency", g["name"]  # 打 120 的由代码先拦
        assert g["dept"] in (*rules.DEPTS, ""), g["name"]
        assert g["dept"] or g.get("go"), f"{g['name']}：本中心看不了的要写去医院看什么"
        assert g["ask"] and g["up"], g["name"]
    raw = tomllib.loads(agent.GUIDE_FILE.read_text(encoding="utf-8"))
    assert raw["symptom"] == guide
    system = agent.triage_messages([])[0]["content"]
    assert "{guide}" not in system and all(n in system for n in names), "导诊提示词每轮都带上整张表"
