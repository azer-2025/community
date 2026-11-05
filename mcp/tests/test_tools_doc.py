"""docs/mcp-tools/<服务>.md 与 mcp/hys_<服务>/ 逐文件比对（A1-39，格式见 docs/mcp-tools/README.md）。

文档先行：服务还没写的只检查文档格式；写好之后，工具名、参数名、必填 / 可选都要和文档一致。
一个服务的工具分几次写（如 hys-ticket 建单归 A、查进度催单归 B）时，还没写的工具在文档里列进「待实现：」那一行，
比对时允许服务里暂时没有；写好了就要从那一行删掉，否则比对失败。
"""

import importlib
import re
from dataclasses import dataclass
from pathlib import Path

import pytest
from mcp import Client
from mcp.server.mcpserver import MCPServer

MCP_DIR = Path(__file__).resolve().parents[1]
DOCS = MCP_DIR.parent / "docs" / "mcp-tools"
HEADER = ["工具", "参数", "返回", "风险"]
PENDING = "待实现："
RISKS = {"读", "写", "交易"}

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@dataclass(frozen=True)
class DocTool:
    name: str
    required: frozenset[str]
    optional: frozenset[str]
    risk: str


def parse_params(cell: str) -> tuple[frozenset[str], frozenset[str]]:
    """「`category`、`photos[]`、`status?`」→ (必填, 可选)。每项第一个反引号里的是参数名，`/` 分开的是二选一，都算可选。"""
    required, optional = set(), set()
    if cell.strip() in ("—", "-", ""):
        return frozenset(), frozenset()
    for item in cell.split("、"):
        alternatives = [re.search(r"`([^`]+)`", part) for part in item.split(" / ")]
        names = [m.group(1) for m in alternatives if m] if "?" in item else [m.group(1) for m in alternatives[:1] if m]
        assert names, f"参数「{item.strip()}」要把参数名放在反引号里"
        for raw in names:
            name = raw.removesuffix("?").removesuffix("[]")
            assert re.fullmatch(r"[a-z][a-z0-9_]*", name), f"参数名「{raw}」不合规"
            (optional if raw.endswith("?") or len(names) > 1 else required).add(name)
    return frozenset(required), frozenset(optional)


def parse_doc(path: Path) -> dict[str, DocTool]:
    lines = path.read_text(encoding="utf-8").splitlines()
    service = path.stem.replace("_", "-")
    assert re.match(rf"# hys-{re.escape(service)} \S", lines[0]), f"{path.name}：第一行要写「# hys-{service} 中文名」"
    tools: dict[str, DocTool] = {}
    rows = [[c.strip() for c in line.strip().strip("|").split("|")] for line in lines if line.startswith("|")]
    assert rows and rows[0] == HEADER, f"{path.name}：工具表表头要写成 | 工具 | 参数 | 返回 | 风险 |"
    for row in rows[2:]:
        assert len(row) == 4, f"{path.name}：表格行要有 4 列：{row}"
        name, params, _, risk = row
        assert re.fullmatch(r"[a-z][a-z0-9_]*", name), f"{path.name}：工具名「{name}」要用小写字母和下划线"
        assert risk in RISKS, f"{path.name}：{name} 的风险要写 读 / 写 / 交易，现在是「{risk}」"
        assert name not in tools, f"{path.name}：工具 {name} 写了两次"
        tools[name] = DocTool(name, *parse_params(params), risk)
    return tools


def pending_tools(path: Path) -> frozenset[str]:
    """「待实现：`get_ticket`、`escalate`」这一行列的工具名；没有这一行为空。"""
    lines = [line for line in path.read_text(encoding="utf-8").splitlines() if line.startswith(PENDING)]
    assert len(lines) <= 1, f"{path.name}：「{PENDING}」只能写一行"
    return frozenset(re.findall(r"`([^`]+)`", lines[0])) if lines else frozenset()


def doc_files() -> list[Path]:
    return sorted(p for p in DOCS.glob("*.md") if p.name != "README.md")


def service_packages() -> list[str]:
    return sorted(p.parent.name.removeprefix("hys_") for p in MCP_DIR.glob("hys_*/server.py"))


