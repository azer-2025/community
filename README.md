# 汉阳澍数字社区

社区智能体平台 MVP：居民在公众号里和智能体对话完成报修、查进度、问通知、报名活动；老人按呼救按钮后自动通知家属和值班；物业在管理后台派单、处置告警、接人工会话。

阶段一（2026-11-09 起 8 周）范围与分工见计划表：按功能分工，每个功能由一人从接口做到页面，另一人审核（见 `CLAUDE.md` 第 1 节）。

## 目录

| 目录 | 内容 | 状态 |
|---|---|---|
| `backend/` | 中台接口（FastAPI）：工单、派单、银发守护、通知活动、坐席、审计计量、账号 | ✅ 可运行，带演示数据 |
| `web/admin/` | 物业管理后台（React + Vite），按角色显示菜单 | ✅ 可运行 |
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

# 3. 启动（默认开发模式，首次启动自动灌演示数据）
cd backend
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

改前端时可以开热更新：`npm run dev --prefix web/admin`，打开 http://127.0.0.1:5173/ ，`/api` 会转发到 8100。

演示数据想重来：停掉服务，删除 `backend/data/community.db` 再启动。

### Docker

```bash
cp .env.example .env      # 按需修改
docker compose up -d --build
```

## 测试

```bash
cd backend
python -m pytest -q
```

## 约定

- 分支：`main` 受保护，个人分支开发，合并请求合入。
- 提交信息：`类型: 摘要`，类型取 feat / fix / refactor / docs / test / chore。
- 业务规则改动要同时改 `backend/app/rules.py` 和 `docs/rules.md`。
- `DEV_MODE=1` 只用于开发和演示；测试服务器以外一律设为 0。
