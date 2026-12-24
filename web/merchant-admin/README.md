# 商户端后台（web/merchant-admin）

给商户店长、店员在电脑上用的后台，界面和布局仿 `web/admin`（物业管理后台）：左侧菜单、顶栏、卡片和表格；登录仍用商户端的手机号 + 验证码，令牌存 `hys-merchant-token`，和手机端共用一个账号。

手机端 `web/merchant/` 保留不动。本工程是「三端后台业务范围与权限边界 V2.0」里商家后台（电脑端工作台）的落地，功能边界按该文档的商家中心：门店、商品库存、服务档期、到店排队、订单履约、售后评价、结算、员工权限，以及新增的「活动管理」；商户端优惠券入口先隐藏，页面和接口代码保留待后续开放。

## 本地运行

需要先起中台（默认 8100）：

```bash
cd web/merchant-admin
npm install
npm run dev          # http://127.0.0.1:5178/ma/
```

演示账号在 `backend/app/seed/merchant.py`：店长 13900000101、店员 13900000102（开发模式验证码会直接显示在登录页）。

### 实时同步

- 商户后台和居民端「周边好店」「社区优选」通过 SSE 订阅商品、订单、评价、排队、预约、门店的变化：`GET /api/merchant/shop/events`、`GET /api/resident/shops/events`。事件只带类型、门店编号和时间，页面收到后重新拉取自己有权限的数据。
- 商户端的商品库存、订单履约、售后评价、到店排队、经营报告、经营概览都使用 `useShopLive`；外壳的左栏新订单角标、提示和提示音也改走实时事件。连接断开时每 30 秒重新拉一次，页面回到前台或网络恢复时立即同步。
- 商品库存可维护封面、最多 6 张轮播图和详情描述，居民端点进社区优选商品详情时看到。
- 居民端的周边好店首页 / 店铺 / 订单 / 预约排号，以及社区优选里的「社区商家好物」同样订阅；商户上架、改价、下架后居民端不用刷新就能看到。

### 入驻审核与提示

- 商户在登录页点「申请入驻」，提交企业资料、门店资料和手机号验证后进入「审核中」页面；物业后台「商户 → 商户审核」能看到这条申请，通过 / 驳回都在那里操作。
- 商户端待审核、被驳回时每 5 秒查一次账号状态（`App.tsx`）；物业审核完后，页面自动变为已通过 / 已驳回并弹提示，通过后直接进入后台，驳回会显示原因。
- 最近 7 天的审核结果在登录后也会提示一次（按「商户 + 审核时间」记在本机 `localStorage`，换浏览器 / 清缓存会再提示）；审核结果同时由后端 `services/merchant.py` 按商户通知开关发短信。

测试和格式：

```bash
npm run lint         # biome ci .
npm run fix          # biome check --write .
npm run build        # tsc --noEmit && vite build
```

中台把 `dist` 挂在 `/ma/`（`backend/app/main.py`、`Dockerfile`、`.github/workflows/ci-merchant-admin.yml`）。

## 目录

| 位置 | 内容 |
|---|---|
| `src/App.tsx` | 登录态；待审核 / 被驳回进入审核状态页；通过后进后台外壳 |
| `src/shell/` | 登录、申请入驻、审核状态、后台外壳（`Shell.tsx`）、顶栏（`Topbar.tsx`）；布局和样式从 `web/admin` 复制一份，互不影响 |
| `src/nav.ts` | 收集 `pages/*/index.ts` 的 `PageDef`，生成路由和左侧菜单分组 |
| `src/api/` | 商户接口（从 `web/merchant/src/api/` 复制），新增 `activities.ts` 对应商家活动、`shopLive.ts` 订阅商户端 SSE |
| `src/pages/<功能>/` | 一个页面一个目录：`index.ts`（登记）、页面组件、本页 CSS |
| `src/components/`、`src/styles/base.css` | 从物业管理后台复制的基础组件和样式 |

新增页面只加 `src/pages/<功能>/` 目录和 `index.ts`，不改 `App.tsx`、`nav.ts`；菜单分组在 `nav.ts` 的 `GROUPS` 中，页面登记和 `roles`（`owner` 店长 / `clerk` 店员）决定谁能看到。店长有全部功能，店员只有登记了 `clerk` 的页面。

## 页面

| 菜单 | 页面 | 谁看 | 做什么 |
|---|---|---|---|
| 经营概览 | `/` | 店长、店员 | 今日订单、营业额、待接单、未回复差评、近 7 天趋势、热卖商品 |
| 订单 / 订单履约 | `/orders` | 店长、店员 | 接单、备货、完成、取消（写原因）；实时订阅新订单，菜单角标、轻提示和响铃 |
| 订单 / 售后评价 | `/reviews` | 店长、店员 | 差评和未回复筛选、回复评价（AI 已拟的草稿可改） |
| 商品 / 商品库存 | `/products` | 店长 | 按门店加商品、定价、封面、轮播图、详情描述、上下架；补货建议 |
| 服务 / 服务档期 | `/schedule` | 店长 | 按订单高峰的排班建议 |
| 服务 / 到店排队 | `/booking` | 店长、店员 | 今天的排号叫号、到店 / 过号、预约到店 / 没来 / 取消；店长改排号预约设置 |
| 营销 / 活动管理 | `/activities` | 店长、店员 | 店员可拟稿、换海报；店长发布、改已发布、取消（写原因） |
| 营销 / 优惠券（先隐藏） | `/coupons` | 店长、店员 | 满减券发放、停发、领用统计；店员只读；入口暂不展示 |
| 门店 / 门店与员工 | `/staff` | 店长 | 门店营业时间、电话、暂停营业；加店员、改门店、停用 / 启用 |
| 门店 / 经营报告 | `/reports` | 店长、店员 | 日报、周报、月报，多门店对比、趋势、建议 |
| 财务 / 结算 | `/money` | 店长 | 线上收款、门店收款设置、对账、结算单确认 |
| 系统 / 操作日志 | `/logs` | 店长 | 最近 90 天操作记录，按分组和人筛 |
| 系统 / AI 积分 | `/credits` | 店长 | AI 余额、批次和流水 |
| 系统 / 通知与账号 | `/settings` | 店长、店员 | 通知开关、账号信息 |

## 商家活动（三端后台文档新增的边界）

- 后端：`backend/app/models/shop_activity.py`、`routers/shop_activity.py`、`rules/shop_activity.py`、`serial/shop_activity.py`，迁移 `0109_shop_activity`，规则见 `docs/rules/shop_activity.md`。
- 接口：`GET/POST /api/merchant/activities`、`PUT /api/merchant/activities/{id}`、`POST /api/merchant/activities/{id}/publish`、`POST /api/merchant/activities/{id}/cancel`、`POST /api/merchant/activities/poster`。
- 权限：店员只能拟稿 / 改草稿，店长才能发布和取消；活动按门店隔离，别的门店 / 别的商户一律 404。
- 本期只做商家后台侧：发布、修改、取消和操作日志。居民端的商家活动入口、报名 / 预约 / 领券记录和 5 秒内实时展示按文档验收口径另行接入；页面上的「已报名」来自 `joined` 字段，等居民端接入后由报名逻辑写入。
