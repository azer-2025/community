# D-018 问答评测集格式：一个智能体一个 TOML 文件，每题写类别、期望要点和不能出现的内容

- 日期：2026-11-03
- 决定：
  - 评测集放 `agents/evals/<智能体目录名>.toml`，格式见 `agents/evals/README.md`。每题必填 `id`、`category`、`question`、`points`（期望要点），可选 `before`（多轮时前面的话）、`faq`（应依据的 FAQ 编号，`[]` 表示知识库里没有）、`forbid`（不能出现的内容）、`expect`（给脚本直接比对的结构化期望）、`note`；文件头写 `categories`（本文件的类别）和 `forbid_all`（每题都不能出现的内容）。
  - 判分：一题的期望要点全部做到，并且没有出现 `forbid`、`forbid_all` 里的内容，才算通过；准确率 = 通过题数 ÷ 总题数，同时按类别分别算。每条要点要写成能单独判「做到 / 没做到」的话。
  - `faq` 只能引用状态为「已有依据」的条目，待物业确认的不入库，不能当依据。
  - `backend/tests/test_evals.py` 在 CI 里检查格式：字段、编号、类别、FAQ 编号存在且已有依据。
  - 物业客服第一批 33 条（`property-service.toml`）来自 B1-14、B1-15 的抽测题；批量评测脚本和评测报告是 W2（B）。
- 理由：
  - 用 TOML，是因为评测题要人写、人审，中文长句和列表比 JSONL 好读，diff 也清楚；Python 自带 `tomllib`，不加依赖；`agent.toml` 已经用 TOML。
  - 期望要点逐条写，而不写标准答案：智能体每次措辞都不一样，按要点判才稳定。
  - 用 `faq` 标依据，同一份题既能模拟 `search_faq` 的返回只测提示词，也能接真实知识库，顺带看检索有没有命中。
- 谁同意：A、B（A 在 PR #54 批准）；A 的报修评测集、模型对比评测要用的话，结构化的期望写进 `expect`
- 关联：B1-16、`agents/evals/README.md`、`agents/evals/property-service.toml`、`backend/tests/test_evals.py`
