# D-204 第 1 波 MCP 工具定稿：写类工具都带幂等键，身份工具改名去重，通知只发本人，派单不走 MCP，报修照片可不传

- 日期：2026-11-04
- 决定：
  - 通用约定（`docs/mcp-tools/README.md`）：写、交易类工具都带必填参数 `idempotency_key`，同一个键重复调用返回第一次的结果，不重复执行。工具只给智能体用；派单、超时提醒、呼救升级等系统动作由后端规则直接执行，系统通知由后端直接调消息通道，不走 MCP。
  - 工单（`ticket.md`，B 的工具）：新增 `cancel_ticket`，智能体先复述工单号、标题和原因，居民确认后再调用；验收不做工具，智能体只回工单卡片。`escalate`、`rate_ticket`、`cancel_ticket` 带 `idempotency_key`。`get_ticket` 只给师傅称呼、不给电话，另返回当前能做的操作；`list_my_tickets` 的 `status` 取 `open` / `ended`；错误码 `not_found`、`not_cancelable`、`not_ratable`、`invalid_argument`，查别户的工单和不存在一样返回 `not_found`。
  - `get_ticket` 一期不加「预计到场」：师傅端不填预计到场时间（D-019 只记到场打卡），没有数据来源。居民问「师傅什么时候到」，智能体按 `get_ticket` 的状态、处理时限 `due_at` 和处理记录回答，超时了可以催单。计划表 A4-17、A4-18（派单 MCP `get_assignment`）随 `hys-dispatch` 拿掉，改用 `get_ticket`。
  - 报修（`create_ticket`，A）：`photos[]` 改为可选；工单 `house_id` 记报修人当前房屋，楼道、电梯等公共区域的地点写在 `description` 里。
  - 身份（`identity.md`，A）：`get_current_user` 改名 `get_current_resident`；去掉和 `get_household` 重复的 `list_members`；`get_household` 返回当前房屋、同户成员和名下房屋数，名下多套房时智能体先确认居民说的是哪套，不替居民切换（D-017）。
  - 通知（`notify.md`，A）：去掉按号码、openid 发送的 `send_sms`、`send_template`，只留 `send_notice_to_resident`（只发本人、限频、模板只用开放给智能体的）和 `get_delivery_status`。模板清单和限频数值 W4 写进 `docs/rules/notify.md`。
  - 派单（A）：删掉 `dispatch.md` 和 `hys_dispatch`，派单由后端规则执行，没有智能体调用。
  - 银发守护（`eldercare.md`，A）：`acknowledge_alert`、`checkin` 带 `idempotency_key`。
  - B 的另外两个写类工具也按通用约定带 `idempotency_key`：`handoff_to_human`（`handoff.md`）、`signup_activity`（`knowledge.md`）。
- 理由：没有幂等键，网络重试会把第一次已经成功的催单、报名、转人工当成重复请求处理，智能体就会告诉居民「已经催过了」「已经报过名」，实际是刚刚第一次成功。让模型自己填号码就能给任意号码发消息，和「居民身份不作为参数」冲突，所以通知只发本人。派单工具没有调用方（后台和规则引擎都不走 MCP），留着只会让工具清单和实际不一致。「预计到场」没有数据来源，加了只能让智能体编时间。
  没选：保留 `hys-dispatch` 给以后的智能体用（没有确定的调用方，等需要时再加）；`get_ticket` 返回按派单时间估算的到场时间（估算不准，居民会当成承诺）。
- 谁同意：A、B（A 在 Issue #69 勾选了 M1～M9，按结论改了自己的工具文件，PR #91，B 已 Approve；`get_ticket` 不加预计到场和 B 两个工具加幂等键是 A 在 #91 里提、B 定的）
- 关联：计划表 AB1-02；Issue #69、PR #70、#91；D-014、D-015、D-017、D-019、`docs/mcp-tools/`
