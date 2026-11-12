"""物业账单导入（A2-58、A2-59，D-130）：100 户账单导入、对不上的房号列出来不导入、房号的几种写法、金额核对、
前台已收、再导入同一期（待缴的更新、已缴的不改）、预览和确认是同一个文件、只有财务和平台管理员能用。"""

import io
import itertools
from datetime import date

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.bills import Bill
from app.models.houses import Building, House
from app.models.staff import Staff
from app.security import hash_password
from app.services.bills import month_of, period_label, span_of, split_room

PASSWORD = "Bill@2026x"
SERIAL = itertools.count(1)
HEADER = [
    "楼栋",
    "单元",
    "房号",
    "费用类型",
    "计费起月",
    "计费止月",
    "面积",
    "单价",
    "应收",
    "已收",
    "收款日期",
    "到期日",
]


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def staff(c, role: str) -> dict:
    username = f"bill-{role}-{next(SERIAL)}"
    with SessionLocal() as db:
        db.add(Staff(username=username, name=f"{role}测试", role=role, password_hash=hash_password(PASSWORD)))
        db.commit()
    token = c.post("/api/auth/login", json={"username": username, "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def fin(c):
    return staff(c, "finance")


@pytest.fixture
def estate():
    """一栋新楼：4 个单元 × 25 户 = 100 户，房号 0101～2501（楼层 01～25、每层 1 户），面积 80～104 ㎡。"""
    n = next(SERIAL)
    name = f"{90 + n}栋"
    with SessionLocal() as db:
        b = Building(name=name)
        db.add(b)
        db.flush()
        houses = []
        for unit in "1234":
            for floor in range(1, 26):
                h = House(building_id=b.id, unit=unit, room=f"{floor:02d}01", area=79 + floor)
                db.add(h)
                houses.append(h)
        db.commit()
        return {
            "name": name,
            "num": str(90 + n),
            "id": b.id,
            "houses": [(h.id, h.unit, h.room, h.area) for h in houses],
        }


def xlsx(rows: list[list], header: list[str] = HEADER) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.append(header)
    for r in rows:
        ws.append(r)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def form(fee_type="物业服务费", due="2026-11-30"):
    return {"fee_type": fee_type, "due_date": due}


def preview(c, h, data: bytes, name="账单.xlsx", **kw):
    return c.post("/api/bills/import/preview", files={"file": (name, data)}, data=form(**kw), headers=h)


def confirm(c, h, data: bytes, name="账单.xlsx", **kw):
    p = preview(c, h, data, name, **kw)
    assert p.status_code == 200, p.text
    r = c.post(
        "/api/bills/import", files={"file": (name, data)}, data={**form(**kw), "digest": p.json()["digest"]}, headers=h
    )
    assert r.status_code == 200, r.text
    return p.json(), r.json()


def bills_of(building_id: int) -> list[Bill]:
    with SessionLocal() as db:
        return db.scalars(select(Bill).join(House).where(House.building_id == building_id).order_by(Bill.id)).all()


def hundred(estate) -> list[list]:
    """100 户物业服务费，2026 年 10～12 月，1.80 元/㎡·月。"""
    return [
        [
            estate["name"],
            unit,
            room,
            "物业服务费",
            "2026-10",
            "2026-12",
            area,
            1.8,
            round(area * 1.8 * 3, 2),
            0,
            None,
            None,
        ]
        for _, unit, room, area in estate["houses"]
    ]


def test_import_100_households(c, fin, estate):
    rows = hundred(estate)
    rows += [
        [estate["name"], "1", "2601", "物业服务费", "2026-10", "2026-12", 80, 1.8, 432, 0, None, None],  # 没有 26 层
        [None, None, None, "物业服务费", "2026-10", "2026-12", None, None, 100, 0, None, None],  # 没房号
        [estate["name"], "2", "0101", "物业服务费", "2026-10", "2026-12", None, None, 100, 0, None, None],  # 和上面重复
    ]
    p, done = confirm(c, fin, xlsx(rows))
    assert (p["total"], p["added"], p["failed"], p["houses"]) == (103, 100, 3, 100)
    assert (done["added"], done["failed"]) == (100, 3)
    reasons = {x["line"]: x["reasons"][0] for x in done["problems"]}
    assert "房屋台账里找不到" in reasons[102]
    assert "楼栋、单元、房号要填全" in reasons[103] or "房号" in reasons[103]
    assert "同一套房、同一种费用、同一个周期" in reasons[104]
    bills = bills_of(estate["id"])
    assert len(bills) == 100
    first = bills[0]
    assert (first.period_start, first.period_end, first.due_date) == (
        date(2026, 10, 1),
        date(2026, 12, 1),
        date(2026, 11, 30),
    )
    assert first.amount_fen == 43200 and first.status == "unpaid"  # 80㎡ × 1.8 × 3
    assert first.calc == "80㎡ × 1.8 元/㎡·月 × 3 个月 = 432.00 元"
    # 导入记录留着没导入的行
    latest = c.get("/api/bills/imports", headers=fin).json()[0]
    assert (latest["added"], latest["failed"], latest["staff"]) == (100, 3, "finance测试")
    # 列表能按楼栋、状态筛
    listed = c.get(f"/api/bills?building_id={estate['id']}&status=unpaid&size=200", headers=fin).json()
    assert listed["total"] == 100 and listed["items"][0]["period"] == "2026年10–12月"
    assert listed["summary"]["unpaid"] == 100 and listed["summary"]["houses"] == 100
    assert listed["summary"]["unpaid_fen"] == sum(b.amount_fen for b in bills)


def test_room_formats(c, fin, estate):
    """房号的几种写法：楼栋写数字、房号去掉前导 0、整个写在房号一列里。"""
    num, name = estate["num"], estate["name"]
    rows = [
        [num, "1", "101", None, "2026-10", None, None, None, 50, 0, None, None],
        [None, None, f"{num}-1-201", None, "2026年10月", None, None, None, 50, 0, None, None],
        [None, None, f"{name}2单元0301", None, "202610", None, None, None, 50, 0, None, None],
        [f"{num}号楼", "3单元", "0401室", None, "2026/10", None, None, None, 50, 0, None, None],
        [None, None, "随便写的", None, "2026-10", None, None, None, 50, 0, None, None],
    ]
    p = preview(c, fin, xlsx(rows)).json()
    assert [r["status"] for r in p["rows"]] == ["add"] * 4 + ["error"]
    assert [r["house"] for r in p["rows"][:4]] == [
        f"{name}1单元0101",
        f"{name}1单元0201",
        f"{name}2单元0301",
        f"{name}3单元0401",
    ]
    assert p["rows"][0]["period"] == "2026年10月"


def test_checks_each_cell(c, fin, estate):
    name = estate["name"]
    rows = [
        [name, "1", "0101", "车位管理费", "2026-10", None, None, None, 80, 0, None, None],
        [name, "1", "0201", None, "2026-13", None, None, None, 80, 0, None, None],
        [name, "1", "0301", None, "2026-01", "2027-03", None, None, 80, 0, None, None],
        [name, "1", "0401", None, "2026-10", None, None, None, "八十", 0, None, None],
        [name, "1", "0501", None, "2026-10", None, None, None, 80, 90, None, None],
        [name, "1", "0601", None, "2026-10", "2026-12", 85, 1.8, 400, 0, None, None],
        [name, "1", "0701", None, "2026-10", None, None, None, 80, 0, None, "下个月"],
    ]
    p = preview(c, fin, xlsx(rows)).json()
    errors = [r["errors"][0] for r in p["rows"]]
    assert "费用类型「车位管理费」" in errors[0]
    assert "计费起月「2026-13」看不懂" in errors[1]
    assert "一笔账单最长 12 个月，这行是 15 个月" in errors[2]
    assert "应收「八十」不是金额" in errors[3]
    assert "已收不能是负数，也不能多于应收" in errors[4]
    assert "和面积 × 单价 × 3 个月 = 459.00 元对不上" in errors[5]
    assert "到期日「下个月」看不懂" in errors[6]
    assert p["added"] == 0 and bills_of(estate["id"]) == []  # 预览不写库


def test_counter_paid_and_reimport(c, fin, estate):
    """前台已收齐的记成前台已缴；再导入同一期：待缴的更新金额、到期日，已缴的不改，没变化的跳过。"""
    name = estate["name"]
    first = [
        [name, "1", "0101", None, "2026-10", None, None, None, 23.56, 23.56, "2026-11-03", "2026-11-15"],
        [name, "1", "0201", None, "2026-10", None, None, None, 23.56, 10, None, "2026-11-15"],
        [name, "1", "0301", None, "2026-10", None, None, None, 23.56, 0, None, "2026-11-15"],
    ]
    p, _ = confirm(c, fin, xlsx(first), fee_type="公摊水电")
    assert "已在前台收齐" in p["rows"][0]["notes"][0]
    assert "居民还要缴 13.56 元" in p["rows"][1]["notes"][0]
    paid, part, unpaid = bills_of(estate["id"])
    assert (paid.status, paid.paid_via, paid.due_fen) == ("paid", "counter", 0)
    assert (part.status, part.due_fen) == ("unpaid", 1356)

    again = [
        [name, "1", "0101", None, "2026-10", None, None, None, 30, 30, None, "2026-11-15"],  # 已缴：不改
        [name, "1", "0201", None, "2026-10", None, None, None, 23.56, 23.56, "2026-11-10", "2026-11-15"],  # 补齐
        [name, "1", "0301", None, "2026-10", None, None, None, 23.56, 0, None, "2026-11-15"],  # 没变化
    ]
    p, done = confirm(c, fin, xlsx(again), fee_type="公摊水电")
    assert [r["status"] for r in p["rows"]] == ["skip", "update", "skip"]
    assert p["rows"][0]["notes"] == ["已经前台缴了，不改"]
    assert "前台已收 10.00 → 23.56" in p["rows"][1]["notes"][0]
    assert (done["added"], done["updated"], done["skipped"]) == (0, 1, 2)
    paid, part, unpaid = bills_of(estate["id"])
    assert paid.amount_fen == 2356  # 已缴的没被改成 30
    assert (part.status, part.paid_via) == ("paid", "counter")
    assert len(bills_of(estate["id"])) == 3  # 重复导入不会多出账单


def test_confirm_needs_same_file(c, fin, estate):
    data = xlsx(hundred(estate)[:2])
    p = preview(c, fin, data).json()
    other = xlsx(hundred(estate)[:3])
    r = c.post(
        "/api/bills/import", files={"file": ("账单.xlsx", other)}, data={**form(), "digest": p["digest"]}, headers=fin
    )
    assert (r.status_code, r.json()["message"]) == (409, "上传的文件和预览的不是同一个，请重新预览后再导入")
    assert bills_of(estate["id"]) == []


def test_file_and_form_checks(c, fin):
    assert preview(c, fin, b"x", name="a.xls").status_code == 415
    assert preview(c, fin, b"x", name="a.pdf").status_code == 415
    r = preview(c, fin, xlsx([["1栋"]], header=["楼栋", "单元"]))
    assert "表头缺少「房号」「计费起月」「应收」" in r.json()["message"]
    assert preview(c, fin, xlsx([]), due="11月30日").json()["message"] == "到期日要写成 2026-11-30"
    assert "费用类型只能是" in preview(c, fin, xlsx([["1栋"]]), fee_type="停车费").json()["message"]


def test_csv_and_span_column(c, fin, estate):
    """收费软件导出的 CSV（GBK）、计费起止月写在一列。"""
    text = f"楼号,单元,房号,收费项目,计费起止月,应收金额\n{estate['name']},1,0101,物业服务费,2026年10–12月,432.00\n"
    p = preview(c, fin, text.encode("gbk"), name="导出.csv").json()
    assert (p["added"], p["rows"][0]["period"]) == (1, "2026年10–12月")


def test_template_round_trip(c, fin):
    r = c.get("/api/bills/import-template", headers=fin)
    assert r.status_code == 200
    wb = load_workbook(io.BytesIO(r.content))
    assert [c.value for c in wb["账单"][1]] == HEADER
    assert wb.sheetnames == ["账单", "填写说明"]
    p = preview(c, fin, r.content, name="模板.xlsx").json()  # 模板本身能直接导入（示例房号对不上就是错误行）
    assert p["total"] == 2


def test_only_finance_and_admin(c, fin):
    assert c.get("/api/bills/meta", headers=fin).json()["fee_types"] == ["物业服务费", "公摊水电"]
    assert c.get("/api/bills/meta", headers=staff(c, "admin")).status_code == 200
    for role in ("manager", "supervisor", "cs"):
        assert c.get("/api/bills", headers=staff(c, role)).status_code == 403
    assert c.get("/api/bills").status_code == 401


def test_helpers():
    assert split_room("1-2-302") == ("1", "2", "302")
    assert split_room("1栋2单元0302室") == ("1栋", "2", "0302")
    assert span_of("2026-11~2027-01") == (date(2026, 11, 1), date(2027, 1, 1))
    assert [month_of(x) for x in ("2026-01", "2026/1", "2026年1月", "202601", "2026-01-15")] == [date(2026, 1, 1)] * 5
    assert month_of("2026-13") is None
    assert period_label(date(2026, 11, 1), date(2027, 1, 1)) == "2026年11月–2027年1月"
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(Bill)) >= 0
