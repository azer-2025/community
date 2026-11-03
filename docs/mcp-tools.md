# MCP 工具清单（初稿）

> W1 两人一起定稿（计划表 AB1-02）。工具名、参数、返回定稿后再开工写 MCP；改动走合并请求，A、B 都要看过。各服务按功能归属，标在标题里。
> 风险等级：**读**（只查询）/ **写**（改业务数据）/ **交易**（涉及钱或不可撤销的外部动作）。写和交易类工具网关要做幂等和限流。

通用约定：

- 居民身份不作为参数：网关把 `user_id`、`household_id`、`agent`、`trace_id` 注入调用上下文，工具从上下文取。
- 返回统一为 `{ "ok": true, "data": ... }` 或 `{ "ok": false, "error": { "code": "...", "message": "给居民看的一句话" } }`。
- 时间一律 ISO 8601（带时区）。

## hys-identity 身份与授权（W2，居民身份与绑定 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| get_current_user | — | 姓名、手机号后四位、与房屋关系 | 读 |
| get_household | — | 房屋（楼栋/单元/房号）、成员列表 | 读 |
| list_members | — | 同户成员（姓名、关系） | 读 |
| check_consent | `scope`: `basic` / `health` | 是否已同意 | 读 |

## hys-ticket 工单（W2 模拟版，W3 正式版）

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

## hys-dispatch 派单（W4，自动派单 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| recommend_assignee | `ticket_no` | 候选师傅（按技能、在岗、手上单数排序） | 读 |
| assign | `ticket_no`、`worker_id` | — | 写 |
| reassign | `ticket_no`、`worker_id`、`reason` | — | 写 |

只给规则引擎用，居民侧智能体不授权。

## hys-notify 消息通知（W4，消息通知 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| send_sms | `phone`、`template`、`params` | `message_id` | 交易 |
| send_template | `openid`、`template`、`params` | `message_id` | 交易 |
| get_delivery_status | `message_id` | 送达状态 | 读 |

## hys-eldercare 银发守护（W5，呼救链路 / 未报平安 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| get_alert_status | `alert_id?` | 告警状态与处理记录 | 读 |
| acknowledge_alert | `alert_id` | — | 写 |
| checkin | — | 今日已报平安 | 写 |

呼救的触发与升级由规则引擎直接执行，**不经过大模型**。

## hys-handoff 人工转接（W6，人工转接与坐席 · B）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| handoff_to_human | `reason` | 排队位置 | 写 |
| get_queue_status | — | 排队位置、预计等待 | 读 |

转人工时网关把本次会话的完整对话一并推给坐席。

## hys-knowledge 知识与社区信息（W2 起，B）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| search_faq | `query` | 问答片段 + 出处 | 读 |
| get_notice | `notice_id?` / `days?` | 已发布的社区通知 | 读 |
| list_activities | `from?`、`to?` | 已发布活动、剩余名额 | 读 |
| signup_activity | `activity_id` | 报名结果 | 写 |
