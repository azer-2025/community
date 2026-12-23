# 汉阳澍数字社区

社区智能体平台 MVP：居民在公众号里和智能体对话完成报修、查进度、问通知、报名活动；老人按呼救按钮后自动通知家属和值班；物业在管理后台派单、处置告警、接人工会话。

阶段一（2026-11-09 起 8 周）范围与分工见计划表：按功能分工，每个功能由一人从接口做到页面，另一人审核（见 `CLAUDE.md` 第 1 节）。

## 目录

| 目录 | 内容 | 状态 |
|---|---|---|
| `backend/` | 中台接口（FastAPI）：工单、派单、银发守护、通知活动、坐席、审计计量、账号 | ✅ 可运行，带演示数据 |
| `web/admin/` | 物业管理后台（React + Vite），按角色显示菜单 | ✅ 可运行 |
| `web/enterprise/` | 企业端（React + Vite）：手机号验证码登录、成员与部门、办公助手；本地 `npm run dev --prefix web/enterprise` 打开 http://127.0.0.1:5177/e/ | ✅ 本地可运行（服务器托管 `/e/` 还没做） |
| `web/merchant-admin/` | 商户端后台（PC，React + Vite，仿物业管理后台布局）：登录、经营概览、订单履约、售后评价、商品库存、服务档期、到店排队、优惠券、活动管理、结算、门店与员工、经营报告、操作日志、AI 积分；本地 `npm run dev --prefix web/merchant-admin` 打开 http://127.0.0.1:5178/ma/ | ✅ 本地可运行 |
| `web/resident/` | 居民端 H5（公众号菜单进入的对话页） | ⬜ W3 |
| `web/worker/` | 师傅端 H5 | ⬜ W4 |
| `mcp/` | MCP 网关与各业务 MCP 服务 | ⬜ W1–W6 |
| `agents/` | 智能体提示词、知识库资料、评测集 | ⬜ W2 起 |
| `docs/` | 架构、MCP 工具清单、业务规则 | 📝 初稿 |

## 本地运行

需要 Python 3.11+ 和 Node 20+。

```bash
# 1. 后端依赖
python -m pip install -r backend/requirements-dev.txt

# 2. 构建管理后台
npm ci --prefix web/admin
npm run build --prefix web/admin

# 3. 建表（表结构由迁移管理；拉到别人加的迁移后也要再跑一次）
cd backend
python -m alembic upgrade head

# 4. 启动（默认不灌入演示数据。仅独立演示库可设置 SEED_DEMO_DATA=1 后启动）
python -m uvicorn app.main:app --port 8100
```

打开 http://127.0.0.1:8100/ 。

开发模式下的演示账号（密码都是 `Hys@2026`）：

| 账号 | 角色 | 能看到的菜单 |
|---|---|---|
| admin | 平台管理员 | 全部 |
| guanjia | 物业管家 | 概览、工单、师傅、告警、老人档案、通知活动、房屋居民、导出 |
| zhuguan | 维修主管 | 概览、工单（派单/改派/关闭）、师傅与排班 |
| zhiban | 值班员 | 概览、工单、值班告警、老人档案（只读） |
| kefu | 物业客服 | 概览、工单、人工坐席 |
| wangge | 网格员 | 网格走访 |

改前端时可以开热更新：`npm run dev --prefix web/admin`，打开 http://127.0.0.1:5173/ ，`/api` 会转发到 8100。

演示数据想重来：停掉服务，删除 `backend/data/community.db`，再跑一次 `python -m alembic upgrade head` 后启动。

**联调数据**（A2-08）：居民端、师傅端、智能体、MCP 联调时用固定的户、居民、老人、师傅，编号从 900001 起、放在「联调楼」，和随机生成的演示数据分开，重置多少次编号和手机号都不变。数据写在 `backend/app/fixtures/data.toml`，一条命令重置（删掉旧的联调数据和引用它们的工单、审计等，再重建；只能在 `DEV_MODE=1` 下跑），跑完会打印全部联调身份：

```powershell
cd backend
python -m app.fixtures                                   # 本地
# 测试服务器：cd /opt/hys-community && docker compose exec app python -m app.fixtures
python -m app.agent.chat hello-test --resident 900001    # 例：以联调居民张联调的身份调试智能体
```

启动时报「数据库结构不是最新」：在 `backend` 目录跑 `python -m alembic upgrade head`。2026-11-03 之前建的本地库（启动时直接建表、没有迁移记录）不能直接升级，里面只有演示数据，删掉 `backend/data/community.db` 重新迁移即可。

### Windows 常见问题

- **PowerShell 提示「无法加载文件 npm.ps1，因为在此系统上禁止运行脚本」**：把命令里的 `npm` 换成 `npm.cmd`（如 `npm.cmd ci --prefix web/admin`），或执行一次 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`。
- **npm 安装慢**：临时用国内镜像，`npm.cmd ci --prefix web/admin --registry=https://registry.npmmirror.com`。
- **后端日志写到文件后中文乱码**：Windows 上 Python 输出重定向到文件时默认按 GBK 编码，启动时加 `-X utf8`。PowerShell 的 `>` 会把文件转成 UTF-16，写日志用 `Start-Process` 重定向：

  ```powershell
  cd backend
  New-Item -ItemType Directory -Force data | Out-Null
  Start-Process python -ArgumentList '-X','utf8','-m','uvicorn','app.main:app','--port','8100' -NoNewWindow -RedirectStandardOutput data\server.out.log -RedirectStandardError data\server.err.log
  ```

- **`npm run lint` 报 `File content differs from formatting output`，但文件没改过**：仓库统一 LF 换行（`.gitattributes`），2026-11-02 之前克隆的仓库里，有些文件在本机仍是 Windows 换行（CRLF），拉取新代码时没改到的文件不会自动转换。先确认 `git status` 没有未提交的改动，再把这些文件删掉重新检出：

  ```powershell
  git ls-files --eol | findstr "w/crlf"     # 列出仍是 CRLF 的文件，没有输出就不用处理
  git ls-files --eol | Select-String "w/crlf" | ForEach-Object { $f = ($_.Line -split "`t")[-1]; Remove-Item $f; git checkout -- $f }
  ```

### Docker

```bash
cp .env.example .env      # 按需修改
docker compose up -d --build   # 容器启动时先跑迁移再起服务
```

测试服务器用 `deploy/deploy.sh` 一条命令部署，见 `docs/deploy.md`；各环境地址、端口见 `docs/environments.md`。

## 测试

```bash
cd backend
python -m pytest -q
```

## 约定

- 分支：不直接推送 `main`（仓库没开分支保护，靠约定），在个人分支 `a/功能`、`b/功能` 上开发，走 PR 合入，详见 `CLAUDE.md` 第 2 节。
- 提交信息：`类型: 摘要`，类型取 feat / fix / refactor / docs / test / chore。
- 业务规则改动要同时改 `backend/app/rules/<域>.py` 和 `docs/rules/<域>.md`。
- `DEV_MODE=1` 只用于开发和演示；测试服务器以外一律设为 0。
