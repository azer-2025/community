# hys-knowledge 知识与社区信息（W2 起，B）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| search_faq | `query` | 问答片段 + 出处 | 读 |
| get_notice | `notice_id?` / `days?` | 已发布的社区通知 | 读 |
| list_activities | `from?`、`to?` | 已发布活动、剩余名额 | 读 |
| signup_activity | `activity_id`、`idempotency_key` | 报名结果 | 写 |
