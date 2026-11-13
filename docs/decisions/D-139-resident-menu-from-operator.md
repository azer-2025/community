# D-139 居民端去掉「技能」，服务菜单由运营后台按端下发；拆掉「规划」大类，首页改成管家形象 + 通知 + 常用服务

- 日期：2026-11-13
- 决定：
  - **来源**：用户 2026-11-13 贴来的讨论结论第五节（智能体、技能包）、第六节（首页）。面向普通家庭用户，老人、孩子看不懂「技能」「智能体」，居民不需要自己开关、添加技能包；对居民只表现为服务菜单，底层调用、子智能体、模型细节全部屏蔽。
  - **居民端去掉「技能」**：删掉底部「技能」标签和技能页（`demo/Skills.tsx`、`demo/skills.ts`，原来开关存在手机 localStorage `hys-demo-skills`）、输入框「+」里的「技能」按钮、对话页「从技能页点进来替居民说一句」的逻辑和 demo.css 里技能页的样式。底部菜单变成 **管家（首页对话）/ 服务 / 社区 / 我的** 四个。社区标签保留（社区信息、邻里互助单独一块）。
  - **服务菜单由运营后台按端下发**（整体做法，三段由三路分别做）：
    - 运营端（`operator/`）新增「服务分发」页：按居民端、商户端分别开关服务，商户不需要的家庭类服务就不给商户端下发。
    - 运营端开放接口 `GET /api/open/menu?app=resident&community=<小区名>`，返回这个端、这个小区的开关。
    - 中台 `GET /api/resident/menu`（居民令牌）按居民所在小区转发运营端，返回 `{"items":[{"key":"ledger","on":true}, ...]}`。
    - 居民端（本次）：`src/api/menu.ts` 请求菜单；`on=false` 的服务不显示——服务页、首页「常用服务」、抽屉「常用应用」、输入框上方快捷按钮都不出；`items` 里没提到的 key 照常显示（新加的服务不用先去运营后台登记）。菜单没读出来不当成全开：服务页用公共的出错提示（`ErrorState`）显示原因、可重试，首页常用服务、抽屉里也显示「没读出来、重试」，快捷按钮先不出。
    - **服务 key**：每个服务一个稳定 key，三端用同一套。`/s/<目录>/` 的服务用目录名；报事报修 `repair`，快递驿站 `parcels`。全表：物业 `repair` `bills` `parcels` `security`；生活 `life` `policy` `shops` `ledger` `recipes` `pets` `swap` `legal`；健康养老 `elder` `health` `medication` `chronic` `report` `companion` `rehab` `mind` `fitness`；教育 `study` `speaking` `essay` `picturebook` `weekly`；工作 `assistant` `jobs` `writing`；记录与创作 `album` `drawing` `memoir` `idphoto`。写在 `web/resident/src/demo/ui.tsx` 的 `SERVICE_GROUPS`，改名或新增要同步运营端「服务分发」。
    - 快捷按钮（`demo/script.ts` 的 `SUGGESTIONS`）原来按技能过滤，改成每个按钮对应一个服务 key：拍照报修 `repair`、查快递 `parcels`、找保洁 `life`、领补贴 `policy`、家庭相册 `album`、送水上门 `shops`、约体检 `health`。
  - **商户端也去掉「技能」**（推翻 D-225 里「技能开关存中台、店长开关」那部分；通知开关、导出账单导入不变）：
    - 删掉商户端技能页（`shell/Skills.tsx`、`shell/skillset.ts`）、底部「技能」标签、输入框「+」里的「技能」按钮、设置里讲技能的问答和技能页样式；底部菜单变成 **首页 / 经营 / 社区 / 我的** 四个。
    - 运营端「服务分发」里商户端那一组（`operator/backend/app/rules.py` 的 `MENU_SERVICES`）：营销 `marketing` `coupons` `poster` `nearby`；接单 `orders` `reviews` `booking`；数据与报告 `analysis` `biz_report` `sales` `manual` `restock`；门店 `products` `stores` `stock` `staffing`。key 写在 `web/merchant/src/shell/ui.tsx` 的 `BIZ_GROUPS`，`backend/tests/test_menu.py` 核对两边一致。AI 店长对话是首页本身、操作日志是账号留痕，不做开关。家庭类服务不能下发到商户端，运营端后端拦。
    - 商户端读中台 `GET /api/merchant/menu`（店长、店员都能读）：停发的入口在「经营」页、抽屉「常用应用」、「我的」常用入口（接单管理、经营报告、营销内容、销售数据）都不出；首页快捷按钮（`shell/script.ts` 的 `SUGGESTIONS`）各对应一个 key：写营销文案 `marketing`、看新订单 `orders`、分析接单 `analysis`、生成日报 `biz_report`、回复差评 `reviews`、补货建议 `restock`，店员仍没有营销按钮。菜单没读出来和居民端一样不当成全开：经营页、抽屉、「我的」说原因、给「重试」，快捷按钮先不出。
    - AI 店长按下发拦工具：中台给 `hys_shop` 的内部接口调工具前问运营端（`backend/app/services/menu.py`），对应的服务停发了回 403「这个功能社区还没开通」，MCP 照旧转成 `forbidden`；运营端连不上回 502（MCP 是 `unavailable`），不当成全开。工具对应：`sales_summary` → `biz_report`，`today_orders` → `orders`，`booking_today` → `booking`，`product_ranking` → `analysis`，`staffing_advice` → `staffing`，`restock_advice` → `restock`，`list_reviews`、`draft_review_reply` → `reviews`，`draft_marketing`、`revise_marketing` → `marketing`，`list_coupons` → `coupons`。
    - 中台删掉 `merchant.skills` 列（迁移 0056 接 0055，连同操作日志里的「开关技能」记录）、`PUT /api/merchant/skills`、`/api/merchant/me` 里的 `skills`、`rules/merchant.py` 的 `SKILLS` 和 `docs/rules/merchant.md`「技能」一节（换成「服务开关」说明）。
    - 第三方平台（美团收银、饿了么、收钱码账单）原来是技能页上「同意授权才开」的开关，查过它不管任何功能：导入账单（「销售数据」）从来不看这个开关，开了只是卡片上多一段导出说明。所以不改成「第三方授权」，照实删掉；怎么从平台导出账单仍见 `docs/shop-data.md` 第 4 节。等平台开放接口、真要商户授权拉数据时，再在「设置」里做授权。
  - **拆掉「规划」大类**（「家庭规划」不适合做一级大类）：惠民政策、法律咨询归「生活」；新建「工作」大类放私人助理、求职、写作翻译（写作翻译从「记录与创作」移过来）；「记录与创作」留 AI 相册、AI 绘画、家族回忆录、证件照。
  - **「更多」收纳**：服务页每组先摆前 8 个，多出来的收进这组右上角的「更多 N 项」，点了在原地展开、再点收起（不另开二级页，分类条跳转和滚动高亮照旧）。现在只有健康养老（9 项）会出「更多」。
  - **首页布局**（第六节第 1 条）：中间是管家机器人形象（玻璃球里的机器人图标，轻轻浮动，系统开了「减少动态效果」就不动）和问候，点形象或下面的「点我，和管家聊聊」直接开始问答（管家先打招呼、输入框聚焦）；顶栏两个圆钮中间一条通知胶囊，显示社区通知、活动的第一条（首页数据 `notices`，就是后台「通知与活动」发的），点了拉开抽屉看全部；下面是「常用服务」宫格（`pin` 的服务，最多 8 个：报事报修、物业缴费、快递驿站、生活助手、惠民政策、AI 问诊、成长伙伴、AI 相册），同样受下发控制。首屏骨架（`index.html`、`demo/Skeleton.tsx`）跟着改成同样的样子。
