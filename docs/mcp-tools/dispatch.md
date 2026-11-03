# hys-dispatch 派单（W4，自动派单 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| recommend_assignee | `ticket_no` | 候选师傅（按技能、在岗、手上单数排序） | 读 |
| assign | `ticket_no`、`worker_id` | — | 写 |
| reassign | `ticket_no`、`worker_id`、`reason` | — | 写 |

只给规则引擎用，居民侧智能体不授权。
