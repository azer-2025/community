# 页面自动检查（ui-check，D-127）

PR 改到管理后台、居民端、商户端或后端时，CI 的 `ui-check` 用演示数据起中台和运营端，把页面逐个打开、截图、检查，结果和截图贴到 PR 评论里。截图放在 `ci-shots` 分支。

## 查什么

任何一项不过，`ui-check` 就失败：

| 检查 | 怎么算不过 |
|---|---|
| 白屏 | 页面上没有任何文字和图片 |
| 页面报错 | 页面脚本抛异常，或控制台有报错（请求失败的回显除外，由下一条管） |
| 接口 5xx | 页面调的中台接口返回 500、502 等 |
| 横向溢出 | 页面比屏幕宽，能左右拖 |
| 显示出滚动条 | 有滚动区把滚动条画出来了（所有页面都不显示滚动条，照样能滚） |
| 文字贴边 | 只查手机端（居民端、商户端）：看得见的文字离屏幕左右边缘不到 8px。被盖住的、移出屏幕的、横向滑动列表里的不算 |

## 看哪些页

页面不用登记，从入口出发，顺着导航里的链接（`nav`、`aside`、`role="tablist"` 里的 `<a>`）一页页找，每个端最多 40 页：

| 端 | 入口 | 尺寸 | 登录 |
|---|---|---|---|
| 管理后台 | `/` | 1440×900 | 演示账号 admin |
| 居民端 | `/r/demo/`，加上每个服务的 `/r/s/<目录>/` | 390×844 | `/api/dev/demo-login` 的演示居民 |
| 商户端 | `/m/` | 390×844 | 演示商户店长，开发模式验证码 |

只在弹窗、二级页里出现的内容不会自动看到，这类改动仍要在 PR 里手动贴截图。

## 本地重跑

```bash
# 1. 构建要看的端
(cd web/admin && npm run build)
(cd web/resident && npm run build)
(cd web/merchant && npm run build)
# 2. 起中台（8100）和运营端（8300），都用空库
cd backend && DATABASE_URL=sqlite:////tmp/ui-hub.db python -m alembic upgrade head
DATABASE_URL=sqlite:////tmp/ui-hub.db DEV_MODE=1 JOBS_ENABLED=0 python -m uvicorn app.main:app --port 8100 &
cd ../operator/backend && OPERATOR_DB=sqlite:////tmp/ui-op.db python -m uvicorn app.main:app --port 8300 &
# 3. 等两边都打出 startup complete（运营端第一次要灌演示数据，要一两分钟），再检查
cd ../../.github/ui-check && npm ci && npx playwright install chromium
node selftest.mjs                                   # 检查规则自测
node check.mjs --apps admin,resident,merchant --out /tmp/ui-shots
```

## 文件

- `check.mjs`：登录、找页面、截图、汇总，结果写 `<out>/result.json`。
- `inspect.mjs`：在页面里跑的检查规则。改了规则要在 `selftest.mjs` 加一个能说明它的小页面。
- `report.mjs`：把结果写成 PR 评论。
- `../workflows/ui-check.yml`：CI 流程。
