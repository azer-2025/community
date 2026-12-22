"""报告解读（D-133）：文字识别和大模型都换成假的、存储换成字典，看中台怎么用它们的结果：
按参考范围重算偏高偏低、科室只认清单、照片认完就删、只有本人和授权家属能看。"""

import json

import pytest
from community_fixtures import fake_storage, upload
from health4_kit import auth, family
from points_kit import ConfirmingClient as TestClient

from app import config
from app.ai import vision
from app.ai.client import AiError
from app.db import SessionLocal
from app.main import app
from app.models.storage import StoredFile
from app.services import report as svc

MODEL_REPLY = {
    "readable": True,
    "kind": "lab",
    "title": "血常规",
    "hospital": "社区卫生服务中心",
    "report_date": "2026-11-02",
    "items": [
        # 模型标了正常，其实高于参考范围：按范围改成偏高
        {
            "name": "白细胞计数",
            "value": "11.2",
            "unit": "10^9/L",
            "range": "3.5-9.5",
            "flag": "normal",
            "plain": "抵抗细菌的兵",
            "recheck": True,
        },
        {
            "name": "血红蛋白",
            "value": "120",
            "unit": "g/L",
            "range": "130～175",
            "flag": "low",
            "plain": "看贫血",
            "recheck": True,
        },
        {
            "name": "血小板",
            "value": "230",
            "unit": "10^9/L",
            "range": "125-350",
            "flag": "high",
            "plain": "管止血",
            "recheck": True,
        },
        {
            "name": "乙肝表面抗原",
            "value": "阳性",
            "unit": "",
            "range": "阴性",
            "flag": "abnormal",
            "plain": "查乙肝",
            "recheck": True,
        },
        {
            "name": "总胆固醇",
            "value": "4.1",
            "unit": "mmol/L",
            "range": "<5.2",
            "flag": "normal",
            "plain": "血脂",
            "recheck": False,
        },
    ],
    "rechecks": [
        {"item": "乙肝表面抗原", "why": "阳性要查肝功能", "department": "肝病科"},
        {"item": "白细胞计数", "why": "偏高", "department": "看看大夫"},
    ],
    "summary": "大部分正常，白细胞偏高、乙肝表面抗原阳性要看医生。",
    "urgent": False,
}


class FakeModel:
    def __init__(self):
        self.reply = json.dumps(MODEL_REPLY, ensure_ascii=False)
        self.calls: list[list[dict]] = []

    async def __call__(self, messages: list[dict], tools: list[dict]) -> dict:
        self.calls.append(messages)
        return {"content": f"好的：\n```json\n{self.reply}\n```"}


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel()
    monkeypatch.setattr(svc, "_complete", fake)
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    return fake


@pytest.fixture
def ocr(monkeypatch) -> list[str]:
    pages = []

    def fake_ocr(http, db, image, *, caller):
        assert caller == "report-ocr"
        pages.append(image.name)
        return vision.VisionResult(f"白细胞计数 11.2 ↑ 3.5-9.5（{image.name}）", 100, 50, 0.002)

    monkeypatch.setattr(vision, "ocr", fake_ocr)
    return pages


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def fam(c):
    return family("报告")


def test_range_flag():
    assert svc.range_flag("11.2", "3.5-9.5") == "high"
    assert svc.range_flag("3.0", "3.5～9.5") == "low"
    assert svc.range_flag("5", "3.5 - 9.5") == "normal"
    assert svc.range_flag("6.0", "<5.2") == "high"
    assert svc.range_flag("0.9", "≥1.04") == "low"
    assert svc.range_flag("阳性", "阴性") is None
    assert svc.range_flag("12", "") is None


def test_normalize():
    out = svc.normalize(MODEL_REPLY)
    flags = {i["name"]: (i["flag"], i["recheck"]) for i in out["items"]}
    assert flags == {
        "白细胞计数": ("high", True),
        "血红蛋白": ("low", True),
        "血小板": ("normal", False),  # 模型说偏高，其实在范围内
        "乙肝表面抗原": ("abnormal", True),
        "总胆固醇": ("normal", False),
    }
    depts = {r["item"]: r["department"] for r in out["rechecks"]}
    assert depts == {"乙肝表面抗原": "肝病科", "白细胞计数": "全科", "血红蛋白": "全科"}  # 不在清单的按全科、漏了的补上
    assert out["report_date"].isoformat() == "2026-11-02" and out["readable"]
    assert not svc.normalize({"readable": True, "items": []})["readable"]


