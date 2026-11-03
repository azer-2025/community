# D-010 嵌入用阿里云百炼 text-embedding-v4（1024 维），重排序用 gte-rerank

- 日期：2026-11-03
- 决定：知识库检索的嵌入模型用阿里云百炼 `text-embedding-v4`，维度用默认的 1024；检索结果再用百炼的 `gte-rerank` 重排序（先向量召回若干条，重排序后取前几条）。
- 理由：中文检索效果好、价格低；1024 维和 2048 维的中文评测分差距小，存储和检索更省；有 OpenAI 兼容接口，Dify 直接支持。换嵌入模型或维度要把知识库全部重新向量化，所以先定死。
- 谁同意：A、B
- 2026-11-03 补记（A1-27、A1-30，接入时实测，待 B 确认）：
  - 重排序改用 `qwen3-rerank`：`gte-rerank` 已于 2026-05-30 下线（实测返回 AccessDenied），百炼文档推荐用 `qwen3-rerank` 替代。北京地域文本输入 0.5 元 / 百万 token，开通后 90 天内免费 100 万 token。`gte-rerank-v2`、`qwen3.7-text-rerank` 也能调，后者实测区分度最好，但官网没查到价格，先不用；环境变量 `RERANK_MODEL` 可换。
  - `text-embedding-v4` 照旧：北京地域 0.5 元 / 百万 token，免费 100 万 token；每次最多 10 条。走 OpenAI 兼容接口 `https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings`，重排序走 `/api/v1/services/rerank/text-rerank/text-rerank`。
  - 向量存中台 PostgreSQL 的 pgvector（`knowledge_chunk` 表，`vector(1024)`），数据库镜像换成 `pgvector/pgvector:pg16`（同为 PostgreSQL 16，数据卷不用迁移）。本地 SQLite 没有 pgvector，向量存 JSON、召回在内存里算，只用于开发。
  - 检索流程：问题嵌入 → 余弦相似度召回 20 条 → 重排序取前 5 条（`backend/app/agent/knowledge.py`）。
- 关联：A1-11、A1-27、A1-30、`docs/architecture.md`「模型」
