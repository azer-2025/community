# 前端约定

各端放在哪、怎么访问，以及居民端怎么加一个服务（B1-31）。商户端的工程与账号见 `docs/merchant.md`（B1-45）。代码规范见 `CLAUDE.md` 第 6 节，管理后台的目录见 `web/admin/README.md`。

本文件由 B 维护。约定已经 A 在 Issue #66 确认（D-200），要改先提 Issue 两人商定，再改本文件并记入决策记录。

## 1. 各端一览

| 端 | 目录 | 访问路径 | 给谁用 | 登录 | 壳子负责 |
|---|---|---|---|---|---|
| 物业管理后台 | `web/admin/` | `/` | 物业员工（电脑） | 账号 + 密码 | B |
| 居民端 | `web/resident/` | `/r/` | 居民（微信里打开） | 公众号网页授权 + 绑定房屋（A） | B |
| 师傅端 | `web/worker/` | `/w/` | 维修师傅（手机） | W4 定 | B |
| 商户端 | `web/merchant/` | `/m/` | 商户店长、店员（手机和电脑） | 手机号 + 验证码，见 `docs/merchant.md` | B |
| 商户端后台 | `web/merchant-admin/` | `/ma/` | 商户店长、店员（电脑，仿物业管理后台布局） | 手机号 + 验证码（与商户端同一个账号） | B |
| 企业端 | `web/enterprise/` | `/e/` | 写字楼企业（电脑） | 手机号 + 验证码（D-106、D-114） | A |

- 访问路径是同一个域名下的子路径，`/r/`、`/w/` 按计划表 A3-01、A4-04 托管，`/m/` 由 A 和 `/r/` 一起做（D-201）。
- 各端工程照抄 `web/admin`：同样的依赖版本、`biome.json`、`package.json` 里的 `lint`（`biome ci .`）、`fix`、`build`（`tsc --noEmit && vite build`）脚本。新端目录建好后由 A 照 `ci-merchant.yml` 加 workflow（`CLAUDE.md` 第 2 节）。
- 本地开发端口：后台 5173、居民端 5174、师傅端 5175、商户端 5176、企业端 5177、商户端后台 5178，`/api` 都转发到 `127.0.0.1:8100`。

## 2. 居民端目录

```
web/resident/src/
  main.tsx、App.tsx      入口、登录与绑定跳转（没绑定房屋先跳绑定页，D-015）
  demo/                  居民首页 /r/demo/：管家对话、服务、社区、我的（D-123、D-139）
  shell/                 服务挂载、儿童模式会话
  services.ts            收集全部服务的 manifest，生成 /s/<目录>/ 路由
  api/client.ts          请求方法 api()、居民令牌、401 重新授权
  components/            居民端公共组件（B2-20 设计规范）
  styles/base.css        颜色、字号、间距、按钮等基础样式
  pages/<功能>/          固定页面：对话、工单、报修、通知活动、我的、绑定、协议
  services/<服务>/       首页里能进的服务，一个服务一个目录
```

| 位置 | 负责 |
|---|---|
| `main.tsx`、`App.tsx`、`shell/`、`services.ts`、`components/`、`styles/` | B |
| `api/client.ts` | B 建文件；带令牌、401 重新授权由 A 写（A3-06） |
| `pages/Chat/`（对话）、`pages/Tickets/`（我的工单、详情、评价）、`pages/Notices/`（通知与活动）、`pages/Mine/`（我的）、`pages/Agree/`（协议） | B |
| `pages/Repair/`（报修表单）、`pages/Bind/`（绑定房屋、换手机号） | A |
| `services/<服务>/` | 服务负责人，见第 5 节 |

`pages/` 和 `services/` 的区别：底部导航、公众号菜单直接打开的页面放 `pages/`，路由在 `App.tsx` 里写死；各项服务放 `services/`，路由自动生成，入口在首页 `demo/ui.tsx` 的 `SERVICE_GROUPS` 加一格（D-123）。

## 3. 一个服务的目录

```
services/album/
  manifest.ts     入口登记（必须有）
  routes.tsx      本服务的路由（默认导出）
  pages/          本服务的页面，页面多时再分
  api.ts          本服务的接口请求和返回类型
  album.css       本服务样式（没有就不建）
```

