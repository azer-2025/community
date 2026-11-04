# hys-handoff 人工转接（W6，人工转接与坐席 · B）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| handoff_to_human | `reason`、`idempotency_key` | 排队位置 | 写 |
| get_queue_status | — | 排队位置、预计等待 | 读 |

转人工时网关把本次会话的完整对话一并推给坐席。
