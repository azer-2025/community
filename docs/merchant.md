# 商户端技术方案（B1-45）

商户端给社区周边的商户用：店长看经营日报、管商品与库存、生成营销内容，店员看本门店日报。手机和电脑都能打开（#55）。商户端壳子、AI 店长（`shop`）、营销内容（`marketing`）、商户账号（`merchant`）都归 B。

本文件由 B 维护。方案已经 A 在 Issue #66 确认（D-201），要改先提 Issue 两人商定，再改本文件并记入决策记录。页面长什么样以 B1-37 商户端原型为准。

## 1. 工程

`web/merchant/`，照抄 `web/admin`（`docs/frontend.md` 第 1 节）：

- React 19 + TypeScript + Vite + react-router-dom + lucide-react，版本和后台一致；`biome.json` 原样复制；`package.json` 有 `lint`、`fix`、`build` 脚本。
- CI 已有 `.github/workflows/ci-merchant.yml`，改到 `web/merchant/` 就跑 `merchant-build`（A1-41）。B2「商户端 · 工程骨架」建目录时第一次触发。
- Vite `base: '/m/'`，路由 `basename="/m"`，history 路由；本地开发端口 5176，`/api` 转发到 `127.0.0.1:8100`。

```
web/merchant/src/
  main.tsx、App.tsx      入口、登录状态
  nav.ts                 收集页面登记，生成菜单和路由（和后台同一套机制）
  shell/                 登录页、申请入驻页、外壳（电脑左侧菜单，手机底部导航）
  api/client.ts          请求方法 api()、商户令牌、401 回登录页
  components/            公共组件
  styles/base.css        基础样式
  pages/<功能>/          index.ts（页面登记）、<功能>.tsx、<功能>.css
```

- **页面登记**：和后台的 `PageDef` 一样（`web/admin/README.md`），`roles` 换成商户角色 `owner`、`clerk`，多一个 `tab` 字段：`true` 的页面在手机上进底部导航（最多 4 个），其余放进「我的」列表；电脑上全部在左侧菜单。
- **公共组件和样式从后台复制一份**，再按手机布局改，不和后台共用一个包。理由：CI 按端触发，共用包改了不会触发商户端的构建；两端布局不同（商户端以手机为主），共用组件会两头牵扯。两份都归 B 维护。
- **令牌**存 `localStorage` 的 `hys-merchant-token`，和后台的 `hys-admin-token` 分开，同一台电脑可以同时登录两边。
- **托管**：构建产物由中台在 `/m/` 下托管，找不到的路径回落到 `/m/index.html`；需要改 `backend/app/main.py`、`Dockerfile`（A 维护），由 A 和居民端 `/r/`（A3-01）一起做。

## 2. 账号

### 数据表（`backend/app/models/merchant.py`，B2「商户与门店表」）

| 表 | 主要字段 | 说明 |
|---|---|---|
| `Merchant` 商户 | 名称、统一社会信用代码、营业执照照片、联系人、联系电话、经营类别、状态、驳回原因、审核人、审核时间 | 一个营业主体一条 |
| `Store` 门店 | 商户、名称、地址、电话、营业时间、是否营业 | 一个商户可以有多家门店（B5「多门店汇总」） |
| `MerchantUser` 商户账号 | 商户、手机号（全表唯一）、姓名、角色、所属门店（店长为空 = 全部门店）、是否启用、最后登录时间 | 店长、店员都是这张表 |
| `MerchantLog` 操作日志 | 账号、动作、对象、内容、时间 | 改数据、发布内容留痕（B5「操作日志」） |

- 一期一个手机号只属于一个商户。试点商户是社区周边的独立小店，不做一人在多个商户之间切换；有这种情况二期再加。
- 商户账号和员工（`Staff`）、居民账号是三张表。同一个人既是居民又是店长，两边分别登录，数据不相通。

### 角色与状态（`backend/app/rules/merchant.py` + `docs/rules/merchant.md` + `tests/test_rules_merchant.py`）

| 角色 | 能做什么 |
|---|---|
| `owner` 店长 | 全部功能；管理门店和店员；看全部门店的日报 |
| `clerk` 店员 | 只看所属门店的经营日报，不改任何数据（B4「店员账号」） |

| 商户状态 | 含义 | 能否使用 |
|---|---|---|
| `pending` 待审核 | 提交了入驻资料 | 能登录，只能看「审核中」页面 |
| `approved` 已通过 | 后台审核通过 | 正常使用 |
| `rejected` 已驳回 | 后台驳回，附原因 | 能登录，修改资料后重新提交 |
| `disabled` 已停用 | 后台停用 | 店长、店员都不能登录，已发布的周边好店内容下架 |

### 登录

