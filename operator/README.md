# 汉阳澍 · 智能体运营平台（自营模式运营端）

运营团队自用的管理后台，按「数字社区运营方」功能图分三段：全项目统筹（运营看板、分润与结算、合规管理）、业务运营（用户 / 产品 / 服务接入 / 智能体生态 / 模型与数据 / Token 与算力 / 设备与资产）、系统设置；右侧常驻运营 AI 助手（推送式抽屉）。
物业管理后台（`web/admin/`）原样保留，这是另起的一个端。**所有数据都是演示数据。**

和中台的关系：运营端是**独立子项目**，自带后端（FastAPI + SQLite）和前端，不连中台 `backend/` 的数据库（D-211）；两边只走接口（D-115）：
- 中台调运营端开放接口 `/api/open/*`（`app/routers/hubapi.py`，令牌 `OPERATOR_TOKEN`）：居民端生活助手的服务目录、下单、我的订单、催单 / 取消 / 验收 / 评价 / 投诉。居民端下的单在「派单履约」里标「居民端」，派单、模拟接单上门完工照常在运营端操作，手机上几秒内跟着变。
- 服务分发（「产品运营 → 服务分发」，`app/menu.py`，目录在 `app/rules.py` 的 `MENU_*`）：按端（居民端 / 商户端）+ 小区开关每项服务，默认全开，家庭类服务只能下发到居民端，改动记审计；中台从 `GET /api/open/menu?app=resident|merchant&community=<小区名>` 现取，转给居民端 `GET /api/resident/menu`、商户端 `GET /api/merchant/menu`。
- 居民端的居民第一次打开生活助手或下单时，运营端按中台的居民编号给他开居民账户（D-212）：会员折扣、营销券照算，居民端能看到自己的会员卡、领券；这些真实居民不参与演示数据的模拟。银卡、金卡居民端还买不了（没有付款），运营端也还没有代开的页面（只有接口 `POST /api/market/members/{id}/buy`）；营销券里的金卡体验卡推给他、他领了就是金卡。
- 运营端调中台内部接口 `/api/internal/*`（`app/hub.py`，地址 `HUB_URL`、令牌 `HUB_TOKEN` = 中台的 `SERVICE_TOKEN`）：「反馈工单」打开时拉居民端新提的反馈；「算力利用率」页顶上的「中台模型真实调用」现取中台的 AI 用量。中台没起时这两处照实提示连不上，其余页面不受影响。
- 本机两边都用默认值就能互通（中台 8100、运营端 8300）。

## 启动

双击 `start.bat`，浏览器打开 http://127.0.0.1:8300 。第一次先装依赖：

```bat
cd operator\backend && python -m pip install -r requirements-dev.txt
cd operator\web && npm install && npm run build
```

演示账号（密码都是 `Hys@2026`）：

| 账号 | 角色 | 能做什么 |
|---|---|---|
| admin | 管理员（主管、审批人） | 全部，含账号、小区开通停用、全平台关停、调价 / 结算审批 |
| liyun / wangxiao / zhaomin | 运营 | 除账号和小区管理外全部 |
| sunce | 测试 | 只能看、用测试面板调试、复核抽检对话 |

想重置演示数据：停掉服务，删掉 `backend\data\operator.db`，再启动（空库启动时建表并按时间回放生成演示数据）。

## 结构

- `backend/`：FastAPI + SQLAlchemy（SQLite，`backend/data/operator.db`，不进仓库），启动时建表、空库灌演示数据；构建好的前端（`web/dist`）由它托管，单端口 8300。
  - `app/rules.py`：所有业务口径（时限、比例、状态、门槛），页面下拉和规则说明都从这里来。
  - 业务流程：`fulfil.py`（派单履约、投诉判责、SLA）、`money.py`（分润与结算）、`onboard.py` + `qualify.py`（入驻、资质、接入）、`care.py`（客服投诉统一受理）、`pricing.py`（定价、额度、Token 计费）、`eco.py`（开发者、上架审核、分成规则）、`growth.py` / `market.py` / `sat.py` / `evals.py`（用户增长、会员营销、满意度、效果评测）、`device.py`（设备与资产方）、`message.py`（消息触达）、`modelrel.py` / `datagov.py` / `dataprod.py` / `dataasset.py`（模型上线、授权审计、数据产品、数据资产入表）、`compute.py`（算力利用率、闲时出租）。到点该自动处理的事在查询前按时间补跑（`routers/service.py` 的 `run_tick`）。
  - `app/seed*.py`：演示数据用同一套流转函数按时间回放生成，不是手写结果。
  - `app/services.py`：检索式回答（风险规则 → 标准问答 / 知识库 → 兜底）、敏感信息预检、文档过期、引用关系、告警检测。
  - `app/routers/`：每个模块一个文件。
- `web/`：React 19 + TypeScript + Vite，界面和物业管理后台（`web/admin/`）同一套白底简约风（蓝色主色 #3370ff，颜色、圆角、字号、间距照抄物业后台，外壳也一样：左侧菜单、顶栏面包屑 + AI 助手 + 头像）。开发时 `npm run dev`（5300 端口，/api 转发到 8300）；改完 `npm run build`，刷新浏览器即可。
- `PLAN.md`：完成度清单和每一项的规则说明。

## 没接大模型

DeepSeek 密钥现在不可用，所以测试面板和运营 AI 助手按「数据 + 规则」真实计算（检索知识库、跑风险规则、统计数据生成周报等），不是固定回复。
配了环境变量 `DEEPSEEK_API_KEY` 后，测试面板改由模型依据检索到的资料回答，写作类技能交给模型润色。

## 检查（CI：`.github/workflows/ci-operator.yml`）

```bat
cd operator\backend && python -m ruff check --fix . && python -m ruff format . && python -m pytest -q
cd operator\web && npm run fix && npm run lint && npm run build
```

ruff、Biome 规则和中台 `backend/`、`web/admin/` 是同一套。
