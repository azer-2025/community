# hys-ticket 工单（W2 模拟版、W3 正式版；报修建单 · A，工单进度与催单、评价与回访 · B）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| create_ticket | `category`、`urgency`、`title`、`description`、`photos[]?`、`idempotency_key` | 工单号、处理时限 | 写 |
| get_ticket | `ticket_no` | 工单号、标题、分类、紧急度、状态、处理时限 `due_at`、师傅称呼、处理记录、能做的操作 | 读 |
| list_my_tickets | `status?` | 本户工单：工单号、标题、状态、处理时限 `due_at`、是否已评价 `rated` | 读 |
| cancel_ticket | `ticket_no`、`reason`、`idempotency_key` | — | 写 |
| escalate | `ticket_no`、`reason`、`idempotency_key` | 是否已催（`urged`）、下次可催时间（`next_allowed_at`） | 写 |
| rate_ticket | `ticket_no`、`stars`(1–5)、`tags[]?`、`comment?`、`idempotency_key` | — | 写 |

待实现：`get_ticket`、`list_my_tickets`、`cancel_ticket`、`escalate`、`rate_ticket`

`create_ticket` 归报修建单（A）；`get_ticket`、`list_my_tickets`、`cancel_ticket`、`escalate`（催单）归工单进度与催单（B）；`rate_ticket` 归评价与回访（B）。

只能查、改本户工单（按网关注入的 `household_id` 当前房屋，D-017）；查别户的工单号和工单不存在一样，返回 `not_found`。写类工具同一个 `idempotency_key` 重复调用返回第一次的结果，不重复执行；`create_ticket` 重复调用返回同一张单。

规则（取消原因、催单间隔、评价期限与标签）以 `docs/rules/tickets.md` 为准，工具不另定。

**create_ticket**：照片可以不传，居民只说一句「楼道灯坏了」也能建单；居民发了照片，`photos[]` 填对话里照片的编号（`file_id`，居民端先经 `POST /api/resident/uploads` 传好，D-129），最多 6 张，只能用这位居民自己传的、还没用来报修过的，否则返回 `invalid_argument`。工单的 `house_id` 记报修人当前的房屋（网关注入的 `household_id`）；楼道、电梯这类公共区域报修，地点写在 `description` 里。分类取 `docs/rules/tickets.md` 的报修分类，紧急度取 `normal` / `urgent` / `critical`，判断不了填 `urgent`（D-014）；不合规则返回 `invalid_argument`，说明里列出能填的值。居民没绑定房屋（或现在绑的不是这套房），或者不是居民在对话，返回 `not_bound`。成功返回 `ticket_no`、`title`、`category`、`urgency`、处理时限 `due_at`（北京时间，带 `+08:00`：模型会把 `Z` 结尾的 UTC 时间直接当北京时间念给居民）。

**get_ticket**：师傅只给称呼（如「王师傅」），不给电话（D-014）；处理记录是时间、动作、说明的列表，按时间倒序。「能做的操作」是 `cancel`、`escalate`、`accept`、`return`、`rate` 中当前可做的几个，智能体据此决定提示居民什么；验收（`accept`、`return`）要看完工照片，智能体只回工单卡片，让居民在详情页操作，不提供验收工具。

**list_my_tickets**：`status` 取 `open`（进行中，默认，全部返回）或 `ended`（已结束，最近 10 张）。

**cancel_ticket**：只有待派单、已派单的单能取消，其他状态返回 `not_cancelable` 和「师傅已经在处理了，要取消请联系物业客服」。`reason` 取 `docs/rules/tickets.md` 的取消原因之一。智能体先复述工单号、标题和原因让居民确认，居民确认后再调用（同 D-015 的报修确认卡）。

**escalate**：同一张单 1 小时内只能催一次，不改紧急度：催成功返回 `urged: true`；1 小时内再催返回 `urged: false` 和 `next_allowed_at`，不再通知（D-015）。

**rate_ticket**：`tags[]` 是评价标签，4 星及以上只能选好评标签，3 星及以下只能选差评标签；每张单只能评一次，完成后 7 天内可评（D-016）。

## 返回的错误码

- `not_found`：工单不存在，或不是本户的。
- `not_cancelable`：当前状态不能取消。
- `not_ratable`：还没完成、已评价过或超过 7 天。
- `not_bound`：没有绑定房屋，不能报修（`create_ticket`）。
- `invalid_argument`：参数不合规则，如分类、紧急度、原因、星数、标签不在规则里。