def test_create_and_read(c, fam, monkeypatch, model, ocr):
    fake_storage(monkeypatch)
    elder, daughter = fam["elder"], fam["daughter"]
    # 授权家属（女儿）帮老人拍了两页
    ids = [upload(c, "/api/report/uploads", auth(daughter)) for _ in range(2)]
    r = c.post("/api/report/reports", json={"resident_id": elder.id, "file_ids": ids}, headers=auth(daughter))
    assert r.status_code == 201, r.text
    rep = r.json()
    assert rep["resident_id"] == elder.id and rep["pages"] == 2 and rep["abnormal"] == 3 and len(rep["rechecks"]) == 3
    assert rep["label"] == "AI 生成" and "不替代医生诊断" in rep["disclaimer"] and rep["can_delete"]
    assert len(ocr) == 2 and "【第 2 页】" in model.calls[0][1]["content"]
    assert "肝病科" in model.calls[0][0]["content"]  # 科室清单写进了提示词
    with SessionLocal() as db:
        assert all(db.get(StoredFile, i) is None for i in ids)  # 照片认完就删
    # 本人能看；同户的儿子、租客、邻居都看不到（敏感数据只给本人和授权家属）
    assert c.get(f"/api/report/reports/{rep['id']}", headers=auth(elder)).json()["title"] == "血常规"
    for who in ("son", "tenant", "neighbor"):
        assert c.get(f"/api/report/reports/{rep['id']}", headers=auth(fam[who])).status_code == 404
        r = c.get("/api/report/reports", params={"resident_id": elder.id}, headers=auth(fam[who]))
        assert (r.status_code, r.json()["detail"]) == (404, "没有这位居民")
    listed = c.get("/api/report/reports", params={"resident_id": elder.id}, headers=auth(daughter)).json()
    assert [x["id"] for x in listed["reports"]] == [rep["id"]] and listed["pages_max"] == 6
    people = c.get("/api/report/people", headers=auth(daughter)).json()
    assert [p["kind"] for p in people] == ["me", "authorized"]
    assert [p["kind"] for p in c.get("/api/report/people", headers=auth(fam["son"])).json()] == ["me"]
    # 删：同户的儿子删不了（看不到），上传的女儿能删
    assert c.delete(f"/api/report/reports/{rep['id']}", headers=auth(fam["son"])).status_code == 404
    assert c.delete(f"/api/report/reports/{rep['id']}", headers=auth(daughter)).status_code == 204
    assert c.get(f"/api/report/reports/{rep['id']}", headers=auth(elder)).status_code == 404


def test_unreadable_and_errors(c, fam, monkeypatch, model, ocr):
    fake_storage(monkeypatch)
    me = auth(fam["neighbor"])
    model.reply = '{"readable": false, "items": []}'
    fid = upload(c, "/api/report/uploads", me)
    r = c.post("/api/report/reports", json={"file_ids": [fid]}, headers=me)
    assert r.status_code == 422 and "体检报告或化验单" in r.json()["detail"]
    with SessionLocal() as db:
        assert db.get(StoredFile, fid) is None  # 没认出来照片也删
    assert c.get("/api/report/reports", headers=me).json()["reports"] == []
    model.reply = "这份报告看不太懂"
    r = c.post("/api/report/reports", json={"file_ids": [upload(c, "/api/report/uploads", me)]}, headers=me)
    assert r.status_code == 502
    many = [upload(c, "/api/report/uploads", me) for _ in range(7)]
    r = c.post("/api/report/reports", json={"file_ids": many}, headers=me)
    assert (r.status_code, r.json()["detail"]) == (400, "请拍 1～6 张照片")

    def down(http, db, image, *, caller):
        raise AiError("模拟：百炼 500")

    monkeypatch.setattr(vision, "ocr", down)
    r = c.post("/api/report/reports", json={"file_ids": [upload(c, "/api/report/uploads", me)]}, headers=me)
    assert r.status_code == 502 and "文字识别" in r.json()["detail"]


def test_no_model_key(c, fam, monkeypatch, ocr):
    fake_storage(monkeypatch)
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")
    me = auth(fam["tenant"])
    r = c.post("/api/report/reports", json={"file_ids": [upload(c, "/api/report/uploads", me)]}, headers=me)
    assert (r.status_code, r.json()["detail"]) == (503, "报告解读暂时不能用，请稍后再试")
