"""docs/decisions/：一条决定一个文件，A 用 D-100～D-199、B 用 D-200～D-299（A1-38，见 docs/decisions/README.md）。"""

import re
from pathlib import Path

DECISIONS = Path(__file__).resolve().parents[2] / "docs" / "decisions"
FILE_NAME = re.compile(r"D-(\d{3})-[a-z0-9]+(?:-[a-z0-9]+)*\.md")
REQUIRED = ("日期", "决定", "理由", "谁同意")
SHARED = range(1, 20)  # 拆分前两人共用的编号，不再新增
RANGES = (SHARED, range(100, 200), range(200, 300))


def decisions() -> dict[Path, int]:
    found = {}
    for path in sorted(DECISIONS.glob("*.md")):
        if path.name == "README.md":
            continue
        match = FILE_NAME.fullmatch(path.name)
        assert match, f"{path.name}：文件名要写成 D-编号-英文短名.md，如 D-101-ticket-timeout.md"
        found[path] = int(match.group(1))
    return found


def test_title_matches_file_name():
    for path, number in decisions().items():
        first = path.read_text(encoding="utf-8").splitlines()[0]
        assert re.match(rf"# D-{number:03d} \S", first), f"{path.name}：第一行要写「# D-{number:03d} 一句话决定」"


def test_numbers_unique_and_in_range():
    numbers = list(decisions().values())
    duplicated = sorted({n for n in numbers if numbers.count(n) > 1})
    assert not duplicated, f"编号重复：{duplicated}"
    outside = [n for n in numbers if not any(n in r for r in RANGES)]
    assert not outside, f"编号不在 A（D-100～D-199）或 B（D-200～D-299）的编号段里：{outside}"


def test_required_fields():
    for path in decisions():
        text = path.read_text(encoding="utf-8")
        missing = [f for f in REQUIRED if not re.search(rf"(?m)^- {f}：", text)]
        assert not missing, f"{path.name} 缺少：{'、'.join(missing)}"


def test_superseded_references_exist():
    numbers = set(decisions().values())
    for path in decisions():
        text = path.read_text(encoding="utf-8")
        refs = re.findall(r"已被 D-(\d{3}) 取代", text)
        refs += [n for line in re.findall(r"(?m)^- 取代：(.*)$", text) for n in re.findall(r"D-(\d{3})", line)]
        unknown = sorted({int(n) for n in refs} - numbers)
        assert not unknown, f"{path.name} 引用了不存在的决定：{unknown}"