- **目录名**：小写字母、数字、短横线，如 `policy-apply`。目录名就是路由前缀（第 4 节），定了不改。目录名和后端域名可以不同（`services/security/` 对应后端 `security_home`），以 `docs/ownership.md` 第 4 节为准。
- **只引用公共部分**：`components/`、`api/client.ts`、`styles/base.css`。不引用别的服务目录里的文件；两个服务要用同一个组件，提 Issue 给 B 挪进 `components/`。
- **样式**：类名带本服务前缀（`.album-*`），只用 `base.css` 里的颜色、字号变量，不改 `base.css`。
- **接口**：请求用 `api/client.ts` 的 `api()`，类型写在本服务的 `api.ts`，不放进公共目录。接口地址、示例和错误码约定见 `docs/resident-api.md`（D-126）：出错时 `ApiError` 带 `status`、`code`、中文 `message`。整个服务在一个目录里，删目录就能整体下线。

### manifest.ts

```ts
import { Images } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '相册',                      // 宫格上的名字，一行放得下（≤ 5 个字）
  icon: Images,                      // lucide-react 图标
  color: '#ff9500',                  // 图标底色
  group: 'family',                   // 首页分组，见下表
  order: 10,                         // 组内排序，小的在前；用 10、20、30…，插在中间用 15、25
  load: () => import('./routes'),    // 点进来才下载本服务的代码
};
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `name` | 是 | 宫格上的名字 |
| `icon` | 是 | lucide-react 图标 |
| `color` | 是 | 图标底色 |
| `group` | 是 | `family` 家庭、`elder` 银发健康、`kids` 儿童、`community` 社区；首页按这个顺序分组（#55） |
| `order` | 是 | 组内排序 |
| `load` | 是 | `() => import('./routes')`，必须这样写才会单独打包 |
| `kids` | 否 | `true` 表示儿童模式下显示；不写就不显示。儿童模式能用哪些服务按 `docs/rules/children.md`（B1-43） |
| `agreement` | 否 | 本服务从第几版用户协议起加入。居民同意过的版本比它低时，入口照常显示，点进去先弹新版协议，同意后进入，暂不同意回首页（D-017「新增的服务不对未同意的居民启用」）。版本号是整数，和 `GET /api/resident/me` 返回的 `agreed_version` 按整数比较（D-200） |

`load` 要求按需加载，是因为 19 个服务都打进首屏包会拖慢微信里第一次打开，计划表 B6 要求首屏 4G 下 2 秒内。`manifest.ts` 只放入口信息，不引入页面组件。

### routes.tsx

本服务内部的路由写相对路径，壳子会把它挂在 `/s/<目录名>/` 下：

```tsx
import { Route, Routes } from 'react-router-dom';
import AlbumHome from './pages/AlbumHome';
import PhotoDetail from './pages/PhotoDetail';

