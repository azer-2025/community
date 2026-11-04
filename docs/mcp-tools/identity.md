# hys-identity 身份与授权（W2，居民身份与绑定 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| get_current_resident | — | 姓名、手机号后四位、与当前房屋的关系 | 读 |
| get_household | — | 当前房屋（楼栋/单元/房号）、同户成员（姓名、关系）、名下房屋数 | 读 |
| check_consent | `scope`: `basic` / `health` | 是否已同意 | 读 |

都按网关注入的 `user_id`、`household_id` 取，只返回本人和当前房屋的信息。一人可以绑定多套房（D-017），`household_id` 是居民当前选的那套；`get_household` 的名下房屋数大于 1 时，智能体先确认居民说的是哪套房，不是当前这套就提示居民切换房屋，不替居民切换。
