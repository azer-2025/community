# 关掉演示模式（DEV_MODE=0）影响清单

> B 整理（2026-11-30）。用于上线前自查：把 `DEV_MODE` 从 `1` 改成 `0` 会发生什么、哪些功能消失、哪些会报错、上线前必须先补什么。
> 代码位置就是清单里的行号，改动后请同步更新本文件。

## 一句话结论

`DEV_MODE=0` 不是"关掉演示数据"这一个动作。它会连锁触发 **4 类影响**：

1. **启动直接失败**：5 处硬校验，密钥没换就起不来；
2. **所有人登不进去**：短信通道没接、后台账号没建；
3. **页面全空**：演示数据不灌了，商户和居民看到空白；
4. **功能静默消失**：4 个 `DEV_ONLY` 路由不挂载、模拟支付不可用。

**上线前必须按下面的顺序处理**，顺序错了会卡住。

---

## 一、启动即失败（5 处硬校验，必须先配好）

`backend/app/config.py` 里非开发模式会直接 `raise RuntimeError`，容器起不来。

| 行号 | 变量 | 要求 | 不配的后果 |
|---|---|---|---|
| 24-25 | `SECRET_KEY` | 随机长字符串，不能是 `dev-only-change-me` / `change-me-to-a-long-random-string` / 空 | 启动失败 |
| 58-59 | `STORAGE_SECRET_KEY` | 同上，不能是 `hysdev-secret` | 启动失败 |
| 63-66 | `STORAGE_CORS_ORIGINS` | 必须是具体来源，**不能含 `*`** | 启动失败 |
| 72-73 | `SERVICE_TOKEN` | 不能是 `dev-service-token`，**MCP 服务要配同一个值** | 启动失败 |
| 81-82 | `OPERATOR_TOKEN` | 不能是 `dev-operator-token`，**运营端要配同一个值** | 启动失败 |

生成方式：`openssl rand -hex 32`。

**注意**：`SERVICE_TOKEN` 和 `OPERATOR_TOKEN` 是**两边配套**的——中台改了，MCP 网关 / MCP 服务 / 运营端的 `.env` 必须同步改，否则那些服务会 401。

**`STORAGE_CORS_ORIGINS` 最容易漏**：现在默认 `*`，关掉开发模式后必须写成实际访问地址（如 `http://39.103.58.134:8100`），否则起不来。

---

## 二、所有人登不进去（最高优先级，比密钥更紧急）

### 2.1 商户端：短信通道未接，登录直接 503

`backend/app/services/phone_code.py:44`

```python
if not config.DEV_MODE:
    raise HTTPException(503, "短信通道还没开通，暂时发不了验证码，请联系运营方")
```

- 开发模式下验证码通过 `dev_code` 直接返回给页面（`routers/merchant.py:75-76`）
- **非开发模式下走 `send()` 的真实短信**，但该分支尚未实现，只抛异常
- 影响：**商户登录、申请入驻、店员登录全部不可用**

**必须做**：在 `phone_code.send()` 里接入短信服务商（阿里云/腾讯云），替换这个 `raise`。

### 2.2 后台：物业管理员账号只在 seed 里创建

`backend/app/seed/staff.py:14-24` 定义了 9 个后台账号（admin、guanjia、zhuguan…），密码是 `DEMO_PASSWORD`。

`seed_if_empty()` 只在 `DEV_MODE=1` 时调用（`main.py:20-25`）。关掉之后：

- **后台一个账号都没有**，物业管理员登不进去
- 运营端的商户审核（`merchant_admin.py`）没人能操作
- 商户入驻审核链路整个断掉

**必须做**：提供一个一次性创建首个管理员的命令（如 `python -m app.staff.bootstrap`），或在部署脚本里加初始化步骤。**目前代码里没有这个东西。**

### 2.3 居民端：没有正式登录入口

`backend/app/routers/dev_resident.py` 是 `DEV_ONLY`，关掉后 `/api/dev/resident-login` 消失。

居民端正式入口依赖公众号授权（A 负责，`docs/resident-api.md`）。如果没有接入：

- 居民端只能用旧令牌（会过期）
- **新居民无法注册、绑定房屋**

