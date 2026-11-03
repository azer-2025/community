"""agents/evals/ 下评测集的格式检查（B1-16，格式见 agents/evals/README.md、D-018）。"""

import re
import tomllib
from pathlib import Path

import pytest

from app.config import AGENTS_DIR

EVALS_DIR = AGENTS_DIR / "evals"
FILE_KEYS = {"agent", "prefix", "categories", "forbid_all", "case"}
CASE_REQUIRED = {"id", "category", "question", "points"}
CASE_KEYS = CASE_REQUIRED | {"before", "faq", "forbid", "expect", "note"}
TEXT_LISTS = ("before", "faq", "forbid")


def faq_status() -> dict[str, str]:
    """agents/knowledge/*.md 里每条 FAQ 的编号 → 状态（「已有依据」或「待物业确认」）。"""
    status: dict[str, str] = {}
    for path in sorted((AGENTS_DIR / "knowledge").glob("*.md")):
        for block in re.split(r"\n(?=### )", path.read_text(encoding="utf-8")):
            head = re.match(r"### ([A-Z]+-\d{2}) ", block)
            if head:
                found = re.search(r"^- 状态：(.+)$", block, re.M)
                assert found, f"{path.name} 的 {head.group(1)} 没有「状态」一行"
                status[head.group(1)] = found.group(1).strip()
    return status


def is_text_list(value: object, allow_empty: bool) -> bool:
    return isinstance(value, list) and (allow_empty or bool(value)) and all(isinstance(v, str) and v for v in value)


EVAL_FILES = sorted(EVALS_DIR.glob("*.toml"))


def test_has_eval_files() -> None:
    assert EVAL_FILES, f"{EVALS_DIR} 下没有评测集"


@pytest.mark.parametrize("path", EVAL_FILES, ids=lambda p: p.name)
def test_eval_file_format(path: Path) -> None:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    name = path.name
    assert not set(data) - FILE_KEYS, f"{name} 有不认识的字段：{set(data) - FILE_KEYS}"
    assert data.get("agent") == path.stem, f"{name} 的 agent 应为文件名 {path.stem}"
    assert (AGENTS_DIR / path.stem / "agent.toml").is_file(), f"{name}：没有智能体 agents/{path.stem}"
    prefix = data.get("prefix")
    assert isinstance(prefix, str) and re.fullmatch(r"[A-Z]+", prefix), f"{name} 的 prefix 应为大写字母"
    categories = data.get("categories")
    assert is_text_list(categories, allow_empty=False), f"{name} 的 categories 应为非空的文字列表"
    assert len(set(categories)) == len(categories), f"{name} 的 categories 有重复"
    assert is_text_list(data.get("forbid_all", []), allow_empty=True), f"{name} 的 forbid_all 应为文字列表"
    cases = data.get("case")
    assert isinstance(cases, list) and cases, f"{name} 没有 [[case]]"

    status = faq_status()
    seen: set[str] = set()
    for case in cases:
        where = f"{name} {case.get('id', '（缺编号）')}"
        assert not CASE_REQUIRED - set(case), f"{where} 缺少字段：{CASE_REQUIRED - set(case)}"
        assert not set(case) - CASE_KEYS, f"{where} 有不认识的字段：{set(case) - CASE_KEYS}"
        assert re.fullmatch(rf"{prefix}-\d{{3}}", case["id"]), f"{where}：编号应为 {prefix}-三位数字"
        assert case["id"] not in seen, f"{where}：编号重复"
        seen.add(case["id"])
        assert case["category"] in categories, f"{where}：类别「{case['category']}」不在 categories 里"
        assert isinstance(case["question"], str) and case["question"].strip(), f"{where}：question 为空"
        assert is_text_list(case["points"], allow_empty=False), f"{where}：points 至少一条，每条是非空文字"
        for key in TEXT_LISTS:
            assert is_text_list(case.get(key, []), allow_empty=True), f"{where}：{key} 应为文字列表"
        assert isinstance(case.get("expect", {}), dict), f"{where}：expect 应为表"
        assert isinstance(case.get("note", ""), str), f"{where}：note 应为文字"
        for faq_id in case.get("faq", []):
            assert faq_id in status, f"{where}：知识库里没有 FAQ {faq_id}"
            assert status[faq_id] == "已有依据", (
                f"{where}：{faq_id} 状态是「{status[faq_id]}」，待确认的条目不入库，不能当依据"
            )
