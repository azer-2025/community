# D-200 居民端：一个服务一个目录，路径固定为 /s/<目录名>/，用 history 路由

- 日期：2026-11-04
- 决定：
  - 首页宫格里的服务一个服务一个目录 `web/resident/src/services/<目录名>/`，必须有 `manifest.ts`，导出 `service`：`name`、`icon`、`color`、`group`（`family` / `elder` / `kids` / `community`）、`order`、`load: () => import('./routes')`，可选 `kids`、`agreement`。A 的相册、问诊、用药、安防、缴费照这个写。
  - 服务路径固定为 `/s/<目录名>/…`，服务不自己定前缀；壳子占用 `/`、`/chat`、`/tickets`、`/repair`、`/notices`、`/acts`、`/mine`、`/bind`、`/agree`，其中 `pages/Repair/`、`pages/Bind/` 归 A，其余固定页面归 B。
  - 居民端用 history 路由，Vite `base` 为 `/r/`；A3-01 托管时由 A 把 `/r/` 下找不到的路径回落到 `/r/index.html`。
  - `agreement` 是整数版本号，和 `GET /api/resident/me` 返回的 `agreed_version` 按整数比较；居民同意过的版本比它低时，点进服务先弹新版协议（D-017）。
  - `api/client.ts` 由 B 建文件，带居民令牌、401 重新授权由 A 写在这个文件里（A3-06）。
  - 银发守护的居民端页面（报平安、家属查看老人状态）放 `services/eldercare/`，分组 `elder`；报平安归 A，老人档案归 B。
- 理由：新加服务只建目录、不改壳子，两人同时加服务不会改到同一个文件，删目录就能整体下线；前缀等于目录名，服务之间、服务和壳子之间不会撞路径。用 history 路由是因为公众号网页授权回调会在地址上拼 `code` 参数，`#` 路由要额外处理。A 在 Issue #66 勾选了 Q1～Q6，没有提出修改。
- 谁同意：A、B
- 关联：Issue #66、PR #67、`docs/frontend.md`；计划表 B1-31。`services/eldercare/` 还要补进 `docs/ownership.md` 第 4 节（A 维护）