async def mismatches(doc: dict[str, DocTool], server: MCPServer, pending: frozenset[str] = frozenset()) -> list[str]:
    async with Client(server) as client:
        served = {t.name: t for t in (await client.list_tools()).tools}
    problems = [f"文档有、服务里没有：{n}" for n in sorted(doc.keys() - served.keys() - pending)]
    problems += [f"已经写好了，从「{PENDING}」里删掉：{n}" for n in sorted(pending & served.keys())]
    problems += [f"服务里有、文档没写：{n}" for n in sorted(served.keys() - doc.keys())]
    for name in sorted(doc.keys() & served.keys()):
        schema = served[name].input_schema
        props = set(schema.get("properties", {}))
        required = set(schema.get("required", []))
        want = doc[name]
        if props != want.required | want.optional:
            problems.append(f"{name} 参数不一致：文档 {sorted(want.required | want.optional)}，服务 {sorted(props)}")
        elif required != want.required:
            problems.append(f"{name} 必填参数不一致：文档 {sorted(want.required)}，服务 {sorted(required)}")
    return problems


@pytest.mark.parametrize("path", doc_files(), ids=lambda p: p.stem)
def test_doc_format(path):
    tools = parse_doc(path)
    assert tools, f"{path.name} 没有工具"
    unknown = pending_tools(path) - tools.keys()
    assert not unknown, f"{path.name}：「{PENDING}」里的 {sorted(unknown)} 不在工具表里"


def test_tool_names_unique_across_services():
    seen: dict[str, str] = {}
    for path in doc_files():
        for name in parse_doc(path):
            assert name not in seen, (
                f"工具名 {name} 在 {seen.get(name)} 和 {path.name} 里都有（网关按工具名转发，必须唯一）"
            )
            seen[name] = path.name


def test_every_service_has_doc():
    documented = {p.stem for p in doc_files()}
    missing = [s for s in service_packages() if s not in documented]
    assert not missing, f"这些服务没有工具文档，先写 docs/mcp-tools/<服务>.md：{missing}"


@pytest.mark.parametrize("service", service_packages())
async def test_service_matches_doc(service):
    server = importlib.import_module(f"hys_{service}.server").server
    path = DOCS / f"{service}.md"
    problems = await mismatches(parse_doc(path), server, pending_tools(path))
    assert not problems, f"mcp/hys_{service}/ 与 docs/mcp-tools/{service}.md 不一致：\n" + "\n".join(problems)


# 比对本身也要测：用 hello 样例服务（echo(text)、now()）配一份临时文档
HELLO_DOC = """# hys-hello 样例

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
{rows}
"""


async def hello_mismatches(tmp_path, rows: str) -> list[str]:
    from hello.server import server

    path = tmp_path / "hello.md"
    path.write_text(HELLO_DOC.format(rows=rows), encoding="utf-8")
    return await mismatches(parse_doc(path), server)


async def test_compare_passes_when_doc_matches(tmp_path):
    rows = "| echo | `text` | 原文 | 读 |\n| now | — | 北京时间 | 读 |\n| whoami | — | 调用身份 | 读 |"
    assert await hello_mismatches(tmp_path, rows) == []


async def test_compare_catches_missing_extra_and_params(tmp_path):
    problems = await hello_mismatches(tmp_path, "| echo | `text?` | 原文 | 读 |\n| today | — | 日期 | 读 |")
    assert "文档有、服务里没有：today" in problems
    assert "服务里有、文档没写：now" in problems
    assert any(p.startswith("echo 必填参数不一致") for p in problems)
    problems = await hello_mismatches(tmp_path, "| echo | `words` | 原文 | 读 |\n| now | — | 北京时间 | 读 |")
    assert any(p.startswith("echo 参数不一致") for p in problems)


async def test_compare_allows_pending_tools_until_written(tmp_path):
    rows = "| echo | `text` | 原文 | 读 |\n| now | — | 北京时间 | 读 |\n| whoami | — | 调用身份 | 读 |\n| today | — | 日期 | 读 |"
    path = tmp_path / "hello.md"
    path.write_text(HELLO_DOC.format(rows=rows) + "\n待实现：`today`、`now`\n", encoding="utf-8")
    from hello.server import server

    assert pending_tools(path) == {"today", "now"}
    assert await mismatches(parse_doc(path), server, pending_tools(path)) == ["已经写好了，从「待实现：」里删掉：now"]


def test_parse_params():
    assert parse_params("`category`、`photos[]`、`tags[]?`、`comment?`") == (
        frozenset({"category", "photos"}),
        frozenset({"tags", "comment"}),
    )
    assert parse_params("`notice_id?` / `days?`") == (frozenset(), frozenset({"notice_id", "days"}))
    assert parse_params("`scope`: `basic` / `health`") == (frozenset({"scope"}), frozenset())
    assert parse_params("`stars`(1–5)") == (frozenset({"stars"}), frozenset())
    assert parse_params("—") == (frozenset(), frozenset())