- 手机号 + 短信验证码，不设密码：商户不用记密码，店员离职由店长停用即可。
- 验证码用 A 的手机号验证码（D-114），用途分两个：`merchant_login` 只发给已入驻的手机号，`merchant_apply` 只发给还没入驻的手机号。开发模式下不发短信，接口把验证码返回给页面直接显示；短信通道接好前非开发模式发不了。
- 没有账号的手机号登录后进入「申请入驻」：填商户与门店资料、上传营业执照照片（对象存储，A1-48/A1-49），提交后状态为 `pending`，这个手机号成为店长。
- 后台审核：物业管理后台加 `pages/Merchants/`（B），物业管家和平台管理员审核通过或驳回，结果用 A 的消息通知发短信给店长。后台菜单加一个「商户」分组（`nav.ts` 的 `GROUPS`，B 维护）。
- 店员由店长在「门店与店员」里填手机号添加，店员用这个手机号收验证码登录。
- 令牌有效期 7 天：商户主要在手机上用，12 小时就要重新收验证码太频繁。每次请求都查账号是否启用、商户是否停用，停用立即生效。商户令牌有效期由 A 在 `config.py` 加配置项。

### 令牌隔离（A 已在 `security.py` 做好，#129）

> 2026-11-09 补：A 实现时没有在令牌里加 `kind`，改成每种令牌用单独的签名密钥（由 `SECRET_KEY` 派生），拿一种令牌去当另一种用签名就对不上，效果和下面原定的一样。商户令牌是 `create_merchant_token` / `read_merchant_token`，有效期 `MERCHANT_TOKEN_TTL_HOURS`（168 小时）。

现在的令牌只有 `sub`（账号 id）和 `exp`，`current_staff` 只验签名和过期。商户令牌如果也用 `create_token` 签发，`sub=3` 的商户令牌拿去调后台接口，会被当成 3 号员工。B2「商户登录」的完成标准是令牌与居民、员工隔离，所以：

- A 在 `security.py` 的令牌里加 `kind`（`staff` / `resident` / `merchant` / `enterprise`），`read_token` 按 `kind` 校验，类型不对一律当无效；在 B2「商户登录」之前做好。居民令牌（A3-05）、企业端令牌也要用到。
- 已有员工令牌没有 `kind`，改完后失效，员工重新登录一次即可（有效期本来就是 12 小时）。
- 商户端的登录依赖 `current_merchant_user`、`require_merchant(*roles)` 写在 B 的 `backend/app/services/merchant.py`，不改 `deps.py`。
- 加测试：员工令牌调商户接口、商户令牌调后台接口、居民令牌调两边，都返回 401。

## 3. 接口与数据隔离

| 前缀 | 给谁 | 文件（都归 B） |
|---|---|---|
| `/api/merchant/auth/*` | 商户端登录、`me` | `routers/merchant.py` |
| `/api/merchant/*` | 入驻资料、门店、店员、操作日志 | `routers/merchant.py` |
| `/api/merchant/shop/*` | 商品、库存、销售数据导入、日报 | `routers/shop.py`（AI 店长） |
| `/api/merchant/marketing/*` | 营销内容生成、确认、发布 | `routers/marketing.py` |
| `/api/merchants` | 后台审核、停用商户（员工令牌） | `routers/merchant_admin.py` |
| `/api/resident/shops` | 居民端周边好店（居民令牌） | `routers/shops.py`（B5「周边好店页」） |

- 商户端接口里的商户一律取自令牌对应的账号，不接受请求参数里的商户编号；带门店编号的请求先检查门店属于本商户、在本账号的门店范围内。
- 访问别家商户的数据返回 404，不返回 403，不让人试出别家数据存在。
- `tests/test_merchant_isolation.py` 覆盖上面两条，W6「安全自查 · 商户端（跨商户看数据）」以它为准。
- 演示数据 `seed/merchant.py`：3 家商户（其中一家两家门店）、各一名店长和店员，DEV_MODE 下灌入。

## 4. 菜单

| 菜单 | 页面目录 | 功能域 | 店长 | 店员 | 手机底部导航 |
|---|---|---|---|---|---|
| 经营日报 | `pages/Report/` | `shop` | ✓（全部门店） | ✓（本门店，只看） | ✓ |
| 营销内容 | `pages/Marketing/` | `marketing` | ✓ | | ✓ |
| 商品与库存 | `pages/Products/` | `shop` | ✓ | | ✓ |
| 销售数据 | `pages/Sales/` | `shop` | ✓ | | 放「我的」 |
| 门店与店员 | `pages/Store/` | `merchant` | ✓ | | 放「我的」 |
| 操作日志 | `pages/Logs/` | `merchant` | ✓ | | 放「我的」 |
| 我的 | `shell/` | — | ✓ | ✓ | ✓ |

- 销售数据：导入收银系统导出的 Excel / CSV（B2），没有收银系统的手工录入（B5）。常见收银系统能导出什么、导入时怎么认列，见 `docs/shop-data.md`（B1-52）。
- 店员登录后只有「经营日报」和「我的」，默认进经营日报；店长默认也进经营日报。
- W4 店长智能体（`agents/shop-manager/`）经 MCP 网关调 `hys_shop` 时，网关要把商户账号和商户编号注入上下文，和居民身份注入同理；W4 前和 A 对。
