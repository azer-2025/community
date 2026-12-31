# 商户端（web/merchant）

社区周边商户用：首页和 AI 店长对话（店长智能体，D-216），营销内容（生成、确认、发布到周边好店、推给居民），接单（D-215），经营报告、商品与补货、排班、销售数据导入和手工录（D-216）。方案见 `docs/merchant.md`、D-201。React + TypeScript + Vite，照抄 `web/admin`，公共组件和样式复制一份按手机布局改。

本地运行：先起中台（8100），再在本目录 `npm install && npm run dev`，打开 http://127.0.0.1:5176/m/。演示账号是 `backend/app/seed/merchant.py` 里的手机号（如老街坊早餐铺店长 13900000101、店员 13900000102；水果店「鲜果时光水果店」店长 13900000901、店员 13900000902），开发模式下验证码直接显示在登录页上。

| 位置 | 内容 |
|---|---|
| `src/App.tsx` | 没登录进登录页；商户待审核、被驳回进审核状态页；通过了进外壳；待审核 / 被驳回时每 5 秒查一次账号状态，审核通过或驳回都弹端内提示（通过 / 驳回原因都有） |
| `src/shell/` | 登录与申请入驻（`Login.tsx`、`ApplicationForm.tsx`、`PhoneCode.tsx`）、审核状态页（`Pending.tsx`）、外壳（照居民端，D-213）：`Shell.tsx` 入口，`Stack.tsx` 页面栈与转场，`Chat.tsx` 首页 AI 店长对话和抽屉，`Tabs.tsx` 底部标签、经营、我的，`Community.tsx` 社区，`Analysis.tsx` 接单分析（经营页顶上的「今天」也在这里），`Skills.tsx`、`Orders.tsx`、`Settings.tsx`；D-216 加的二级页：`Report.tsx` 经营报告（日报 / 周报 / 月报、多门店、8 点推送），`Marketing.tsx` 营销内容，`Goods.tsx` 商品与补货，`Staffing.tsx` 排班建议，`Manual.tsx` 手工录销售，`StorePicker.tsx` 选门店；样式在 `biz.css` |
| `src/shell/app.css`、`glass.ts`、`Layout.tsx` | 从居民端 `web/resident/src/demo/` 复制的样式、按压效果、大标题和二级页；商户端自己加的样式在 `app.css` 末尾（`mc-` 开头） |
| `src/shell/board.ts`、`communityData.ts`、`script.ts`、`skillset.ts` | 订单汇总的写法（金额、涨跌、时段）、社区演示内容、AI 店长的快捷回复（其余的话交给店长智能体），技能清单和开关 |
| `src/nav.ts` | 收集 `pages/*/index.ts` 的页面登记 `PageDef`：`roles` 是 `owner` 店长 / `clerk` 店员，登记的页面在外壳里是二级页；入口在 `shell/ui.tsx` 的 `BIZ_GROUPS` 登记 |
| `src/api/client.ts` | 请求方法 `api()`，商户令牌存 `localStorage` 的 `hys-merchant-token` |
| `src/api/shop.ts` | 周边好店订单（D-215）：今天的订单和汇总、接单 / 备好 / 完成 / 取消；经营报告、爆品补货排班、推送的报告、手工录、和 AI 店长对话（D-216） |
| `src/api/marketing.ts` | 营销内容：生成、改稿、确认 / 发布 / 下架、导出、复制一份、配图、推送、统计 |
| `src/pages/<功能>/` | 一个页面一个目录，新增页面只加目录和 `BIZ_GROUPS` 里的入口，不改 `App.tsx`、`nav.ts` |

实时同步：`src/api/shopLive.ts` 订阅 `/api/merchant/shop/events`；外壳的今日订单、接单、经营报告、预约排号、社区点评会随居民端和商户端的变化自动刷新，连接断了每 30 秒兜底拉一次。

商品管理页还可以维护封面、最多 6 张轮播图和详情描述，居民在社区优选商品详情页看到；只有这个店长自己拍的照片才能挂上去。
