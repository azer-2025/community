# hys-medication 用药提醒（W4，AI 用药提醒 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| list_medications | `person_id?` | 谁的药 `person`、在吃的药（药名、每次多少、一天几次、几点、什么时候吃、还能吃几天）、能看的家人 `people` | 读 |
| today_doses | `person_id?` | 今天每个时间的药和状态 `state`、打了几次电话、最近连着几次没吃 `missed_streak`、快吃完的药 `refills` | 读 |
| add_medication | `name`、`dose?`、`dose_unit?`、`times_per_day?`、`timing?`、`as_needed?`、`note?`、`person_id?`、`idempotency_key` | 草稿编号 `draft_id`、`confirmed: false`、服务卡 `card` | 写 |

给家庭管家用（D-108、D-121）。规则（提醒时间、打电话、漏吃告诉家属、续药）以 `docs/rules/medication.md` 为准，工具不另定。

**谁的药**：不填 `person_id` 是正在对话的居民自己；看家人的填 `list_medications` 返回的 `people[].person_id`（同户成员 D-109、我是授权家属的老人 D-208）。看不了的人和不存在一样返回 `not_found`；那个人还没本人同意过用药提醒返回 `not_agreed`，说明里写明要本人在自己手机上点一次同意。不是居民在对话（网关没注入 `user_id`）返回 `not_bound`。

**today_doses**：`state` 取 `pending`（还没提醒）、`reminded`（发过消息）、`called`（打过电话）、`taken`（已吃）、`missed`（没吃）；居民问「药吃了没」照它答，不猜。`missed_streak` 大于等于 2 时可以提醒居民联系一下老人。

**add_medication**：只记一条**草稿**，不建药、不建提醒（D-108：对话里容易听错药名剂量）。返回服务卡（`type: service`，D-102），按钮进用药页面的确认页，本人或家人对照药盒核对、点确认后才开始提醒；智能体要说「记下了，请点卡片核对一下」，不说「已经设好提醒了」。`dose_unit` 取规则里的用量单位，`timing` 取 `before_meal`、`with_meal`、`after_meal`、`empty`、`bedtime` 或空；不合规则返回 `invalid_argument`。同一个 `idempotency_key` 重复调用返回同一条草稿（网关做）。

不提供停药、改剂量、改提醒时间的工具：这些在页面里由本人操作；智能体也不能叫居民停药、换药、改剂量，配伍问题只说「可能有冲突，先问医生或药师」。