- 理由：居民只关心「能办什么事」，按端下发服务菜单让运营按人群推送现成服务，比让居民自己组装能力简单；开关放运营后台一处，居民端、商户端、中台用同一套 key，不各存一份。菜单读失败时显示出来而不是全开，是为了不把运营关掉的服务露给居民。
  没选：保留技能页只把开关藏起来（居民还是要理解「技能」这个概念）；菜单读失败时按全开显示（会露出运营关掉的服务，且问题被掩盖）；「更多」进二级页（每组多出来的只有一两项，原地展开少一次跳转）；首页「常用服务」用一份单独的列表（和抽屉「常用应用」两处各维护会对不上，统一用 `pin`）。
- 谁同意：用户（2026-11-13 讨论结论）、A；商户端改动待 B 确认（商户端是 B 的：删了技能页和底部「技能」标签，改了 `shell/` 下 `Shell.tsx`、`Stack.tsx`、`Tabs.tsx`、`Chat.tsx`、`home.tsx`、`ui.tsx`、`script.ts`、`Settings.tsx`、`Layout.tsx`、`app.css`，`api/merchant.ts`、新增 `api/menu.ts`；中台删了 `merchant.skills` 和技能规则，改了 `routers/shop.py` 的工具拦截、`docs/rules/merchant.md`、`docs/merchant.md`、`docs/mcp-tools/shop.md`、`agents/shop-manager/prompt.md`）；居民端待 B 确认（居民端框架是 B 的：删了技能页和底部「技能」标签，改了 `demo/` 下 `DemoApp.tsx`、`Stack.tsx`、`Pages.tsx`、`Chat.tsx`、`ui.tsx`、`script.ts`、`Skeleton.tsx`、`demo.css` 和 `index.html` 首屏骨架，常用服务的 `pin` 换了一组）
- 关联：D-225（商户端技能开关部分被本条推翻）；D-123（居民端首页 `/r/demo/`，五个标签改为四个）；`web/resident/src/api/menu.ts`；`web/resident/src/demo/ui.tsx`；运营端「服务分发」和中台 `/api/resident/menu` 由另外两路做
