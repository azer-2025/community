# 商户端（web/merchant）

社区周边商户用：首页和 AI 店长对话，店长生成营销内容（B2-58、B2-59）、导入销售数据，接单、接单分析、经营日报现在是演示数据，以后加商品与库存（AI 店长）。方案见 `docs/merchant.md`、D-201。React + TypeScript + Vite，照抄 `web/admin`，公共组件和样式复制一份按手机布局改。

本地运行：先起中台（8100），再在本目录 `npm install && npm run dev`，打开 http://127.0.0.1:5176/m/。演示账号是 `backend/app/seed/merchant.py` 里的手机号（如老街坊早餐铺店长 13900000101、店员 13900000102），开发模式下验证码直接显示在登录页上。

| 位置 | 内容 |
|---|---|
| `src/App.tsx` | 没登录进登录页；商户待审核、被驳回进审核状态页；通过了进外壳 |
| `src/shell/` | 登录与申请入驻（`Login.tsx`、`ApplicationForm.tsx`、`PhoneCode.tsx`）、审核状态页（`Pending.tsx`）、外壳（照居民端，D-213）：`Shell.tsx` 入口，`Stack.tsx` 页面栈与转场，`Chat.tsx` 首页 AI 店长对话和抽屉，`Tabs.tsx` 底部标签、经营、我的，`Community.tsx` 社区，`Analysis.tsx` 接单分析（经营页顶上的「今天」也在这里），`Skills.tsx`、`Orders.tsx`、`Report.tsx`、`Settings.tsx` |
| `src/shell/app.css`、`glass.ts`、`Layout.tsx` | 从居民端 `web/resident/src/demo/` 复制的样式、按压效果、大标题和二级页；商户端自己加的样式在 `app.css` 末尾（`mc-` 开头） |
| `src/shell/board.ts`、`communityData.ts`、`script.ts`、`reportText.ts`、`skillset.ts` | 订单汇总的写法（金额、涨跌、时段）、社区演示内容、AI 店长的预设回复、日报周报模板（按真订单套，接上店长智能体后换掉），技能清单和开关 |
| `src/nav.ts` | 收集 `pages/*/index.ts` 的页面登记 `PageDef`：`roles` 是 `owner` 店长 / `clerk` 店员，登记的页面在外壳里是二级页；入口在 `shell/ui.tsx` 的 `BIZ_GROUPS` 登记 |
| `src/api/client.ts` | 请求方法 `api()`，商户令牌存 `localStorage` 的 `hys-merchant-token` |
| `src/api/shop.ts` | 周边好店订单（D-215）：今天的订单和汇总、接单 / 备好 / 完成 / 取消 |
| `src/pages/<功能>/` | 一个页面一个目录，新增页面只加目录和 `BIZ_GROUPS` 里的入口，不改 `App.tsx`、`nav.ts` |
