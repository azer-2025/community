# hys-identity 身份与授权（W3，居民身份与绑定 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| get_current_resident | — | 是否已绑定；绑定了给称呼（姓名）、手机号后四位、身份（业主 / 家属 / 租户）、当前房屋、名下绑了几套房；没绑定给引导文案和绑定页地址 | 读 |
| list_my_houses | — | 本人绑定的每套房：楼栋、单元、房号、地址、身份、是不是当前这套；当前这套排第一 | 读 |
| get_household | — | 当前房屋（楼栋/单元/房号）、同户成员（姓名、关系）、名下房屋数 | 读 |
| check_consent | `scope`: `basic` / `health` | 是否已同意 | 读 |

待实现：`get_household`、`check_consent`

都按网关注入的 `user_id`、`household_id` 取，只返回本人和当前房屋的信息（D-128，A3-17～A3-19）。一人可以绑定多套房（D-017），`household_id` 是居民当前选的那套；名下房屋数大于 1 时，智能体先确认居民说的是哪套房，不是当前这套就提示居民切换房屋，不替居民切换。

**get_current_resident**：管家开口前先调它，知道怎么称呼、是不是已经绑定。没绑定不算出错，返回 `{"bound": false, "message": 引导文案, "link": "/s/bind/"}`，智能体把引导文案告诉居民并给绑定页链接；已绑定返回 `{"bound": true, "name", "phone_tail", "relation", "house": {"id", "building", "unit", "room", "address"}, "house_count"}`。手机号只给后四位。

**list_my_houses**：返回 `{"houses": [{"id", "building", "unit", "room", "address", "relation", "current"}]}`。

**没绑定（A3-19）**：会话里没有居民（还没绑定的人进来对话）、居民从台账里移除了、或者当前房屋已经不是他绑定的那套，`list_my_houses` 返回 `not_bound`，`message` 是 `docs/rules/resident.md`「没绑定时」的引导文案，智能体原样转告，不自己编。其他服务的工具没绑定时也用 `not_bound` 这个错误码（如 `create_ticket`、`search_photos`）。

## 错误码

- `not_bound`：没有绑定房屋（`list_my_houses`）。