**需确认**：公众号网页授权是否已就绪。没有的话，商户端可以先上线，居民端要等。

---

## 三、页面全空（数据来源消失）

### 3.1 演示数据不再灌入

`main.py:20-25`：`if DEV_MODE:` 才 import `seed_if_empty` 并执行。

关掉后空库启动 → 没有任何商户、门店、商品、订单。商户端登录后看到的是全空页面。

### 3.2 演示数据不再自动补

`backend/app/services/shop_demo.py:17`：每 30 分钟把演示商户的订单、收银数据、评价、排号、券补到当前时间。

关掉后：不再补，但**已灌的数据还在**（不会删除）。

### 3.3 演示照片依赖

`config.py:99-104`：`DEMO_PHOTOS_DIR` 和 `has_demo_photos()`。演示照片在 `backend/data/demo-photos/`（不进仓库）。

关掉后不影响启动，只是演示数据本身不灌了就没人用。**生产环境建议不要挂载这个目录**（`deploy/compose/app.yml:27`）。

### 3.4 空库带来的实际体验问题

| 页面 | 空库时看到什么 |
|---|---|
| 经营页（首页） | 今日 0 单、0 元，图表全空 |
| 接单管理 | 「现在没有要处理的订单」 |
| 钱袋子 | 全是 0，门店列表空 |
| 商品管理 | 空列表 |
| 经营报告 | 没数据，AI 生成可能报错或产出无意义内容 |
| 接单分析 | 爆品/滞销/补货全空 |
| 排班建议 | 无销售数据，无法给建议 |
| 社区 | 无帖子 |

**必须做**：商户首次登录的引导流程——建门店 → 录商品 → 邀请店员。**目前没有这个动线**，商户会以为系统坏了。

---

## 四、功能静默消失（4 个 DEV_ONLY 路由）

`main.py:44-46`：

```python
if getattr(module, "DEV_ONLY", False) and not DEV_MODE:
    continue
```

| 文件 | 前缀 | 消失的接口 | 影响 |
|---|---|---|---|
| `dev.py` | `/api/dev` | 模拟呼救、模拟转人工等 | 只影响演示，无业务影响 |
| `dev_resident.py` | `/api/dev` | `/resident-login` | **居民端无法以演示身份登录** |
| `dev_demo.py` | `/api/dev` | `/demo-login`、`/demo/home` | 居民端 `/r/demo/` 演示页整体失效 |
| `storage_demo.py` | `/api/dev` | 存储演示接口 | 只影响演示 |

**需确认**：居民端是否还有页面在用 `/r/demo/`。如果生产要保留，得改成走正式接口。

---

## 五、支付：模拟渠道不可用

`backend/app/services/payments.py:85`

```python
if impl is None or (name == "mock" and not DEV_MODE):
    raise HTTPException(503, f"「{CHANNELS[name]}」还没开通")
```

- `PAYMENT_CHANNEL` 默认 `mock`，关掉开发模式后**模拟支付不可用**
- `payments.create()` 会调 `channel_of(PAYMENT_CHANNEL)` 检查渠道，**建支付单直接 503**
- 影响：**所有线上支付业务不可用**（冲印、附近买单、相册修复、生活服务、物业缴费、周边好店订单）

**关键结论**：只要没接真实支付，`DEV_MODE=0` 后**所有业务都必须走线下付**。对商户端来说这是可接受的（`pay_mode` 默认就是 `offline`），但：

- 物业缴费（`bills`）**没有线下付模式**，会整个不可用
- AI 相册修复、冲印、生活服务同样

**需确认**：这些业务在试运行期间是否需要。若不需要，可以接受；若需要，必须先接真实支付。

---

## 六、其他行为变化（影响较小）

| 位置 | 变化 |
|---|---|
| `routers/eldercare.py:45,147` | `/home` 返回 `demo: false`；`/demo/fall` 返回 404 |
| `routers/security_home.py:39,55` | 不再提示 `simulate` 能力 |
| `routers/enterprise.py:40` | 企业端某处演示开关关闭 |
| `routers/merchant.py:75-76` | 不再返回 `dev_code`（配合 2.1） |
| `main.py:58` | `/api/health` 返回 `dev_mode: false` |
| `fixtures/__init__.py:141-142` | `python -m app.fixtures` 拒绝执行（联调数据只在开发模式） |

