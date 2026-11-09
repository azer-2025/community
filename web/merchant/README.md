# 商户端（web/merchant）

社区周边商户用：店长生成营销内容（B2-58、B2-59），以后加经营日报、商品与库存（AI 店长）。方案见 `docs/merchant.md`、D-201。React + TypeScript + Vite，照抄 `web/admin`，公共组件和样式复制一份按手机布局改。

本地运行：先起中台（8100），再在本目录 `npm install && npm run dev`，打开 http://127.0.0.1:5176/m/。演示账号是 `backend/app/seed/merchant.py` 里的手机号（如老街坊早餐铺店长 13900000101、店员 13900000102），开发模式下验证码直接显示在登录页上。

| 位置 | 内容 |
|---|---|
| `src/App.tsx` | 没登录进登录页；商户待审核、被驳回进审核状态页；通过了进外壳 |
| `src/shell/` | 登录与申请入驻（`Login.tsx`、`ApplicationForm.tsx`、`PhoneCode.tsx`）、审核状态页（`Pending.tsx`）、外壳（电脑左侧菜单、手机底部导航）、我的 |
| `src/nav.ts` | 收集 `pages/*/index.ts` 的页面登记 `PageDef`：`roles` 是 `owner` 店长 / `clerk` 店员，`tab: true` 的在手机底部导航（最多 3 个，加「我的」） |
| `src/api/client.ts` | 请求方法 `api()`，商户令牌存 `localStorage` 的 `hys-merchant-token` |
| `src/pages/<功能>/` | 一个页面一个目录，新增页面只加目录，不改 `App.tsx`、`nav.ts` |
