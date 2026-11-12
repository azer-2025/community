# D-128 居民绑定房屋：验证码 + 逐级选房 + 台账核对，身份 MCP 给管家用

- 日期：2026-11-12
- 决定：
  - **验证码**（A3-10～A3-12）：沿用 `services/phone_code.py`（D-114），加用途 `resident_bind`。居民端接口 `POST /api/resident/phone-code`；手机号格式不对返回 400 中文提示。页面上的验证码输入组件 `web/resident/src/services/bind/pages/CodeField.tsx`：手机号填对了才能获取，倒计时按截止时间算（切后台回来也准），秒数取中台返回的 `cooldown_seconds`。
  - **选房**（A3-13、A3-15）：`GET /api/resident/houses/options` 楼栋 → 单元 → 房号逐级给，只给房号不给住户，按数字大小排；不用登录。选房弹层每一级都能输入筛选，只有一个单元时直接跳到房号。
  - **台账核对**（A3-14、A3-16）：`POST /api/resident/bind`，姓名 + 手机号 + 房屋和台账（B 的 `models/houses.py`）里同一条居民记录对上，就把这条记为 `activated` 并发居民令牌，身份取台账。对不上返回 409 并给物业电话，验证码不作废；按手机号计数，最近 1 小时满 5 次返回 429（新表 `resident_bind_fail`，迁移 0040，接 B 优惠券的 0039）。已绑定的居民再添一套房带着居民令牌、不填验证码，用已绑定的手机号核对（原型 Q5～Q7）。规则写进新的 `docs/rules/resident.md` / `app/rules/resident.py`；物业电话 027-8866 1234 待物业确认。
  - **公众号授权还没接**（A3-03）：现在首次绑定只靠手机号验证码，核对上了直接发正式令牌；授权接好后在绑定接口里补上 openid，接口和页面不用改。
  - **身份 MCP**（A3-17～A3-19）：`mcp/hys_identity/`，端口 8203，两个读工具 `get_current_resident`（没绑定不算出错，返回 `bound: false` + 引导文案 + 绑定页）和 `list_my_houses`（没绑定返回 `not_bound` + 引导文案）。中台内部接口 `/api/internal/resident/me`、`/api/internal/resident/houses`。引导文案只在 `rules/resident.py` 写一份。`docs/mcp-tools/identity.md` 原来列的 `get_household`、`check_consent` 先放进「待实现」。
- 理由：原型（`docs/prototype/resident/` 绑定房屋 Q5～Q7）已经定了核对规则，照着做。核对失败次数单独建表，不借验证码的输错次数：两种错误分开计数，居民改了名字不用重新收验证码，又能防有人拿一个手机号去试台账里的姓名。
  没选：选房时把住户名字一起给（泄露住户信息）；对不上就作废验证码（老人改个字又要等 60 秒）；`get_current_resident` 没绑定时直接报错（管家开口前要先知道是不是已经绑定，报错还得另外处理）。
- 谁同意：用户（2026-11-12，要求做 A3-10～A3-19）、A；待 B 确认
- 关联：计划表 A3-10～A3-19；D-017、D-109、D-112、D-114、D-126；`docs/resident-api.md`、`docs/rules/resident.md`、`docs/mcp-tools/identity.md`
