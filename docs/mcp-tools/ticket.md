# hys-ticket 工单（W2 模拟版，W3 正式版）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| create_ticket | `category`、`urgency`、`title`、`description`、`photos[]`、`idempotency_key` | 工单号、处理时限 | 写 |
| get_ticket | `ticket_no` | 状态、师傅、处理记录 | 读 |
| list_my_tickets | `status?` | 本户工单列表 | 读 |
| rate_ticket | `ticket_no`、`stars`(1–5)、`tags[]?`、`comment?` | — | 写 |
| escalate | `ticket_no`、`reason` | 是否已催（`urged`）、下次可催时间（`next_allowed_at`） | 写 |

`create_ticket` 归报修建单（A）；`get_ticket`、`list_my_tickets`、`escalate`（催单）归工单进度与催单（B）；`rate_ticket` 归评价与回访（B）。

只能查、改本户工单；`create_ticket` 同一个 `idempotency_key` 重复调用返回同一张单。

`escalate` 同一张单 1 小时内只能催一次，不改紧急度：催成功返回 `urged: true`；1 小时内再催返回 `urged: false` 和 `next_allowed_at`，不再通知（D-015）。

`rate_ticket` 的 `tags[]` 是评价标签（如「修得好」「来得慢」）；每张单只能评一次，完成后 7 天内可评（D-016）。
