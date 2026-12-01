# 智能体

物业客服、家庭管家智能体与知识库由 B 负责；报修追问流程和报修评测集归报修建单（A）。计划目录：

```
agents/
  hello-test/         # W1：联调用测试智能体，只能用 hello 的 echo、now
  repair-test/        # W2：联调用报修测试智能体，只能用 create_ticket，不追问直接建单（A2-23～A2-25）
  property-service/   # 物业客服智能体：W1 提示词（B1-14 角色与语气、B1-15 不编造），W2 接 search_faq
  repair/             # 报修助手：报修追问流程（A2-27～A2-30），评测集 evals/repair.toml（A2-26）
  home-butler/        # W5：家庭管家智能体（入口：报修 / 查进度 / 通知 / 活动报名）
  study-buddy/        # 成长伙伴：儿童模式陪孩子做题，讲思路不给答案（B1-54 提示词初稿，B3-50 讲题智能体）
  marketing-copy/     # 营销文案：商户端按朋友圈、小红书、抖音脚本写宣传文案（B1-55 提示词初稿，B2-58 文案生成接口）
  shop-manager/       # AI 店长：商户端首页对话，查经营报告、爆品、补货、排班（B4-49，工具在 hys-shop，D-216）
  drawing/            # AI 绘画的生图提示词，不是对话智能体，没有 agent.toml（B1-53 卡通头像风格）
  knowledge/          # W2：物业 FAQ 问答对（≥100 条，标出处）
  evals/              # 评测集，一个智能体一个 TOML 文件，格式见 evals/README.md（B1-16，D-018）
```

提示词和工具清单写在这里，由中台的智能体运行时（`backend/app/agent/`）读取，不用 Dify（D-013）；改提示词走 PR。

每个智能体一个目录，两个文件（照 `hello-test/`）：

- `agent.toml`：`name`（显示名）、`tools`（允许调用的 MCP 工具名，网关上必须有）；
- `prompt.md`：系统提示词。

本机调试（A2-22，先按 `mcp/README.md` 起中台、网关和要用的 MCP，签好令牌设成 `MCP_GATEWAY_TOKEN`，推理模型按 `.env.example` 设好 `AI_API_KEY`）：

```powershell
cd backend
python -m app.agent.chat hello-test --tools          # 列出能用的工具
python -m app.agent.chat hello-test                  # 多轮对话，空行退出
python -m app.agent.chat hello-test "现在几点"        # 只问一句
python -m app.agent.chat hello-test --resident 1     # 以本机库里 1 号居民的身份对话，工具拿到的就是这位居民和他的房屋
```

每一步都打印出来，看得出慢在哪、模型调了什么：

```text
你：现在几点
  [模型] 第 1 次  1.2s  → 调用 now
  [工具] now {}  35ms
         → {"ok": true, "data": {"now": "2026-11-05T15:02:11+08:00", "timezone": "Asia/Shanghai"}}
  [模型] 第 2 次  0.9s  → 答复
Hello 测试：现在是下午三点零二分。
  （本句 2.2s：模型 2 次 2.1s，工具 1 次 35ms；调用链 3f2a9c0d1e4b5a67，后台「审计日志」按它能查到这句话的工具调用）
```

知识库检索（A1-30）：条目存中台 `knowledge_chunk` 表，用命令行写入和试检索（要 `DASHSCOPE_API_KEY`）：

```powershell
cd backend
python -m app.agent.kb load tests/data/knowledge_sample.jsonl --collection demo   # 整库替换写入，jsonl 每行 {title, content, source}
python -m app.agent.kb search "家里停水了怎么办" --collection demo
```

提示词要点：身份、语气、不知道就转人工；涉及居民数据一律调工具，不编造。

## 新增一个智能体（照着做，A2-09）

以「quality-check 报修质检」为例，换成自己的智能体。

1. **建目录**：`agents/quality-check/`（目录名用小写英文和连字符，它就是智能体的编号，命令行、评测集都用它）。
2. **写 `agent.toml`**：

   ```toml
   # 报修质检：看完工照片和描述，判断要不要回访（计划表编号；挂了哪些 MCP 服务）
   name = "报修质检"                       # 显示名
   tools = ["get_ticket", "search_faq"]    # 允许调用的 MCP 工具名；不挂工具写 tools = []
   ```

   - `tools` 里的每个工具都要在 `docs/mcp-tools/` 里定义过、网关上真的有；写了网关上没有的工具，运行时直接报错，不会悄悄少一个。
   - 模型每一轮只看得到这里列的工具；模型想调没列的工具，运行时不执行，把「没有授权」交回模型。
   - 只列这个智能体真用得到的工具，工具越多模型越容易选错。
3. **写 `prompt.md`**（系统提示词，照 `property-service/prompt.md` 的结构）：
   - **身份与口吻**：你是谁、替谁说话、对谁说话、称呼和语气、一次回复多长。
   - **能做什么、不能做什么**：范围之外的事怎么回（转人工、指路到哪个服务）。
   - **工具怎么用**：每个工具一句「什么时候调」，例如「居民问工单进度时先调 `list_my_tickets`」。居民的数据（工单、账单、房屋、身份）一律调工具查，不凭对话里说的编造，也不让居民报编号或手机号来「核实身份」——身份由网关注入。
   - **只说有依据的话**：没查到就说没查到、问要不要转人工；不编电话、金额、日期、规定，不替物业做承诺。
   - **紧急情况**：燃气、火情、有人摔倒等，先给安全提示，再按 `docs/rules/` 里对应的规定处理。
   - 提示词里不写具体时限、分类、金额：这些在 `backend/app/rules/` 和知识库里，靠工具返回，改规则时不用回来改提示词。
4. **签令牌**：智能体经网关调工具要带自己的令牌（A2-13）。管理后台「审计与计量 → 智能体令牌 → 签发令牌」，名称写 `agent.toml` 的 `name`，「可调用的服务」勾上 `tools` 里那些工具所在的服务（只勾用得到的）；本地也可以：

   ```powershell
   cd backend
   python -m app.agent.token 报修质检 hys-ticket,hys-knowledge
   ```

   完整令牌只显示一次，设成环境变量 `MCP_GATEWAY_TOKEN`。现在运行时只读这一个变量，命令行试对话时设成要试的那个智能体的令牌；居民端对话接口按智能体分别用各自的令牌，在接对话接口时做。审计日志里「智能体」一列显示的就是令牌的名称。
5. **试对话**（先按 `mcp/README.md` 起中台、网关和要用的 MCP，推理模型按 `.env.example` 设好 `AI_API_KEY`）：

   ```powershell
   cd backend
   python -m app.agent.chat quality-check --tools                # 能列出 tools 里的全部工具，才说明令牌范围、注册表和网关都配对了
   python -m app.agent.chat quality-check --resident 1           # 以 1 号居民的身份多轮对话，空行退出
   ```

   终端里每次模型调用、工具调用（参数、结果、耗时）都打印出来；每次工具调用也会出现在管理后台「审计与计量 → 审计日志」里，按智能体或调用链编号筛选可以核对它调了什么。
6. **评测集**：新建 `agents/evals/quality-check.toml`，格式见 `evals/README.md`；`backend/tests/test_evals.py` 会检查格式，`python -m app.agent.evalrun` 跑准确率。
7. **提 PR**：提示词、`agent.toml`、评测集一起提，PR 描述写上用评测集跑出的准确率。
