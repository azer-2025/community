# D-211 运营端以独立子项目放进仓库的 `operator/` 目录，暂不并进中台

- 日期：2026-11-10
- 决定：
  - 运营端（智能体运营平台，原来是用户电脑上的独立原型 `hys-operator`，没有远程仓库）整体放进仓库的 `operator/`：`operator/backend`（FastAPI + SQLAlchemy + SQLite，37 条测试）、`operator/web`（React 19 + Vite），原样能跑，单端口 8300。
  - 运营端不连中台 `backend/` 的数据库，不调中台接口；它自己的小区、账号、智能体、工单、服务商等表和中台同名表没有关系。以后要打通时一块一块对接（先跟负责那个域的人商量），不在这次做。
  - 代码规范和中台一样：ruff 用中台 `backend/pyproject.toml` 同一套规则（含 DTZ），Biome 用 `web/admin/biome.json` 同一套配置，统一 LF。运营端的表结构仍由启动时建表管理，不走 Alembic（独立 SQLite、只有演示数据）。
  - 新增 `.github/workflows/ci-operator.yml`：改到 `operator/**` 时跑 `operator-test`（ruff + pytest）和 `operator-build`（biome + tsc + vite build）。
  - 运营端由 B 维护；后续功能（P2 满意度 / 会员营销 / 活动策划、推广渠道 / 用户增长、效果评测等）在 `operator/` 里接着做。
- 理由：
  - 用户 2026-11-10 要求「先把运营端的内容打进 community 仓库，然后再做 P2」，选了「独立子目录整体搬入」。
  - 并进中台要把约 40 张表写成 Alembic 迁移，并和中台已有的小区、居民、工单、派单表对齐，其中派单、工单是 A 的域，要先和 A 商量，工作量几天，P2 要往后推；独立子目录当天能进仓库，也不碰 A 的代码。
  - 没选：放进 `web/operator` 并共用中台后端（运营端后端和中台模型冲突，等于并进中台）；继续只放在用户电脑上（没有备份、A 看不到）。
- 谁同意：用户（2026-11-10）、B；按 CLAUDE.md 第 2 节新端 workflow 由 A 加，这次 B 先照 `ci-merchant.yml` 写好，待 A 在 PR 里确认，CLAUDE.md 第 2 节的检查表请 A 补上 `operator/` 一行
- 关联：`operator/README.md`、`operator/PLAN.md`、`.github/workflows/ci-operator.yml`
