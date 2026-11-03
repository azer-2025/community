# hys-notify 消息通知（W4，消息通知 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| send_sms | `phone`、`template`、`params` | `message_id` | 交易 |
| send_template | `openid`、`template`、`params` | `message_id` | 交易 |
| get_delivery_status | `message_id` | 送达状态 | 读 |
