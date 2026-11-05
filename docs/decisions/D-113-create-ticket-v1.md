# D-113 工单 MCP 建单 v1：只给已绑定的当前房屋建单，不合规则返回 invalid_argument，同一服务的工具分人写时文档标「待实现」

- 日期：2026-11-05
- 决定：
  - **建单（A2-23）**：`mcp/hys_ticket/` 先只写 `create_ticket`，端口 8202。居民和房屋只取网关注入的身份（`user_id`、`household_id`），调中台内部接口 `POST /api/internal/tickets` 建单，来源记 `ai`，处理人记居民姓名；照片地址记在「建单」这条处理记录的 `photos` 上（工单表没有照片列，完工照片 B1-18 也记在处理记录上）。返回 `ticket_no`、`title`、`category`、`urgency`、`due_at`；`due_at` 是带 `+08:00` 的北京时间（`timeutil.cn_iso`），联调时模型把 `Z` 结尾的 UTC 时间直接当北京时间告诉居民，差了 8 小时。
  - **绑定核对**：中台再核对一次——居民不存在、还没绑定（`resident.activated` 为假）、或现在绑的不是身份里的房屋，都返回 403；工具转成 `not_bound`「您还没有绑定房屋，绑定后才能报修」。身份里没有居民（不是居民在对话）时工具直接返回 `not_bound`，不调中台。`not_bound` 加进 `docs/mcp-tools/ticket.md` 的错误码。
  - **参数校验（A2-24）**：分类、紧急度只在中台按 `app/rules/tickets.py` 校验（`services/tickets.py` 的 `create_ticket`，后台手工建单也走它），不合规返回 400，工具转成 `invalid_argument`；说明里列出能填的值（「报修分类只能是：水电、管道漏水……，没有「下水道」」），模型照着改了再调。标题 2～100 字、描述最多 2000 字、照片最多 9 张是输入上限，不是业务规则，写在 `services/tickets.py`，不进规则双写。
  - 工具参数说明里给模型列出分类和紧急度（MCP 是独立进程，不导入中台代码），契约测试 `test_descriptions_match_rules` 比对它和 `app/rules/tickets.py`，规则改了测试失败，提醒同步改说明。
  - **待实现**：一个服务的工具由两人分几次写时，文档表格下面写一行「待实现：`get_ticket`、……」，`mcp/tests/test_tools_doc.py` 比对时允许服务里暂时没有这几个工具；写好一个就要从这一行删掉一个，否则比对失败。`ticket.md` 现在列着 B 的 `get_ticket`、`list_my_tickets`、`cancel_ticket`、`escalate`、`rate_ticket`。
  - 幂等不在工具里做，由网关做（D-112）；契约用例「幂等」经真起的网关调两次，只建一张单。
  - 联调智能体 `agents/repair-test/`：只有 `create_ticket`，不追问直接建单，只用来验证链路；报修追问流程（A2-27～A2-30）写进正式智能体的报修分支。
- 理由：身份只信网关（D-112），中台再核对绑定，网关或令牌出了问题也建不到别人家；规则只在中台一处校验，后台手工建单和智能体建单用同一套。错误说明列出可选值，模型一次就能改对，不用把整张规则表塞进提示词。
- 没选：
  - 工具里自己校验分类（MCP 要复制一份规则，两处迟早不一致）。
  - 等 B 的工具写好再一起上线 hys-ticket（建单和后面的报修追问流程都要等）；把 `create_ticket` 单独拆一个服务（工具表按功能归在一个服务里，D-204 已定）；比对测试改成「文档有、服务里没有」不报错（以后漏写工具就查不出来）。
  - 照片加一列到工单表（要迁移，且完工照片已经记在处理记录上）。
- 谁同意：A；待 B 确认（本 PR Approve 即同意）
- 关联：计划 Issue #8（A2-23～A2-25）；D-014、D-112、D-204；`docs/mcp-tools/ticket.md`；`mcp/hys_ticket/`；`backend/app/services/tickets.py`
