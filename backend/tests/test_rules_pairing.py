"""docs/rules/<域>.md、app/rules/<域>.py、tests/test_rules_<域>.py 三者一一对应，缺一个就失败。"""

from pathlib import Path

from rules_doc import RULES_DOCS

BACKEND = Path(__file__).resolve().parents[1]


def domains(folder: Path, pattern: str, prefix: str = "") -> set[str]:
    return {p.stem.removeprefix(prefix) for p in folder.glob(pattern) if not p.stem.startswith("_")}


def test_every_rule_domain_has_doc_code_and_test():
    docs = domains(RULES_DOCS, "*.md") - {"README"}
    code = domains(BACKEND / "app" / "rules", "*.py")
    tests = domains(BACKEND / "tests", "test_rules_*.py", "test_rules_") - {"pairing"}
    assert docs == code, f"文档与代码的域不一致：只有文档 {sorted(docs - code)}，只有代码 {sorted(code - docs)}"
    assert code == tests, f"缺比对测试的域：{sorted(code - tests)}"
