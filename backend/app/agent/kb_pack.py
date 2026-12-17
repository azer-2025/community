"""把仓库里的知识整理成「本地算力基座」能直接吃的包（2026-12-04）。

产出三样（默认写到 backend/data/kb/）：

- `chunks.jsonl`：分块语料，一行一段，带来源路径和标题。给 bge-m3 做向量化、或直接塞进上下文。
- `ollama.modelfile`：本地 Qwen 4B 的 Modelfile，SYSTEM 里带项目约定 + 命中时该怎么答。
- `index.md`：人看的清单——收了哪些文件、多少字、多少块。

跑法：`python -m app.agent.kb_pack`
"""

import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]  # 仓库根
OUT = ROOT / "backend" / "data" / "kb"

# 收哪些：决策记录、规则、评测与方案、环境说明。都是「模型答问题时要引用的依据」。
GLOBS = [
    "docs/decisions/D-*.md",
    "docs/rules/*.md",
    "docs/mcp-tools/*.md",
    "docs/ai-*.md",
    "docs/launch-*.md",
    "CLAUDE.md",
]

CHUNK_CHARS = 900  # 一块约 900 字，够一个问答回合引用
MAX_CHUNKS = 4000


def chunk_markdown(text: str, source: str) -> list[dict]:
    """按二级标题切，再按长度兜底切碎。标题带进每块，模型才知道这段在讲什么。"""
    text = text.replace("\r\n", "\n")
    parts = re.split(r"\n(?=## )", text)
    out: list[dict] = []
    for part in parts:
        part = part.strip()
        if len(part) < 80:  # 太短的多半是标题占位，跳过
            continue
        heading = next((ln[3:].strip() for ln in part.splitlines() if ln.startswith("## ")), "")
        for i in range(0, len(part), CHUNK_CHARS):
            body = part[i : i + CHUNK_CHARS].strip()
            if len(body) < 80:
                continue
            out.append(
                {
                    "id": hashlib.sha1(f"{source}:{i}:{body[:40]}".encode()).hexdigest()[:16],
                    "source": source,
                    "heading": heading,
                    "text": body,
                }
            )
    return out


def collect() -> list[dict]:
    chunks: list[dict] = []
    seen: set[str] = set()
    for pattern in GLOBS:
        for path in sorted(ROOT.glob(pattern)):
            if not path.is_file():
                continue
            rel = path.relative_to(ROOT).as_posix()
            if rel in seen:
                continue
            seen.add(rel)
            chunks.extend(chunk_markdown(path.read_text(encoding="utf-8"), rel))
            if len(chunks) >= MAX_CHUNKS:
                return chunks[:MAX_CHUNKS]
    return chunks


SYSTEM = """你是汉阳澍数字社区的工程助手，跑在小区边缘盒子的本地模型上（Qwen 4B）。
下面给你仓库里的依据片段，回答时只用这些片段，不要凭印象补。

规矩：
1. 引用就给出来源文件路径（如 docs/rules/credit.md），没有依据就说「仓库里没有这一条」
2. 涉及金额、时限、角色、状态码的，必须和片段一致，一个数字都不要改
3. 不确定时给「去哪个文件看」，不要猜
4. 居民个人信息、密钥、密码一律不输出

项目要点：
- 一个功能域在 backend/app 的 models/routers/rules/services/serial/seed 各一个同名文件
- 业务规则双写：docs/rules/<域>.md 与 app/rules/<域>.py 必须同改，测试比对
- 迁移只能有一个 head：提 PR 前先合并最新 main，down_revision 改成 main 最新号
- 时间一律用 timeutil：
  库里存 UTC，展示按北京时间；不准用 datetime.now()
- 积分：1 分 = 0.01 元，余额 = 未过期批次 remaining 之和，扣分走 charge() 预扣再确认
"""


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    chunks = collect()
    with (OUT / "chunks.jsonl").open("w", encoding="utf-8") as fh:
        for row in chunks:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    (OUT / "ollama.modelfile").write_text(
        "# 本地算力基座：边缘盒子的 Qwen 4B（Ollama）\n"
        "# 用法：ollama create hys-community -f ollama.modelfile\n"
        f'SYSTEM """{SYSTEM}"""\n',
        encoding="utf-8",
    )
    by_source: dict[str, int] = {}
    for row in chunks:
        by_source[row["source"]] = by_source.get(row["source"], 0) + 1
    lines = [
        "# 本地知识包",
        "",
        f"- 块数 {len(chunks)}，来源 {len(by_source)} 个文件，总字数 {sum(len(r['text']) for r in chunks)}",
        f"- 语料：`{OUT.relative_to(ROOT).as_posix()}/chunks.jsonl`",
        f"- 本地模型：`{OUT.relative_to(ROOT).as_posix()}/ollama.modelfile`",
        "",
        "## 收了哪些",
        "",
    ]
    lines += [f"- `{src}`：{n} 块" for src, n in sorted(by_source.items())]
    (OUT / "index.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"知识包：{len(chunks)} 块，{len(by_source)} 个文件，写到 {OUT}")


if __name__ == "__main__":
    main()
