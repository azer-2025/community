# 居民端 H5

居民在微信里打开的手机网页：首页 `/r/demo/`（管家对话、服务、社区、我的，D-123、D-139），以及首页里的各项服务 `/r/s/<服务>/`。
目录、服务注册（`services/<服务>/manifest.ts`）和路由前缀见 `docs/frontend.md`（D-200）。本目录的壳子由 B 维护。

## 本地运行

```bash
cd web/resident
npm ci
npm run dev        # http://127.0.0.1:5174/r/ ，/api 转发到 127.0.0.1:8100
```

用电脑浏览器看时，按 F12 切到手机尺寸。`/r/ui` 是组件样例页，只在 `npm run dev` 时有，不打进正式包。

提 PR 前（和管理后台一样）：

```bash
npm run fix      # 自动修格式、import 顺序
npm run lint     # 与 CI 相同的检查
npm run build    # tsc --noEmit + vite build
```

## 加一个服务

只建 `src/services/<目录名>/`，放 `manifest.ts` 和 `routes.tsx`，首页就会出现入口，不改 `services.ts`、`App.tsx` 和首页。字段和写法见 `docs/frontend.md` 第 3 节。
目录没有 `manifest.ts`、分组写错、名字超过 5 个字、目录名不合规则时，打开居民端就会报错，控制台写明是哪个目录。

## 设计规范（B2-20）

沿用居民端原型（`docs/prototype/resident/`）。颜色、字号、间距都在 `src/styles/base.css` 里，各服务只用变量，不写死颜色和字号，也不改 `base.css`。

| 类别 | 变量 | 用法 |
|---|---|---|
| 颜色 | `--brand`、`--brand-h`（按下）、`--brand-t`（浅底） | 主色：主按钮、选中、链接 |
| | `--bg`、`--card`、`--fill`、`--sep` | 页面底色、卡片、灰色填充、分隔线 |
| | `--label`、`--label2`、`--label3` | 正文、次要文字、辅助文字 |
| | `--red`、`--orange`、`--blue`、`--green` 及 `-t` 浅底 | 状态：紧急 / 失败、提醒、进行中、完成 |
| 字号 | `--fs-title` 26、`--fs-h1` 19、`--fs-h2` 17、`--fs-body` 17、`--fs-sub` 15、`--fs-small` 13 | 正文不小于 17px，13px 只用于辅助说明 |
| 间距 | `--sp-1`～`--sp-6`：4、8、12、16、20、24 | 页面左右边距 16 |
| 圆角 | `--r-s` 8、`--r-m` 12、`--r-l` 16 | 按钮 12，卡片 16 |
| 可点区域 | `--tap` 44 | 按钮、可点的行不小于 44px 高 |

四个状态色比原型深一档（红 `#d70015`、橙 `#a85a00`、蓝 `#0062cc`、绿 `#1f7a36`），在各自浅底上的小字对比度都到 4.5:1 以上，老人看得清。不用渐变和彩色光晕。

公共组件从 `src/components` 引用：

| 组件 | 用途 |
|---|---|
| `NavBar` | 顶栏：返回、标题、右侧操作；同时设置微信顶栏标题。直接打开的页面没有上一页时，返回回到首页 |
| `Button` | `kind`：primary / ghost / danger；`block` 占满一行；`loading` 提交中（禁用 + 转圈，防连点） |
| `Pill` | 状态标签，`tone`：red / orange / blue / green / gray |
| `Skeleton`、`Sk`、`SkText` | 加载中的骨架积木（D-142）：每页照自己加载完的版面单独画骨架，用本页真实的布局类名，把文字、图片换成 `Sk`/`SkText`，外面套 `Skeleton`（300ms 内加载完不闪）；不同页面不共用骨架模板 |
| `Spinner` | 只转圈：看大图、等生成结果这类没有固定版面的地方 |
| `Empty`、`ErrorState` | 没有内容、请求失败（带重试） |
| `ComingSoon` | 还没开放的页面 |
| `useToast` | 底部轻提示：`toast('已提交')`、`toast(message, 'err')` |
| `useLoad` | 拉数据：`const [data, reload, error] = useLoad(() => api(...))`，error 用 `ErrorState` 显示出来 |
| `useTitle` | 不用 `NavBar` 的页面设置微信顶栏标题 |

页面结构：`<div className="r-page">` 里放 `NavBar` 和 `<div className="r-scroll">`，内容在 `r-scroll` 里滚动。卡片用 `r-card`，分区标题用 `r-sec-title`。

## 请求

统一用 `src/api/client.ts` 的 `api()`，接口类型写在服务自己的 `api.ts`。失败时抛 `ApiError`，`message` 是可以直接给居民看的一句话：后端返回的中文提示；断网、超时（20 秒）、服务出错各有一句。
居民令牌和 401 后重新走公众号授权由 A 在 A3-06 接上（`onUnauthorized`）。

周边好店和社区优选首页还用 `src/lib/shop-live.ts` 的 `useShopLive` 订阅 SSE（`/api/resident/shops/events`）：商品、订单、评价、排队、预约、门店变化后自动重新拉当前页数据；连接断了每 30 秒兜底拉一次，回到前台或网络恢复立刻同步。

社区优选首页现在是社区门店货架：顶部当季大图、主推内容、全部 / 商品 / 活动 / 知识四栏、全部商品。商品来自周边好店，点进 `/s/select/goods/:id` 看门店、轮播图、实时订单（名字脱敏、只到楼栋）、邻居点评、详情描述和立即购买；立即购买会打开周边好店门店的确认面板并选中这件商品。

## 微信里打开（B2-19）

- **全面屏**：`viewport-fit=cover`，底部导航和页面底部留出 `env(safe-area-inset-bottom)`。不禁止缩放，老人要能放大看。
- **下拉露底**：整页不滚动，只有 `.r-scroll` 滚动，下拉不会露出「此网页由 … 提供」。
- **标题**：微信把 `document.title` 显示在顶栏，每页用 `NavBar` 或 `useTitle` 设置。
- **返回**：安卓返回键、iOS 右滑都走浏览器历史，和页面左上角返回一致。从公众号菜单、模板消息直接打开的页面没有上一页，左上角返回回到首页。底部导航切换不进历史，在首页按返回键直接退出。
- **iOS 键盘**：iOS 微信收起键盘后页面常停在被顶上去的位置，`shell/wechat.ts` 在收起键盘时把整页拉回顶部。
- **缓存**：构建出的 `assets/` 文件名带内容哈希，可以长期缓存；`index.html` 必须每次都回源，否则微信会一直用旧版本。托管 `/r/` 时（A3-01）需要配置：`/r/index.html` 和回落到它的路径返回 `Cache-Control: no-cache`，`/r/assets/` 返回 `Cache-Control: public, max-age=31536000, immutable`。
- **发布后旧页面**：居民开着旧页面时发布了新版本，旧的服务代码文件可能已经不在，点进服务会显示「页面没有打开」并可重试（重新加载即是新版本）。
