# hys-notify 消息通知（W4，消息通知 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| send_notice_to_resident | `template`、`params`、`idempotency_key` | `message_id` | 交易 |
| get_delivery_status | `message_id` | 送达状态 | 读 |

**send_notice_to_resident**：只发给居民本人（网关注入的 `user_id`），不接受手机号、openid 参数。关注了公众号的发模板消息，没关注的发短信，渠道由后端选。`template` 只能用开放给智能体的模板，`params` 按模板校验；同一位居民限频，超了返回 `rate_limited`。模板清单和限频数值做消息通知（W4）时写进 `docs/rules/notify.md`。

**get_delivery_status**：只能查本人收到的消息，别人的 `message_id` 和不存在一样，返回 `not_found`。

派单、接单、完工、超时、呼救、用药提醒这些系统通知由后端直接调消息通道，不走这个工具。
