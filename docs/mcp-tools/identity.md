# hys-identity 身份与授权（W2，居民身份与绑定 · A）

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| get_current_user | — | 姓名、手机号后四位、与房屋关系 | 读 |
| get_household | — | 房屋（楼栋/单元/房号）、成员列表 | 读 |
| list_members | — | 同户成员（姓名、关系） | 读 |
| check_consent | `scope`: `basic` / `health` | 是否已同意 | 读 |