---

## 七、上线前检查表（按顺序执行）

### 阶段 1：起得来

- [ ] `SECRET_KEY` 换成 `openssl rand -hex 32`
- [ ] `STORAGE_SECRET_KEY` 换成随机值
- [ ] `SERVICE_TOKEN` 换成随机值，**同步 MCP 网关 + MCP 服务**
- [ ] `OPERATOR_TOKEN` 换成随机值，**同步运营端**
- [ ] `STORAGE_CORS_ORIGINS` 改成实际地址（**不能是 `*`**）
- [ ] 本地先跑一次 `DEV_MODE=0` 启动，确认没有 `RuntimeError`

### 阶段 2：登得进

- [ ] 短信通道接入 `phone_code.send()`（A）
- [ ] 创建首个后台管理员（**需新增命令，目前没有**）
- [ ] 居民端登录方式确认（公众号授权 or 保留过渡方案）
- [ ] 用真实手机号走一遍商户注册 → 审核 → 登录

### 阶段 3：看得见

- [ ] 商户初始化引导（建门店 → 录商品 → 邀店员）
- [ ] 空状态页面文案检查（避免「系统坏了」的误解）
- [ ] 确认 `backend/data/demo-photos/` 不挂进生产容器

### 阶段 4：能用

- [ ] 确认试运行期间只用线下付
- [ ] 确认不需要物业缴费等强依赖线上支付的业务
- [ ] 检查居民端是否还有页面引用 `/r/demo/`

---

## 八、如果跳过短信和真实支付（当前计划）

按你的选择（跳过第一周），实际上**不能真的把 `DEV_MODE` 改成 `0`**，因为：

1. 短信没接 → 商户登不进
2. 后台账号没建 → 物业进不去，商户审核做不了

**折中方案**：保持 `DEV_MODE=1` 但做减法：

| 目标 | 做法 |
|---|---|
| 不放演示数据进生产库 | 部署时用空库，且**不跑 seed**（`seed_if_empty` 只在库为空时灌，新库第一次启动就会灌——需要临时手段跳过） |
| 验证真实流程 | 在测试环境用真实手机号走完注册审核，观察全流程 |
| 不被演示数据误导 | 明确告知试运行商户：数据是真实录入的，不是系统的演示数据 |

**重要**：`seed_if_empty()` 的判断是「`staff` 表有没有数据」（`seed/__init__.py:54`）。只要库是空的，`DEV_MODE=1` 启动就会灌全套演示数据。想跳过只能：

- 要么先手动建一个 staff 账号（表非空就不灌了），
- 要么临时注释掉 `main.py:20-25`（不推荐，容易被忘记）。

---

## 九、发现的缺口汇总（需要新建的东西）

| # | 缺口 | 严重度 | 负责 |
|---|---|---|---|
| 1 | 短信通道未实现 | **阻塞** | A |
| 2 | 首个后台管理员创建命令不存在 | **阻塞** | A |
| 3 | 商户初始化引导（空库动线） | 高 | B |
| 4 | 居民端正式登录（公众号授权） | 高 | A |
| 5 | 真实支付渠道 | 中（可线下付过渡） | A |
| 6 | 物业缴费等无线下模式的业务 | 中 | — |

---

## 附：51 处引用的分布

| 位置 | 处数 | 性质 |
|---|---|---|
| `config.py` | 7 | 5 处硬校验 + 定义 |
| `main.py` | 3 | seed 开关、DEV_ONLY 挂载、health |
| `routers/` | 7 | 4 个 DEV_ONLY 文件 + eldercare/security_home/enterprise 演示接口 |
| `services/` | 3 | phone_code、payments、shop_demo |
| `seed/` | 1 | 仅文档提及 |
| `agent/`、`fixtures/` | 2 | 文档与联调保护 |

合计 51 处（含注释与文档字符串），**真正影响运行时行为的约 20 处**，其余是注释。

