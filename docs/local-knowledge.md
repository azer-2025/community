# 本地算力基座：知识包怎么用

对应「把这次做的东西存到本地算力基座」这件事。生成器是 `backend/app/agent/kb_pack.py`，
产出在 `backend/data/kb/`（`backend/data/` 已在 `.gitignore` 里，语料不入库）。

## 一、生成

```bash
cd backend
python -m app.agent.kb_pack
```

产出三样：

| 文件 | 内容 |
|---|---|
| `data/kb/chunks.jsonl` | 分块语料，一行一块，带 `source`（文件路径）、`heading`、`text` |
| `data/kb/ollama.modelfile` | 本地 Qwen 4B 的 Modelfile，SYSTEM 里带项目约定 |
| `data/kb/index.md` | 收了哪些文件、各多少块、总字数 |

当前规模：**731 块 / 180 个文件 / 32 万字**，来源是决策记录（`docs/decisions/`）、
业务规则（`docs/rules/`）、MCP 工具说明、AI 评测与方案、`CLAUDE.md`。

## 二、装进边缘盒子的 Ollama

```bash
# 1) 建模型（把 Modelfile 里的 SYSTEM 和基础模型包在一起）
ollama create hys-community -f data/kb/ollama.modelfile

# 2) 跑
ollama run hys-community
```

Modelfile 里的 SYSTEM 已经写了四条规矩：只用片段、给出来源、数字不改、不输出个人信息。
**注意**：Modelfile 只带规矩，不带 32 万字语料——语料要按下面两种方式之一喂进去。

### 方式 A：检索增强（推荐）

边缘盒子用 `bge-m3` 把 `chunks.jsonl` 向量化，问答时先检索再拼上下文：

```bash
# 向量化（示例：ollama 的 embedding 接口）
curl http://127.0.0.1:11434/api/embeddings -d '{"model":"bge-m3","prompt":"积分怎么扣"}'
```

落库建议：`kb_chunk(id, source, heading, text, vec)`，检索按余弦相似度取 Top-5 再拼进提示词。
这和仓库里"知识库向量检索"那套（`docs/` + pgvector）是同一个思路，只是换成边缘盒子跑。

### 方式 B：关键词兜底

没装向量库时，按 `text` 里是否含查询词分组打分（仓库里 `knowledge` 服务的做法）。
召回会差一些，但盒子离线也能用。

## 三、什么时候要重新生成

- 改了 `docs/decisions/`、`docs/rules/`、`CLAUDE.md`
- 新增大功能（新表、新 MCP、新智能体）
- 每次发版前跑一次，和代码一起校验

建议挂到发布脚本里，作为发版步骤之一；生成只要几秒。

## 四、边界（别指望它做不到的事）

- **它不知道代码里没写进文档的东西**。比如某个服务的实现细节，只有读源码才知道——这类问题它应该回答"仓库里没有这一条，去看 `<文件>`"
- **它不会主动联网**：边缘盒子离线，题目里要求的时效性信息（政策金额调整）必须靠外部更新
- **32 万字塞不进 4B 模型的上下文**：一定要走检索，不能整包灌

## 五、为什么不直接微调

- 这次产出主要是**代码和文档**，不是对话语料；拿来微调，模型学到的是"文档腔"，不是"会做事"
- 4B 模型微调需要 GPU 和标注数据，周期以周计，而知识包今天就能用
- 文档一变就要重训，维护成本高；检索方案只要重新生成语料

如果后面真要做微调，正确的做法是：先用这套知识包跑检索问答，把**真实问答日志**攒下来，再拿这些日志当训练数据——那才是"会答这个项目的问题"的语料。
