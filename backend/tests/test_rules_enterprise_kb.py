"""docs/rules/enterprise_kb.md 与 app/rules/enterprise_kb.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import enterprise_kb as rules
from app.storage.buckets import BUCKETS

DOC = RulesDoc("enterprise_kb")


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_upload():
    table = {row[0]: row[1] for row in DOC.table("文档上传")}
    assert table["文档格式"].split("、") == [name for _, name in rules.FILE_TYPES.values()]
    assert number(table["单个文件"], "MB") == rules.FILE_MAX_MB == BUCKETS["enterprise_kb"].max_mb
    assert table["文档标题"].startswith(f"不超过 {rules.TITLE_MAX} 字")
    assert {t for t, _ in rules.FILE_TYPES.values()} == set(BUCKETS["enterprise_kb"].kinds)


def test_parse():
    table = {row[0]: row[1] for row in DOC.table("解析")}
    assert number(table["最多文字"], "字") == rules.TEXT_MAX_CHARS
    assert number(table["最少文字"], "字") == rules.TEXT_MIN_CHARS
    assert table["乱码上限"] == f"千分之 {rules.GARBLED_MAX_PERMILLE}"
