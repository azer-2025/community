"""政策库后台（B2-38、B2-41）：录入校验、结构化条件、上下架、删除、权限、写入知识库（B2-40）。"""

import itertools
import json
from datetime import timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.agent import knowledge
from app.agent import policy as policy_kb
from app.db import SessionLocal
from app.main import app
from app.models.knowledge import EMBEDDING_DIM, KnowledgeChunk
from app.models.staff import OperationLog
from app.timeutil import cn_today

PASSWORD = "Hys@2026"
CODES = itertools.count(9200)  # 校验用例各用一个编号，合法的会真建出来


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def headers(c, username: str) -> dict[str, str]:
    token = c.post("/api/auth/login", json={"username": username, "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def mgr(c):
    return headers(c, "guanjia")


def body(code: str, **changes) -> dict:
    data = {
        "code": code,
        "name": "高龄津贴",
        "audience": "居民",
        "topic": "养老",
        "summary": "80 周岁以上本市户籍老人每月领津贴",
        "eligibility": "年满 80 周岁；本市户籍",
        "benefit": "80～89 周岁每月 100 元",
        "amount": 500,
        "payout": "按月",
        "effective_from": "2020-01-01",
        "region": "武汉市",
        "issuer": "武汉市民政局",
        "source": "S08",
        "url": "https://mzj.wuhan.gov.cn/",
        "validity": "规范性文件库标「有效」",
        "compiled_by": "B",
        "compiled_on": "2026-11-05",
        "conditions": [
            {"field": "年龄", "op": "≥", "value": "80", "note": "年满 80 周岁"},
            {"field": "户籍", "op": "在其中", "value": "汉阳区、武汉市其他区"},
        ],
        "materials": [{"name": "身份证", "copies": "原件"}],
        "channels": [{"mode": "线下", "name": "社区党群服务中心", "phone": "027-84621913"}],
    }
    return {**data, **changes}


def test_create_read_update(c, mgr):
    r = c.post("/api/policies", json=body("R9101"), headers=mgr)
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["status"] == "草稿" and p["conditions"] == 2 and p["condition_rows"][1]["value"] == "汉阳区、武汉市其他区"
    assert c.post("/api/policies", json=body("R9101"), headers=mgr).status_code == 409

    r = c.put(f"/api/policies/{p['id']}", json=body("R9101", name="高龄津贴（改）", channels=[]), headers=mgr)
    assert r.json()["name"] == "高龄津贴（改）" and r.json()["channels"] == 0
    assert c.put(f"/api/policies/{p['id']}", json=body("R9102"), headers=mgr).status_code == 400  # 编号不能改

    listed = c.get("/api/policies?audience=居民&q=R9101", headers=mgr).json()
    assert listed["total"] == 1 and listed["counts"]["草稿"] == 1


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"code": "E9001"}, "居民政策是 R 加 4 位数字"),
        ({"topic": "税费"}, "主题「税费」不在居民政策的主题里"),
        ({"source": "S99"}, "来源「S99」"),
        ({"url": "mzj.wuhan.gov.cn"}, "原文链接要以 http"),
        ({"effective_from": "2020/1/1"}, "生效日期「2020/1/1」"),
        ({"effective_to": "2019-12-31"}, "失效日期早于生效日期"),
        ({"apply_from": "2026-11-01"}, "申报开始和申报截止要么都填"),
        ({"name": ""}, "名称没填"),
        ({"status": "上架"}, "新建的政策只能是草稿或待核对"),
        # 结构化条件（B2-41）
        ({"conditions": [{"field": "注册地", "op": "=", "value": "汉阳区"}]}, "不是居民政策能比对的字段"),
        ({"conditions": [{"field": "年龄", "op": "在其中", "value": "80"}]}, "「年龄」不能用「在其中」比较"),
        ({"conditions": [{"field": "年龄", "op": "≥", "value": "八十"}]}, "「年龄」的值要写数字"),
        ({"conditions": [{"field": "户籍", "op": "=", "value": "武汉"}]}, "「户籍」没有「武汉」这个值"),
        ({"conditions": [{"field": "户籍", "op": "=", "value": "汉阳区、省外"}]}, "几个值用「在其中」"),
        ({"conditions": [{"field": "身份", "op": "有", "value": ""}]}, None),  # 有任意一种身份：合法
        ({"conditions": [{"field": "家里有孩子", "op": "有", "value": "0—15周岁"}]}, None),
        ({"conditions": [{"field": "家里有孩子", "op": "有", "value": "小孩"}]}, "写年龄段"),
        ({"conditions": [{"field": "医保", "op": "=", "value": ""}]}, "后面要写值"),
        ({"channels": [{"mode": "电话", "name": "热线"}]}, "方式「电话」"),
        ({"materials": [{"name": ""}]}, "材料第 1 行：名称没填"),
    ],
)
def test_validation(c, mgr, changes, message):
    r = c.post("/api/policies", json=body(f"R{next(CODES)}") | changes, headers=mgr)
    if message is None:
        assert r.status_code == 200, r.text
    else:
        assert r.status_code == 400 and message in r.json()["detail"], r.text


