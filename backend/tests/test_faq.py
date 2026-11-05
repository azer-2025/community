"""物业 FAQ：格式检查、入库分段、检索阈值、召回测试流程（B2-24～B2-26）。百炼接口用 httpx.MockTransport 模拟。"""

import json
from pathlib import Path

import httpx
import pytest

from app.agent import faq, knowledge
from app.models.knowledge import EMBEDDING_DIM

ENTRIES = faq.load_all()


def test_all_files_parse() -> None:
    counts = {prefix: sum(e.code.startswith(prefix) for e in ENTRIES) for prefix in faq.PREFIXES.values()}
    assert counts["FEE"] >= 20 and counts["SVC"] >= 30 and counts["MGT"] >= 30  # B1-12、B1-13、B2-21
    for entry in ENTRIES:
        assert entry.similar, f"{entry.code} 没有相似问法"
        assert faq.PENDING_MARK not in entry.answer or not entry.confirmed


def write(tmp_path: Path, body: str) -> Path:
    path = tmp_path / "management.md"
    path.write_text(f"# 管理类\n\n## 分组\n\n{body}", encoding="utf-8")
    return path


GOOD = "### MGT-01 问题？\n- 相似问法：说法一；说法二\n- 出处：《民法典》\n- 状态：已有依据\n\n答案。\n"


def test_parse_one_entry(tmp_path: Path) -> None:
    [entry] = faq.parse_file(write(tmp_path, GOOD))
    assert entry == faq.Faq("MGT-01", "问题？", ("说法一", "说法二"), "《民法典》", "已有依据", "答案。")
    assert faq.to_item(entry) == {
        "title": "MGT-01 问题？",
        "content": "相似问法：说法一；说法二\n答案。",
        "source": "《民法典》",
    }


@pytest.mark.parametrize(
    ("body", "message"),
    [
        (GOOD.replace("MGT-01", "FEE-01"), "前缀应为 MGT"),
        (GOOD.replace("- 出处：《民法典》\n", ""), "缺少：出处"),
        (GOOD.replace("已有依据", "已确认"), "状态只能是"),
        (GOOD.replace("答案。", "单价〔待确认：元〕。"), "必须是「待物业确认」"),
        (GOOD.replace("\n答案。\n", "\n"), "没有答案"),
    ],
)
def test_bad_entries_rejected(tmp_path: Path, body: str, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        faq.parse_file(write(tmp_path, body))


def test_duplicated_code_rejected(tmp_path: Path) -> None:
    for name in faq.PREFIXES:
        (tmp_path / name).write_text("# 空\n", encoding="utf-8")
    write(tmp_path, GOOD + "\n" + GOOD)
    with pytest.raises(ValueError, match="编号重复：MGT-01"):
        faq.load_all(tmp_path)


def test_recall_cases_point_to_existing_faq() -> None:
    codes = {e.code for e in ENTRIES}
    cases = faq.load_recall_cases()
    assert sum(1 for c in cases if c["faq"]) >= 50  # B2-25
    for case in cases:
        assert set(case) == {"question", "faq"}, case
        assert set(case["faq"]) <= codes, f"{case['question']}：知识库里没有 {set(case['faq']) - codes}"


def fake_dashscope(request: httpx.Request) -> httpx.Response:
    """假嵌入：按字计数；假重排序：问题里的字在条目里出现的比例。"""
    body = json.loads(request.content)
    if request.url.path.endswith("/embeddings"):
        vectors = []
        for text in body["input"]:
            vector = [0.0] * EMBEDDING_DIM
            for ch in text:
                vector[ord(ch) % EMBEDDING_DIM] += 1.0
            vectors.append(vector)
        return httpx.Response(200, json={"data": [{"index": i, "embedding": v} for i, v in enumerate(vectors)]})
    query, docs = body["input"]["query"], body["input"]["documents"]
    scored = sorted(((len(set(query) & set(d)) / len(set(query)), i) for i, d in enumerate(docs)), reverse=True)
    results = [{"index": i, "relevance_score": s} for s, i in scored[: body["parameters"]["top_n"]]]
    return httpx.Response(200, json={"output": {"results": results}})


@pytest.fixture
def http(monkeypatch):
    monkeypatch.setattr(knowledge, "DASHSCOPE_API_KEY", "test-key")
    with httpx.Client(transport=httpx.MockTransport(fake_dashscope), base_url="http://test") as client:
        yield client


def test_recall_test_flow(http) -> None:
    entries = [
        faq.Faq("MGT-01", "楼道能堆东西吗", ("楼梯口放鞋柜",), "《消防法》", "已有依据", "不能堆。"),
        faq.Faq("MGT-02", "狗要拴绳吗", ("遛狗",), "《动物防疫法》", "已有依据", "要拴。"),
    ]
    cases = [
        {"question": "楼梯口放鞋柜可以吗", "faq": ["MGT-01"]},
        {"question": "遛狗", "faq": ["MGT-01"]},
        {"question": "嗯", "faq": []},
    ]
    first, wrong, empty = faq.recall_test(http, entries, cases)
    assert first["rank"] == 1 and first["passed"]
    assert first["got"][0]["code"] == "MGT-01"
    assert not wrong["passed"] and wrong["rank"] is None
    assert empty["got"] == [] and empty["passed"]  # 和哪条都不沾边，低于阈值，什么都不返回
    summary = faq.recall_summary([first, wrong, empty])
    assert "有答案的 2 题：前 3 条命中 1 题（50%）" in summary
    assert "没通过：遛狗  期望 MGT-01" in summary