export default function AlbumRoutes() {
  return (
    <Routes>
      <Route index element={<AlbumHome />} />
      <Route path="photo/:id" element={<PhotoDetail />} />
    </Routes>
  );
}
```

## 4. 路由前缀与跳转

| 路径 | 内容 |
|---|---|
| `/` | 首页（社区服务） |
| `/chat` | 管家对话 |
| `/tickets`、`/tickets/:id` | 我的工单、详情、评价 |
| `/repair` | 报修表单 |
| `/notices`、`/acts` 及其详情 | 通知、活动 |
| `/mine`、`/bind`、`/agree` | 我的、绑定房屋、协议 |
| `/s/<目录名>/…` | 各服务，由 `services.ts` 按目录名自动生成 |

居民实际主入口为 `/demo/`（管家），五个标签页为 `/demo/svc`、`/demo/community`、`/demo/`、`/demo/opc`、`/demo/mine`。居民身份与家庭守护已经接入同一个导航栈：

| 路径（浏览器地址前加 `/r`） | 内容 |
|---|---|
| `/demo/account/login` | 居民手机号登录；登录后回到 `next` 指定的居民页面，默认回管家 |
| `/demo/account/`、`/demo/account/result` | 住户核验、核验结果 |
| `/demo/account/family` | 我的家人、邀请确认、提醒授权开关 |
| `/demo/elder/`、`/demo/elder/family` | 本人报平安、家属家庭守护 |
| `/demo/inbox/` | 居民消息，可从家属提醒直接进入本人报平安 |

旧 `/s/bind/*`、`/s/elder/*`、`/s/inbox/*` 在 `App.tsx` 保留重定向，邀请参数、锚点和路由状态均保留。其他服务入口保持原路径。登录令牌仍统一存在 `hys-resident-token`，同页切换和跨标签页登录、退出会同步刷新身份；更换账号时清空旧账号的首页、对话和抽屉状态。`家庭守护` 服务入口随 `elder` 的运营开关显示。

- 服务不能自己定路由前缀，前缀就是目录名，两个服务不会撞路径，也不会占用壳子的路径。
- 跳到别的服务或从别处跳进来，都用完整路径，如 `/s/parcels/`。对话里的卡片（D-015 的消息 `payload`）、模板消息里的链接也用这个路径。
- 工程配置：Vite `base: '/r/'`，路由 `<BrowserRouter basename="/r">`，所以浏览器里的完整地址是 `/r/s/album/`。
- 用 history 路由，不用 `#` 路由：公众号网页授权回调会在地址上拼 `code` 参数，地址里有 `#` 时参数落在 `#` 前面，要额外处理。服务器要把 `/r/` 下找不到的路径回落到 `/r/index.html`，由 A 在 A3-01 托管时配置（D-200）。

## 5. 服务怎么登记、首页入口在哪

`services.ts` 用 `import.meta.glob('./services/*/manifest.ts', { eager: true })` 收集全部服务，做法和后台的 `nav.ts` 一样：

- 给每个服务生成 `/s/<目录名>/*` 路由，进入时才加载 `load()`。
- 首页入口（D-123）：居民首页是 `/r/demo/`，服务页按居民要办的事分类，写在 `demo/ui.tsx` 的 `SERVICE_GROUPS`；能用的一格必须写 `to`，没做好的写 `live: false`。打开 `/r/` 或认不出的地址都转到 `/r/demo/`。
- 儿童模式下只能用 `kids: true` 的服务，回首页就进成长伙伴；直接打开没标 `kids` 的服务链接、首页也会被拦下，不只是把入口藏起来。
- 以下情况居民端打开即报错（控制台写明是哪个目录），不会悄悄漏掉入口：目录里没有 `manifest.ts` 或没导出 `service`；`group` 不在上表里；目录名不合规则。
- 新加一个服务只建目录，不改 `services.ts`、`App.tsx`；再在 `demo/ui.tsx` 首页入口里加一格指向 `/s/<目录名>/`。

已定的服务目录（`docs/ownership.md` 第 4 节；`services/eldercare/` 按 D-200 新增）和 manifest 里的分组：

| 目录 | 服务 | 负责 | 建议分组 |
|---|---|---|---|
| `services/album/` | AI 相册 | A | `family` |
| `services/drawing/` | AI 绘画 | B | `family` |
| `services/security/` | 家庭安防 | A | `family` |
| `services/bills/` | 物业缴费 | A | `family` |
| `services/life/` | 生活助手 | B | `family` |
| `services/parcels/` | 快递 | B | `family` |
| `services/health/` | AI 问诊 | A | `elder` |
| `services/eldercare/` | 银发守护：报平安、家属查看老人状态 | A（报平安）、B（老人档案） | `elder` |
| `services/medication/` | 用药提醒 | A | `elder` |
| `services/study/` | 成长伙伴 | B | `kids` |
| `services/policy/` | 惠民政策 | B | `community` |
| `services/shops/` | 周边好店 | B | `community` |

暂不做、以后需要时由 B 加进壳子：入口上的数字角标（如待取快递件数）、按小区开关某个服务。

## 6. 企业端

企业端（A）的 `services/<服务>/manifest.ts` 由 A 在 W2「企业端 · 服务注册机制」（A2-41）中定，字段见 `web/enterprise/src/services.ts` 的 `ServiceDef`，怎么加一个服务见 `web/enterprise/README.md`。和居民端一致的字段（`name`、`icon`、`color`、`group`、`order`、`load`）写法相同；企业端多了 `roles`（哪些角色能看）和 `children`（子菜单，D-106）。政策申报（B，`services/policy-apply/`）按这些字段写，3 个子页面写成 `children`、`roles: ['admin']`。
