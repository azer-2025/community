# 智能体

物业客服、家庭管家智能体与知识库由 B 负责；报修追问流程和报修评测集归报修建单（A）。计划目录：

```
agents/
  hello-test/         # W1：联调用测试智能体，只能用 hello 的 echo、now
  property-service/   # 物业客服智能体：W1 提示词（B1-14 角色与语气、B1-15 不编造），W2 接 search_faq
  home-butler/        # W5：家庭管家智能体（入口：报修 / 查进度 / 通知 / 活动报名）
  study-buddy/        # 成长伙伴：儿童模式陪孩子做题，讲思路不给答案（B1-54 提示词初稿，B3-50 讲题智能体）
  marketing-copy/     # 营销文案：商户端按朋友圈、小红书、抖音脚本写宣传文案（B1-55 提示词初稿，B2-58 文案生成接口）
  drawing/            # AI 绘画的生图提示词，不是对话智能体，没有 agent.toml（B1-53 卡通头像风格）
  knowledge/          # W2：物业 FAQ 问答对（≥100 条，标出处）
  evals/              # 评测集，一个智能体一个 TOML 文件，格式见 evals/README.md（B1-16，D-018）
```

提示词和工具清单写在这里，由中台的智能体运行时（`backend/app/agent/`）读取，不用 Dify（D-013）；改提示词走 PR。

每个智能体一个目录，两个文件（照 `hello-test/`）：

- `agent.toml`：`name`（显示名）、`tools`（允许调用的 MCP 工具名，网关上必须有）；
- `prompt.md`：系统提示词。

命令行试对话（先按 `mcp/README.md` 起网关和要用的 MCP，设好 `DEEPSEEK_API_KEY`）：

```powershell
cd backend
python -m app.agent.cli hello-test --tools      # 列出能用的工具
python -m app.agent.cli hello-test              # 多轮对话，空行退出
```

知识库检索（A1-30）：条目存中台 `knowledge_chunk` 表，用命令行写入和试检索（要 `DASHSCOPE_API_KEY`）：

```powershell
cd backend
python -m app.agent.kb load tests/data/knowledge_sample.jsonl --collection demo   # 整库替换写入，jsonl 每行 {title, content, source}
python -m app.agent.kb search "家里停水了怎么办" --collection demo
```

提示词要点：身份、语气、不知道就转人工；涉及居民数据一律调工具，不编造。
