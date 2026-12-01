"""房屋居民导入（B2-12～B2-15）：模板、逐行校验、预览不写库、确认写入、结果报告。"""

import io

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.staff import OperationLog
from app.rules.houses import IMPORT_MAX_ROWS
from app.services.houses import HEADER

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def mgr(c):
    token = c.post("/api/auth/login", json={"username": "guanjia", "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def xlsx(rows: list[list], header: list[str] = HEADER) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.append(header)
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def preview(c, mgr, data: bytes, name: str = "物业表.xlsx"):
    return c.post("/api/houses/import/preview", files={"file": (name, data)}, headers=mgr)


def confirm(c, mgr, data: bytes, digest: str, name: str = "物业表.xlsx"):
    return c.post("/api/houses/import", files={"file": (name, data)}, data={"digest": digest}, headers=mgr)


def counts(building: str) -> tuple[int, int]:
    with SessionLocal() as db:
        houses = db.scalar(select(func.count(House.id)).join(Building).where(Building.name == building))
        residents = db.scalar(
            select(func.count(Resident.id)).join(House).join(Building).where(Building.name == building)
        )
    return houses, residents


def test_template_downloads_as_xlsx(c, mgr):
    r = c.get("/api/houses/import-template", headers=mgr)
    assert r.status_code == 200 and r.content[:2] == b"PK"
    assert "filename*=UTF-8''" in r.headers["content-disposition"]
    wb = load_workbook(io.BytesIO(r.content))
    data, guide = wb.worksheets
    assert [cell.value for cell in data[1]] == HEADER
    assert data.max_row == 1 or all(cell.value is None for cell in data[2])  # 数据表没有示例，免得被一起导入
    assert data["C2"].number_format == "@" and data["F2"].number_format == "@"  # 房号、手机号是文本
    assert guide.title == "填写说明"
    assert c.get("/api/houses/import-template", headers={}).status_code == 401


def test_errors_give_reasons_and_preview_writes_nothing(c, mgr):
    before = counts("7栋")
    rows = [
        ["7栋", "1", "0101", 88, "甲", "13900000001", "业主"],  # 2 新房屋 + 业主
        ["7栋", "1单元", "0101", "", "乙", "139 0000 0002", ""],  # 3 单元写法、手机号空格都认；关系默认家属
        ["7栋", "1", "0101", 90, "丙", "13900000003", "家属"],  # 4 同一房屋面积不一样
        ["7栋", "1", "0101", "", "丁", "13900000001", "家属"],  # 5 和第 2 行重复
        ["7栋", "", "0102", "", "戊", "13900000004", "业主"],  # 6 单元没填
        ["7栋", "1", "0102", "", "己", "123", "业主"],  # 7 手机号不对
        ["7栋", "1", "0102", "", "庚", "", "业主"],  # 8 有姓名没手机号
        ["7栋", "1", "0102", "", "辛", "13900000005", "房东"],  # 9 关系不对
        [7, 2, 201, "", "", "", ""],  # 10 只登记空房屋；楼栋补「栋」，房号是数字要提醒
        [],  # 空行跳过
        ["7栋", "2", "201", "", "", "", ""],  # 12 和第 10 行同一房屋
    ]
    r = preview(c, mgr, xlsx(rows))
    assert r.status_code == 200, r.text
    body = r.json()
    by_line = {row["line"]: row for row in body["rows"]}
    assert set(by_line) == {2, 3, 4, 5, 6, 7, 8, 9, 10, 12}
    status = {line: row["status"] for line, row in by_line.items()}
    assert status == {2: "add", 3: "add", 4: "error", 5: "error", 6: "error", 7: "error", 8: "error", 9: "error",
                      10: "add", 12: "skip"}  # fmt: skip
    assert by_line[2]["new_house"] and not by_line[3]["new_house"]
    assert by_line[3]["unit"] == "1" and by_line[3]["phone"] == "13900000002" and by_line[3]["relation"] == "家属"
    assert "面积不一样" in by_line[4]["errors"][0] and "第 2 行" in by_line[4]["errors"][0]
    assert "和第 2 行重复" in by_line[5]["errors"][0]
    assert by_line[6]["errors"] == ["单元没填"]
    assert "11 位" in by_line[7]["errors"][0]
    assert by_line[8]["errors"] == ["填了姓名没填手机号"]
    assert "关系「房东」" in by_line[9]["errors"][0]
    assert by_line[10]["building"] == "7栋" and "开头的 0" in by_line[10]["notes"][0]
    assert {k: body[k] for k in ("total", "houses", "residents", "skipped", "errors")} == {
        "total": 10,
        "houses": 2,
        "residents": 2,
        "skipped": 1,
        "errors": 6,
    }
    assert counts("7栋") == before  # 预览不写库


def test_confirm_writes_only_after_preview(c, mgr):
    data = xlsx([["8栋", "1", "0101", 88, "甲", "13900000011", "业主"], ["8栋", "1", "0101", "", "乙", "1", ""]])
    assert c.post("/api/houses/import", files={"file": ("a.xlsx", data)}, headers=mgr).status_code == 422  # 没预览
    assert confirm(c, mgr, data, "0" * 64).status_code == 409  # 指纹对不上
    assert counts("8栋") == (0, 0)

    digest = preview(c, mgr, data).json()["digest"]
    r = confirm(c, mgr, data, digest)
    assert r.status_code == 200, r.text
    result = r.json()
    assert (result["houses"], result["residents"], result["errors"]) == (1, 1, 1)
    assert [row["line"] for row in result["rows"]] == [3]  # 结果报告列出没导入的行和原因
    assert counts("8栋") == (1, 1)
    with SessionLocal() as db:
        log = db.scalars(select(OperationLog).order_by(OperationLog.id.desc())).first()
    assert log.action == "house_import" and log.target == "物业表.xlsx" and "居民 1 人" in log.detail

    # 再导一次同一个文件：已登记的跳过，不重复加
    again = preview(c, mgr, data).json()
    assert (again["houses"], again["residents"], again["skipped"]) == (0, 0, 1)
    assert "已登记" in again["rows"][0]["notes"][0]


def test_csv_and_bad_files(c, mgr):
    text = "楼栋,单元,房号,面积,姓名,手机号,关系\n9栋,1,0101,88,测试甲,13900000021,业主\n"
    for raw in (text.encode("utf-8-sig"), text.encode("gbk")):
        r = preview(c, mgr, raw, "h.csv")
        assert r.status_code == 200 and r.json()["residents"] == 1

    def problem(data: bytes, name: str = "物业表.xlsx") -> str:
        r = preview(c, mgr, data, name)
        assert r.status_code == 400
        return r.json()["detail"]

    assert ".xlsx" in problem(b"x", "old.xls")
    assert "只能导入" in problem(b"x", "a.txt")
    assert "读不了" in problem(b"not a zip")
    assert "缺少「手机号」" in problem(
        xlsx([["9栋", "1", "1"]], header=["楼栋", "单元", "房号", "面积", "姓名", "关系"])
    )
    assert "没有数据" in problem(xlsx([]))
    too_many = xlsx([["9栋", "1", str(i), "", "", "", ""] for i in range(IMPORT_MAX_ROWS + 1)])
    assert f"最多导入 {IMPORT_MAX_ROWS} 行" in problem(too_many)


def test_columns_by_header_name(c, mgr):
    """列顺序和模板不一样、写「手机」也认，多出来的列不管。"""
    header = ["备注", "姓名", "手机", "楼栋", "单元", "房号", "面积", "关系"]
    r = preview(c, mgr, xlsx([["x", "甲", "13900000031", "9栋", "3", "0101", "", "租户"]], header=header))
    row = r.json()["rows"][0]
    assert row["status"] == "add" and row["relation"] == "租户" and row["phone"] == "13900000031"


def test_only_managers(c):
    cs = c.post("/api/auth/login", json={"username": "kefu", "password": PASSWORD}).json()["token"]
    r = preview(c, {"Authorization": f"Bearer {cs}"}, xlsx([["9栋", "1", "0101", "", "", "", ""]]))
    assert r.status_code == 403


def test_add_resident_checks_relation(c, mgr):
    house = c.get("/api/houses?size=1", headers=mgr).json()["items"][0]
    r = c.post(
        "/api/houses/residents",
        json={"house_id": house["id"], "name": "测试", "phone": "13900000041", "relation": "房东"},
        headers=mgr,
    )
    assert r.status_code == 422 and "关系只能是" in r.text
