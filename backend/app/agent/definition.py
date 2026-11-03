import tomllib
from dataclasses import dataclass
from pathlib import Path

from ..config import AGENTS_DIR


@dataclass(frozen=True)
class AgentDef:
    key: str  # 目录名，如 hello-test
    name: str
    prompt: str
    tools: tuple[str, ...]  # 允许调用的 MCP 工具名


def load_agent(key: str, agents_dir: Path = AGENTS_DIR) -> AgentDef:
    """读 agents/<key>/agent.toml 和 prompt.md。缺文件、缺字段直接报错。"""
    folder = agents_dir / key
    if not (folder / "agent.toml").is_file():
        raise FileNotFoundError(f"没有这个智能体：{folder / 'agent.toml'} 不存在")
    meta = tomllib.loads((folder / "agent.toml").read_text(encoding="utf-8"))
    prompt = (folder / "prompt.md").read_text(encoding="utf-8").strip()
    return AgentDef(key=key, name=meta["name"], prompt=prompt, tools=tuple(meta.get("tools", [])))
