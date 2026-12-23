"""二期物业助手：通过真实接口和隔离库验证授权、聚合、导出与确认。"""

from datetime import timedelta
from io import BytesIO
from uuid import uuid4

import pytest
from docx import Document
from openpyxl import load_workbook
from test_property_ai import BASE, account, ask, c, confirm

from app.db import SessionLocal
from app.models.alerts import Alert
from app.models.bills import Bill
from app.models.community import CommunityItem, CommunityPost, CommunityTargetReport
from app.models.elders import Elder
from app.models.handoffs import Handoff, HandoffMessage
from app.models.houses import Building, House, Resident
from app.models.parcels import Parcel
from app.services import property_model as model
from app.timeutil import cn_today, utcnow


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    def run(event):
        body = str(model.replay(event))
        assert all(x not in body for x in ("机密原文", "13933335555", "秘密取件码"))
        return model.Response(answer="分析完成", notes=[model.Advice(index=1, reply="收到，请补充发生时间")])

    monkeypatch.setattr(model, "complete", run)


@pytest.fixture
def resident():
    with SessionLocal() as db:
        r = Resident(
            name="机密原文",
            phone="13933335555",
            house=House(building=Building(name=uuid4().hex), unit="3", room="303"),
            activated=True,
        )
        db.add(r)
        db.commit()
        return r.id, r.house_id


def test_snapshot():
    h = account("manager")
    a = ask(h, "导出本周工作报表")
    assert a["exportable"] and "缴费" not in str(a)
    url = BASE + f"/reports/{a['id']}/"
    assert c.get(url + "xlsx", headers=account("manager")).status_code == 404
    assert c.get(url + "xlsx", headers=account("finance")).status_code == 403
    book = load_workbook(BytesIO(c.get(url + "xlsx", headers=h).content))
    doc = Document(BytesIO(c.get(url + "docx", headers=h).content))
    assert str(book.active["B4"].value) == doc.tables[0].cell(1, 1).text
    assert book.active["A2"].value == a["scope"]
    assert c.get(url + "pdf", headers=h).content.startswith(b"%PDF-")
    assert not ask(account("station"), "今日简报")["exportable"]
    assert "报修" not in str(ask(account("finance"), "待办"))


@pytest.mark.parametrize(
    ("role", "q"),
    [
        ("station", "工单"),
        ("finance", "社区举报"),
        ("manager", "物业费"),
        ("manager", "人工客服"),
        ("cs", "告警"),
        ("manager", "帖子审核"),
        ("duty", "快递"),
    ],
)
def test_role(role, q):
    assert c.post(BASE + "/ask", headers=account(role), json={"question": q}).status_code == 403


def test_station():
    h = account("station")
    with SessionLocal() as db:
        p = Parcel(
            tracking_no=uuid4().hex, phone_tail="5555", pickup_code="秘密取件码", in_at=utcnow() - timedelta(hours=73)
        )
        db.add(p)
        db.commit()
        key = p.id
    q = f"滞留快递 #{key}"
    a = ask(h, q)["cards"][0]
    assert "秘密取件码" not in str(a)
    assert confirm(h, a["actions"][1], note="外包装破损").status_code == 200
    assert confirm(h, a["actions"][0], note="重复").status_code == 409
    a = ask(h, f"异常件 #{key}")["cards"][0]
    assert confirm(h, a["actions"][1], note="已核实").status_code == 200
    with SessionLocal() as db:
        assert db.get(Parcel, key).status == "waiting"


def test_support(resident):
    h = account("cs")
    with SessionLocal() as db:
        row = Handoff(
            resident_id=resident[0], reason="报修", messages=[HandoffMessage(sender="resident", text="漏水机密原文")]
        )
        db.add(row)
        db.commit()
        key = row.id
    q = f"人工客服 #{key}"
    assert confirm(h, ask(h, q)["cards"][0]["actions"][0]).status_code == 200
    assert not ask(account("cs"), q)["cards"]
    a = ask(h, q)["cards"][0]
    assert "漏水" in a["title"]
    with SessionLocal() as db:
        db.add(HandoffMessage(handoff_id=key, sender="resident", text="新消息"))
        db.commit()
    assert confirm(h, a["actions"][0], note="旧回复").status_code == 409
    assert confirm(h, ask(h, q)["cards"][0]["actions"][0], note="请补充时间").status_code == 200
    with SessionLocal() as db:
        assert db.get(Handoff, key).messages[-1].text == "请补充时间"


