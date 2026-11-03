"""读 docs/rules/<域>.md 的工具：各域的 test_rules_<域>.py 用它比对文档与 app/rules/<域>.py。"""

import re
from datetime import timedelta
from pathlib import Path

RULES_DOCS = Path(__file__).resolve().parents[2] / "docs" / "rules"
UNITS = {"秒": "seconds", "分钟": "minutes", "小时": "hours", "天": "days"}


class RulesDoc:
    def __init__(self, domain: str):
        self.name = f"docs/rules/{domain}.md"
        self.text = (RULES_DOCS / f"{domain}.md").read_text(encoding="utf-8")

    def section(self, title: str) -> str:
        match = re.search(rf"^## {re.escape(title)}\n(.*?)(?=^## |\Z)", self.text, re.S | re.M)
        assert match, f"{self.name} 缺少「## {title}」一节"
        return match.group(1)

    def table(self, title: str) -> list[list[str]]:
        """一节里第一张表的数据行（去掉表头和分隔行）。"""
        lines = [ln for ln in self.section(title).splitlines() if ln.startswith("|")]
        return [[c.strip() for c in ln.strip("|").split("|")] for ln in lines[2:]]


def duration(text: str) -> timedelta:
    match = re.fullmatch(r"(\d+)\s*(秒|分钟|小时|天)", text.strip())
    assert match, f"看不懂的时长：{text!r}"
    return timedelta(**{UNITS[match.group(2)]: int(match.group(1))})
