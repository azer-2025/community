# hys-eldercare 银发守护（W5，呼救链路 / 未报平安 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| get_alert_status | `alert_id?` | 告警状态与处理记录 | 读 |
| acknowledge_alert | `alert_id`、`idempotency_key` | — | 写 |
| checkin | `idempotency_key` | 今日已报平安 | 写 |

呼救的触发与升级由规则引擎直接执行，**不经过大模型**。