def test_review(resident):
    h = account("manager")
    with SessionLocal() as db:
        row = CommunityItem(owner_id=resident[0], title="先付定金机密原文", status="available")
        post = CommunityPost(resident_id=resident[0], kind="note", title="微信13933335555")
        db.add_all([row, post])
        db.flush()
        db.add(CommunityTargetReport(target_type="item", target_id=row.id, resident_id=resident[0], reason="fake"))
        db.commit()
        key, pid = row.id, post.id
    a = ask(h, f"商品举报 #{key}")["cards"][0]
    assert "高风险交易" in a["detail"] and "虚假信息" in a["detail"]
    assert confirm(h, a["actions"][0]).status_code == 200
    cs = account("cs")
    assert confirm(cs, ask(cs, f"审核帖子 #{pid}")["cards"][0]["actions"][0]).status_code == 200
    with SessionLocal() as db:
        assert db.get(CommunityItem, key).status == "off"
        assert db.get(CommunityPost, pid).hidden == "staff"


def test_money(resident):
    h = account("finance")
    month = cn_today().replace(day=1)
    with SessionLocal() as db:
        b = Bill(
            house_id=resident[1],
            fee_type="物业服务费",
            period_start=month,
            period_end=month,
            amount_fen=10101,
            counter_paid_fen=100,
            due_date=cn_today() - timedelta(days=1),
        )
        db.add(b)
        db.commit()
        key = b.id
    data = ask(h, f"本月逾期物业费 #{key}")
    assert "100.01" in data["cards"][0]["detail"]
    assert "100.01" in data["cards"][1]["detail"]


def test_care(resident):
    h = account("duty")
    with SessionLocal() as db:
        e = Elder(
            house_id=resident[1],
            name="机密原文",
            age=78,
            health_note="机密原文",
            consent_at=utcnow(),
            checkin_time="00:00",
        )
        db.add(e)
        db.flush()
        a = Alert(elder_id=e.id, kind="sos")
        db.add(a)
        db.commit()
        key, aid = e.id, a.id
    q = f"未报平安 #{key}"
    assert ask(h, q)["total"] == 1
    assert "紧急呼救" in ask(h, f"告警 #{aid}")["cards"][0]["title"]
    with SessionLocal() as db:
        e = db.get(Elder, key)
        e.away_from = e.away_to = cn_today()
        db.commit()
    assert not ask(h, q)["cards"]


def test_parcel_calendar_and_pagination():
    from datetime import date

    from app.timeutil import cn_day_start

    h = account("station")
    start = cn_day_start(date(2024, 2, 29))
    with SessionLocal() as db:
        for n in range(-1, 11):
            done = n in (0, 1)
            db.add(
                Parcel(
                    tracking_no=uuid4().hex,
                    phone_tail="5555",
                    pickup_code="秘密取件码",
                    in_at=start + timedelta(seconds=n if n < 9 else 86390 + n),
                    status=("picked" if n == 0 else "returned") if done else "waiting",
                    out_at=start + timedelta(days=1) if done else None,
                )
            )
        db.commit()
    q = "帮我查一下2024年2月29日入库了多少快递"
    a = ask(h, q)
    assert "共 10 件" in a["answer"] and a["total"] == 10 and a["next_offset"] == 8
    b = ask(h, q, previous=a["id"], offset=8)
    assert len({x["title"] for x in a["cards"] + b["cards"]}) == 10
    assert ask(h, "那2024-03-01呢", previous=a["id"])["total"] == 1
    assert ask(h, "2024/03/01出库多少快递")["total"] == 2
    assert "共 0 件" in ask(h, "2024年2月26号入库多少件")["answer"]
    assert c.post(BASE + "/ask", headers=h, json={"question": "2024年2月30日入库多少件"}).status_code == 400
