"""政策 Excel 导入（B2-39）：首批政策整份导入、按编号覆盖、出错整条不导入、先预览再写入。"""

import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.policy import Policy, PolicyCondition
from app.services.policy import SHEETS

WAVE1 = Path(__file__).resolve().parents[2] / "docs" / "policy-data" / "policies-wave1.xlsx"
PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def mgr(c):
    token = c.post("/api/auth/login", json={"username": "guanjia", "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def preview(c, mgr, data: bytes, name: str = "政策.xlsx"):
    return c.post("/api/policies/import/preview", files={"file": (name, data)}, headers=mgr)


def confirm(c, mgr, data: bytes, digest: str, name: str = "政策.xlsx"):
    return c.post("/api/policies/import", files={"file": (name, data)}, data={"digest": digest}, headers=mgr)


def workbook(policies: list[dict], conditions=(), materials=(), channels=()) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    for (name, columns), rows in zip(SHEETS.items(), (policies, conditions, materials, channels), strict=True):
        ws = wb.create_sheet(name)
        ws.append([col.title for col in columns])
        for row in rows:
            ws.append([row.get(col.title, "") for col in columns])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def policy_row(code: str, **changes) -> dict:
    row = {
        "编号": code, "名称": "测试政策", "对象": "居民", "主题": "补贴", "一句话": "测试用",
        "对象条件": "测试", "补贴标准": "每月 100 元", "生效日期": "2026-01-01", "区域": "武汉市",
        "发文机关": "武汉市民政局", "来源": "S08", "原文链接": "https://mzj.wuhan.gov.cn/", "有效性依据": "测试",
        "整理人": "B", "整理日期": "2026-11-05", "状态": "待核对",
    }  # fmt: skip
    return {**row, **changes}


def test_wave1_imports_whole(c, mgr):
    """docs/policy-data 里的首批政策（居民 44 条、企业 22 条）一条不错地导入；居民政策至少 30 条有结构化条件。

    演示数据（seed/policy.py）已经导入过一次，所以这里全部是「覆盖」；状态照文件改回「待核对」，测完再按演示数据恢复。
    """
    data = WAVE1.read_bytes()
    r = preview(c, mgr, data, WAVE1.name)
    assert r.status_code == 200, r.text
    p = r.json()
    bad = [(i["code"], i["problems"]) for i in p["items"] if i["problems"]]
    assert not bad and not p["orphans"]
    assert (p["total"], p["new"] + p["replace"], p["errors"]) == (66, 66, 0)
    with SessionLocal() as db:
        before = dict(db.execute(select(Policy.code, Policy.status).where(Policy.code.like("_00%"))).all())
        assert before["R0001"] == "上架"  # 预览不写库：还是演示数据里的状态

    result = confirm(c, mgr, data, p["digest"], WAVE1.name).json()
    assert (result["new"] + result["replace"], result["errors"], result["pushed"]) == (66, 0, 0)
    with SessionLocal() as db:
        residents = db.scalars(select(Policy).where(Policy.audience == "居民", Policy.code.like("R00%"))).all()
        assert len(residents) == 44
        assert sum(1 for x in residents if x.conditions) >= 30  # B2-41
        enterprises = db.scalars(select(Policy).where(Policy.audience == "企业", Policy.code.like("E00%"))).all()
        assert len(enterprises) == 22
        assert sum(1 for x in enterprises if x.conditions) >= 15  # B2-65
        r1 = db.scalar(select(Policy).where(Policy.code == "R0001"))
        assert r1.amount == 500 and r1.effective_from.isoformat() == "2020-01-01" and r1.status == "待核对"
        assert [(x.field, x.op, x.value) for x in r1.conditions][0] == ("年龄", "≥", "80")
        assert r1.channels and r1.materials

    # 再导一次：全部覆盖，条件不会重复
    again = preview(c, mgr, data, WAVE1.name).json()
    assert (again["new"], again["replace"]) == (0, 66)
    confirm(c, mgr, data, again["digest"], WAVE1.name)
    with SessionLocal() as db:
        r1 = db.scalar(select(Policy).where(Policy.code == "R0001"))
        assert db.scalar(select(func.count()).where(PolicyCondition.policy_id == r1.id)) == 2
        for p in db.scalars(select(Policy).where(Policy.code.in_(before))):  # 恢复演示数据的状态，别的测试要用
            p.status = before[p.code]
        db.commit()


def test_error_skips_whole_policy(c, mgr):
    data = workbook(
        [policy_row("R9301"), policy_row("R9302"), policy_row("R9301", 名称="重复"), policy_row("E9303", 对象="居民")],
        conditions=[
            {"编号": "R9302", "字段": "年龄", "比较": "≥", "值": "老"},
            {"编号": "R9301", "字段": "年龄", "比较": "≥", "值": "60"},
            {"编号": "R9999", "字段": "年龄", "比较": "≥", "值": "60"},
        ],
        channels=[{"编号": "R9301", "方式": "线下", "名称": "社区"}],
    )
    p = preview(c, mgr, data).json()
    items = {i["code"]: i for i in p["items"]}
    assert items["R9301"]["action"] == "error"
    assert items["R9301"]["problems"][0] == {"sheet": "政策", "line": 4, "message": "编号 R9301 和第 2 行重复"}
    assert items["R9302"]["action"] == "error" and items["R9302"]["problems"][0]["sheet"] == "条件"
    assert "居民政策是 R 加 4 位数字" in items["E9303"]["problems"][0]["message"]
    assert p["orphans"] == [{"sheet": "条件", "line": 4, "message": "编号「R9999」在政策表里没有"}]
    assert (p["new"], p["errors"]) == (0, 3)


def test_published_in_file_needs_review_and_channel(c, mgr):
    data = workbook(
        [policy_row("R9311", 状态="上架"), policy_row("R9312", 状态="上架", 核对="社区 2026-11-20 已核对")],
        channels=[{"编号": "R9312", "方式": "线上", "名称": "湖北政务服务网"}],
    )
    p = preview(c, mgr, data).json()
    items = {i["code"]: i for i in p["items"]}
    assert "状态写的上架，但还没填核对情况" in items["R9311"]["problems"][0]["message"]
    assert items["R9312"]["action"] == "new"
    assert confirm(c, mgr, data, "0" * 64).status_code == 409
    assert c.post("/api/policies/import", files={"file": ("a.xlsx", data)}, headers=mgr).status_code == 422
    r = confirm(c, mgr, data, p["digest"]).json()
    assert (r["new"], r["errors"]) == (1, 1) and [i["code"] for i in r["items"]] == ["R9311"]


def test_bad_files(c, mgr):
    def problem(data: bytes, name: str = "政策.xlsx") -> str:
        r = preview(c, mgr, data, name)
        assert r.status_code == 400
        return r.json()["detail"]

    assert ".xlsx" in problem(b"x", "a.csv")
    assert "读不了" in problem(b"not zip")
    wb = Workbook()
    wb.active.title = "Sheet1"
    buf = io.BytesIO()
    wb.save(buf)
    assert "没有「政策」工作表" in problem(buf.getvalue())
    assert "没有数据" in problem(workbook([]))


def test_template(c, mgr):
    r = c.get("/api/policies/import-template", headers=mgr)
    assert r.status_code == 200 and "filename*=UTF-8''" in r.headers["content-disposition"]
    wb = load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == list(SHEETS)
    assert [cell.value for cell in wb["条件"][1]] == ["编号", "组", "字段", "比较", "值", "说明"]