def test_status_flow_and_publish_rules(c, mgr):
    p = c.post("/api/policies", json=body("R9103", channels=[]), headers=mgr).json()
    url = f"/api/policies/{p['id']}/status"
    assert "不能直接改成「上架」" in c.post(url, json={"status": "上架"}, headers=mgr).json()["detail"]
    assert c.post(url, json={"status": "待核对"}, headers=mgr).json()["status"] == "待核对"
    detail = c.post(url, json={"status": "上架"}, headers=mgr).json()["detail"]
    assert "还没填核对情况" in detail and "还没有办理渠道" in detail

    c.put(f"/api/policies/{p['id']}", json=body("R9103"), headers=mgr)
    r = c.post(url, json={"status": "上架", "review": "汉阳街道 2026-11-20 已核对"}, headers=mgr)
    assert r.json()["status"] == "上架" and r.json()["review"].startswith("汉阳街道")
    # 上架中的政策改内容，改完也要能上架
    assert "改完要仍能上架" in c.put(f"/api/policies/{p['id']}", json=body("R9103", channels=[]), headers=mgr).text
    assert "只能下架" in c.delete(f"/api/policies/{p['id']}", headers=mgr).json()["detail"]
    assert c.post(url, json={"status": "下架"}, headers=mgr).json()["status"] == "下架"
    with SessionLocal() as db:
        log = db.scalars(select(OperationLog).order_by(OperationLog.id.desc())).first()
    assert log.action == "policy_status" and log.detail == "上架 → 下架" and log.target.startswith("R9103")

    expired = (cn_today() - timedelta(days=1)).isoformat()
    q = c.post("/api/policies", json=body("R9104", effective_to=expired, status="待核对", review="已核对"), headers=mgr)
    detail = c.post(f"/api/policies/{q.json()['id']}/status", json={"status": "上架"}, headers=mgr).json()["detail"]
    assert "已过失效日期" in detail
    assert c.delete(f"/api/policies/{q.json()['id']}", headers=mgr).json() == {"ok": True}


def test_meta_and_permissions(c, mgr):
    meta = c.get("/api/policies/meta", headers=mgr).json()
    age = next(f for f in meta["fields"]["居民"] if f["name"] == "年龄")
    assert age["kind"] == "数字" and "≥" in age["ops"]
    assert "已有资质" in [f["name"] for f in meta["fields"]["企业"]]
    cs = headers(c, "kefu")
    assert c.get("/api/policies", headers=cs).status_code == 403


def fake_dashscope(request: httpx.Request) -> httpx.Response:
    """假嵌入：按字计数；假重排序：问题里的字在条目里出现的比例（同 test_faq.py）。"""
    data = json.loads(request.content)
    if request.url.path.endswith("/embeddings"):
        vectors = []
        for text in data["input"]:
            vector = [0.0] * EMBEDDING_DIM
            for ch in text:
                vector[ord(ch) % EMBEDDING_DIM] += 1.0
            vectors.append(vector)
        return httpx.Response(200, json={"data": [{"index": i, "embedding": v} for i, v in enumerate(vectors)]})
    query, docs = data["input"]["query"], data["input"]["documents"]
    scored = sorted(((len(set(query) & set(d)) / len(set(query)), i) for i, d in enumerate(docs)), reverse=True)
    results = [{"index": i, "relevance_score": s} for s, i in scored[: data["parameters"]["top_n"]]]
    return httpx.Response(200, json={"output": {"results": results}})


def test_only_published_policies_go_into_knowledge(c, mgr, monkeypatch):
    monkeypatch.setattr(knowledge, "DASHSCOPE_API_KEY", "test-key")
    published = c.post("/api/policies", json=body("R9105", status="待核对", review="社区已核对"), headers=mgr).json()
    c.post(f"/api/policies/{published['id']}/status", json={"status": "上架"}, headers=mgr)
    c.post(
        "/api/policies",
        json=body("R9106", name="残疾儿童康复训练补贴", summary="残疾儿童康复训练按年补贴", topic="残疾人"),
        headers=mgr,
    )  # 草稿，不进知识库
    with SessionLocal() as db, httpx.Client(transport=httpx.MockTransport(fake_dashscope), base_url="http://t") as http:
        count = policy_kb.load(db, http)
        titles = db.scalars(select(KnowledgeChunk.title).where(KnowledgeChunk.collection == "policy")).all()
        assert count == len(titles) and "R9105 高龄津贴" in titles
        assert not any(t.startswith("R9106") for t in titles)
        chunk = db.scalar(select(KnowledgeChunk).where(KnowledgeChunk.title == "R9105 高龄津贴"))
        assert "申请条件：年满 80 周岁" in chunk.content and "线下 社区党群服务中心" in chunk.content
        assert chunk.source == "武汉市民政局，https://mzj.wuhan.gov.cn/"
        hits = policy_kb.search_policy(db, http, "80 周岁老人每月领津贴")
        assert hits[0].chunk.title == "R9105 高龄津贴"  # 检索能命中


def test_knowledge_endpoint_needs_key(c, mgr, monkeypatch):
    monkeypatch.setattr("app.routers.policy.DASHSCOPE_API_KEY", "")
    r = c.post("/api/policies/knowledge", headers=mgr)
    assert r.status_code == 503 and "DASHSCOPE_API_KEY" in r.json()["detail"]
