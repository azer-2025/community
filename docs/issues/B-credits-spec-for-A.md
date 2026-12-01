# 【A 已定稿】商户端 AI 积分系统规格（v3）

> 提给：A　｜　提出：B（2026-12-01）　｜　v3 依据：A 在 #235 的回复（2026-12-01 14:44）
> 关联：D-216、D-236～D-243、运营端 `pricing.py`、A4-25（定时任务）

**v3 相对 v2 的改动**（全部按 A 的意见）：

| # | v2 | v3 |
|---|---|---|
| 1 | 支持购买积分包 | **一期不开购买**：只有月赠、运营赠送、故障补偿 |
| 2 | 事后按 token 超支补扣 | **取消**：商户看到的价格就是本次价格，成本波动靠调用上限和调价 |
| 3 | 配图 25 分、重试再扣 | **30 分/张成功交付**；自动重试不扣，手动「再生成」才扣 |
| 4 | 单稿按 8 分的 1/3 记 3 分（待确认） | **单稿 3 分**、独立动作编码，不叠加对话费 |
| 5 | 单一 `balance` | 加**积分批次**（`credit_batch`）和**预扣关联**（`credit_hold`），否则跨月退款和分批过期算不清 |
| 6 | 「500 分成本上限 2.1 元」 | **不成立**，重算见 6.1：0.81～2.31 元，取决于配图占比 |
| 7 | 402 带 `buy` 加量包 | **删掉** `buy` 和充值弹层 |
| 8 | P0 待定谁做 | A 定：**B 提独立 PR、A review**，已完成（PR #238） |

## 一、术语与三条原则

| 术语 | 含义 |
|---|---|
| 积分 | 只用来换 AI 动作的额度凭证，**不是钱**：不可提现、不可转让、不能抵扣订单金额 |
| 动作 | 一次可计量的 AI 调用单位（一句话、一稿、一张图…），见第三节 |
| 预扣 | 动作开始前先冻结、结束后按结果确认或退回 |
| 批次 | 一次发放的积分（月赠/运营赠送/补偿），有各自的有效期；过期只影响这一批 |

1. **只闸 AI，不闸业务**：没积分商户照样能接单、看报表、发券、排号，只是 AI 降级（第七节）。
2. **按动作定价，不按 token 定价**：同一动作 token 波动 5～10 倍，商户无法预期；而轮数/张数有硬上限（第三节），成本天然有界。
3. **失败不扣**：模型 502、超时、网关不可用一律退回（对齐 `rules/album.py`「生成失败不算次数」）。

## 二、账务模型

### 2.1 四张表

```sql
-- 账户：一个商户一个池，店员共用（A 第 2 条：不按员工重复发放）
merchant_credit_account(
  id            bigserial primary key,
  merchant_id   bigint not null unique references merchant(id),
  month_grant   int not null default 0,      -- 本月赠送了多少（快照，便于审计）
  month_used    int not null default 0,      -- 本月用了多少（按自然月）
  granted_at    timestamptz not null,        -- 本月发放时间（北京时间 1 号 00:05）
  updated_at    timestamptz not null
)
-- 注意：不再有 balance 字段。余额 = 未过期批次的 remaining 之和，避免"一个余额"分不清哪批快到期

-- 批次：一次发放一条，过期和退款都只动对应批次（A 第 5 点修正）
credit_batch(
  id            bigserial primary key,
  merchant_id   bigint not null references merchant(id),
  kind          varchar(16) not null,        -- grant_month / grant_promo / adjust
  amount        int not null check (amount > 0),
  remaining     int not null check (remaining >= 0),
  granted_at    timestamptz not null,
  expires_at    timestamptz null,            -- 月赠=当月末 23:59:59；运营赠送=12 个月；补偿=随原单
  note          varchar(200) not null default ''
)
create index ix_batch_merchant_expire on credit_batch(merchant_id, expires_at);

-- 预扣：动作开始冻结、结束确认或释放；退款要能指回原批次
credit_hold(
  id            bigserial primary key,
  merchant_id   bigint not null references merchant(id),
  action        varchar(24) not null,
  amount        int not null check (amount > 0),
  status        varchar(10) not null default 'pending',  -- pending/confirmed/released
  ref_type      varchar(16) null,
  ref_id        bigint null,
  expires_at    timestamptz not null,        -- 超时（10 分钟）自动 released
  at            timestamptz not null
)
create index ix_hold_pending on credit_hold(status) where status = 'pending';

-- 预扣明细：这次冻结了哪几个批次的多少分（FIFO 按 expires_at）
credit_hold_line(
  id            bigserial primary key,
  hold_id       bigint not null references credit_hold(id),
  batch_id      bigint not null references credit_batch(id),
  amount        int not null check (amount > 0),
  unique (hold_id, batch_id)
)

-- 流水：append-only，唯一可信源
credit_ledger(
  id               bigserial primary key,
  merchant_id      bigint not null references merchant(id),
  account_owner_id bigint null references merchant_user(id),  -- 谁触发的（店员也会触发对话）
  batch_id         bigint null references credit_batch(id),   -- 只对入账/过期/退款有意义
  hold_id          bigint null references credit_hold(id),
  kind             varchar(16) not null,   -- grant_month/grant_promo/consume/refund/expire/adjust
  action           varchar(24) null,       -- 见第三节；非 consume/refund 为空
  delta            int not null,           -- 正数入账、负数出账
  status           varchar(10) not null default 'confirmed',
  ref_type         varchar(16) null,
  ref_id           bigint null,
  idempotency_key  varchar(64) null unique,
  tokens_in        int not null default 0,
  tokens_out       int not null default 0,
  cost_yuan        numeric(10,4) not null default 0,
  at               timestamptz not null,
  note             varchar(200) not null default ''
)
create index ix_ledger_merchant_at on credit_ledger(merchant_id, at desc);

-- 价目：可调，走运营端调价流程（提出→测算→审批→公示→生效）
credit_price(
  id           bigserial primary key,
  action       varchar(24) not null,
  points       int not null check (points > 0),
  version      int not null,
  effective_at timestamptz not null,
  unique (action, version)
)
```

### 2.2 状态机

```
hold: pending ──成功──> confirmed（同时扣掉 hold_line 里各批次的 remaining）
        │
        └──失败/超时 10 分钟──> released（批次 remaining 原样退回，不写 consume）

expire: 只对到点且有 remaining 的批次记一条负数，别的批次不动
refund: 退回原批次的 remaining；原批次已过期 —— 见 8.3
```

### 2.3 账务一致性（A 第 11 条）

- **扣减必须是原子的**：`update credit_batch set remaining = remaining - :n where id = :id and remaining >= :n`，
  影响行数为 0 就重选批次；不做"先查再改"。
- **幂等靠唯一键**，不靠调度锁：`idempotency_key`（如 `marketing:{content_id}`）唯一冲突即视为已扣。
- 调度锁只保证任务不并发跑，**不能代替上面的原子性和幂等**。
- 超时释放和迟到结果要互斥：`released` 的 hold 再来确认，直接忽略并记日志（不能再扣一次）。

## 三、价格表（含成本测算）

### 3.1 收费动作

| 动作 code | 商户看到的名字 | 积分 | 计入上限 | 成本（元） | 毛利 |
|---|---|---|---|---|---|
| `ai_chat` | AI 店长 1 句 | **5** | 6 次模型调用 / 60 秒 | 0.013（最坏 0.03） | 74% |
| `ai_marketing` | 营销文案 3 稿 | **8** | 3 稿 + 1 次自查修稿 | 0.013 | 84% |
| `ai_marketing_single` | 营销文案 1 稿（AI 店长里生成） | **3** | 1 稿 + 1 次修稿 | 0.013 | 57% |
| `ai_marketing_revise` | 营销改稿 | **2** | 1 次 | 0.004 | 80% |
| `ai_review_reply` | 评价回复草稿 | **2** | 1 次 | 0.004 | 80% |
| `ai_notice` | 店内通知草稿 | **2** | 1 次 | 0.004 | 80% |
| `ai_image` | AI 配图 1 张（成功交付） | **30** | 每条内容最多 3 张 | 0.1444（含一次校验） | 52% |
| `ai_vision` | 拍商品识图 | **2** | 1 次 | 0.005 | 75% |
| `ai_asr` | 语音 1 分钟 | **2** | 按分钟向上取整 | 0.005/分钟 | 75% |

> 1 积分 = 0.01 元（**内部核算基准，不对商户宣传汇率**）。
> 成本依据：DeepSeek 公开价（`app/ai/pricing.py` 的 `TEXT_PRICE`，以账单为准）、万相 0.14 元/张、千问 VL 实测 0.0044 元/次、paraformer 0.00008 元/秒（`docs/ai-models.md`）。
> **取消 v2 的「超支补扣」**（A 第 3 条）：商户确认的价格就是本次价格。成本波动由「调用上限」（第四节）和后续调价控制。

### 3.2 免费动作（永久，0 积分）

| 类 | 具体 | 为什么免费 |
|---|---|---|
| 规则算的 | 日报/周报/月报、爆品滞销、补货建议、排班建议 | 不调模型（D-216 明确"建议按规则写"） |
| 纯查询 | 接单管理、接单分析、今日订单、商品、库存、门店店员、操作日志 | 数据库查询 |
| 纯 CRUD | 优惠券、预约排号、点评浏览与回复、社区发帖 | 无模型调用 |
| 前端 | 海报设计 | canvas |
| 解析 | 销售数据导入、手工录销售 | 文件解析 |
| 通知 | 站内信、订单状态 | 站内信不花钱 |
| 外部成本 | 短信、外呼 | 不扣积分，算平台运营成本；但要有**单商户额度、发送频率、平台总预算**三重限制（A 第 6 条） |

## 四、扣费时序

### 4.1 AI 店长对话（`ai_chat`）

```
1. 建 hold(-5)（FIFO 选批次，写 hold_line）
2. 跑 run_turn（最多 6 轮、60 秒）
3. 成功：hold → confirmed，回填 tokens_in/out、cost
   失败（HTTPError/TurnLimitError/TimeoutError）：hold → released，不写 consume
4. 不再有「超支补扣」（v2 的 4.x 第 5 步删掉）
```

- **不重复扣**：同一 `chat_id` 连点时，前端按钮 loading + 后端 5 秒内相同 `(merchant, chat_id, text)` 指纹直接返回缓存答复，不新建 hold。
- **并发**：同一商户并发两句话，两条 hold 独立，互不影响；余额不足由 `remaining >= 0` 的原子扣减兜底。

### 4.2 营销文案（`ai_marketing` / `ai_marketing_single`）

```
1. hold(-8 或 -3)
2. generate 3 稿（或 1 稿）→ 有问题触发 fix_draft（1 轮）→ ensure_tags
3. 任何一稿成功存库即 confirmed（三稿是一次动作，不按稿收费）
4. 上游 502 / 无 key 503 → released
```

- **缓存**：同商户 + 同 brief 指纹（channel/tone/promo/points/product_ids）在 60 秒内重复提交，返回上次结果并 `note='重复提交未扣分'`。
- **单稿不叠加对话费**（A 第 5 条）：AI 店长里只生成 1 稿时记 `ai_marketing_single` 3 分，不再加 `ai_chat` 的 5 分；普通问答仍 5 分。

### 4.3 评价回复 / 店内通知

- 单次调用，hold → confirmed；失败 released。
- 同一评价反复"再改一版"每次都扣（真实成本），**同一条草稿的覆盖保存不扣**。

### 4.4 配图（`ai_image`）与识图（`ai_vision`）

- **按成功交付的张数收 30 分**（A 第 4 条）：
  - 生成 → 看图校验 → 没画对就换提示词重试（`IMAGE_ATTEMPTS=2`）→ 还不对退场景图：**这一串只收 1 次的 30 分**。
  - 成功后商户主动点「再生成一张」：再收一次，**点之前按钮上写明「再生成扣 30 分」**。
  - 自动重试要有成本上限：一个动作最多 3 张图（3 次生成 + 2 次校验），超了直接退场景图，不再重试。
- 识图：单次，hold → confirmed。

## 五、402 契约（前端据此降级，不弹充值）

```json
HTTP/1.1 402 Payment Required
{
  "code": "insufficient_credits",
  "message": "本月 AI 额度用完了",
  "needed": 8,
  "balance": 3,
  "next_reset": "2026-12-01",
  "fallback": "template"
}
```

- **`buy` 字段删掉**（A 第 7 条：一期不开购买），改 `fallback` 告诉前端降级成什么（`template` / `data_card` / `manual_form`）。
- 前端不自己算余额，一律以接口返回的 `balance` 为准。
- 额度不足时**不隐藏按钮**，点了给降级结果（第七节），避免"功能消失"的挫败感。

## 六、积分从哪来

| 来源 | kind | 规则 | 有效期 | 到期处理 |
|---|---|---|---|---|
| 月度赠送 | `grant_month` | 每商户 500，每月 1 号 00:05 发，**店员共用** | **当月末 23:59:59** | 只清这一批的 `remaining` |
| 运营赠送 | `grant_promo` | 按商户发，运营端操作 | 12 个月 | 同上 |
| 入驻奖励 | `grant_promo` | 审核通过 +200 | 12 个月 | 同上 |
| 故障补偿 | `adjust` | 投诉/故障补偿，运营端填原因 | 随原单（原单已过期则新开一批） | 同上 |

- **不再有购买**（A 第 1 条）。
- **先扣快到期的**（FIFO by `expires_at`），月赠先于运营赠送。
- 月赠发放幂等：按 `(merchant_id, 月份)` 唯一，重复跑不重复发；停机的月份由补发任务补上。

### 6.1 500 够不够、成本多少（按 v3 单价重算）

| 动作 | 月次数 | 单价 | 积分 |
|---|---|---|---|
| AI 店长 | 20 | 5 | 100 |
| 营销文案（3 稿） | 8 | 8 | 64 |
| 配图 | 4 | **30** | 120 |
| 评价回复 | 10 | 2 | 20 |
| 拍商品 | 10 | 2 | 20 |
| 语音 | 10 分钟 | 2 | 20 |
| **合计** | | | **344 / 500（69%）** |

平台月成本 ≈ **1.08 元/商户**（店长 0.26 + 文案 0.104 + 配图 0.578 + 评价 0.04 + 识图 0.05 + 语音 0.05）。

**v2 的「用满 500 成本上限 2.1 元」不成立**（A 指出的第一处）：500 分怎么花，成本差 3 倍——

| 极端用法 | 次数 | 成本 |
|---|---|---|
| 全用配图（30 分/张） | 16 张 | **2.31 元** |
| 全用文案（8 分/3 稿） | 62 次 | 0.81 元 |

所以免费发放阶段要盯的是**实际补贴**：按试点小店的用法约 1 元/月，最坏 2.31 元/月；表中的「毛利」只是按内部折算价算的，不是现金。

## 七、额度用完了：降级矩阵

| 动作 | 余额不足时的行为 | 商户感知 |
|---|---|---|
| 报表/补货/排班/接单/商品/券/排号/社区 | **不扣分，无影响** | 一切正常 |
| AI 店长 | 回「本月 AI 额度用完了，12 月 1 日恢复」，并附规则版数据卡片（今日单数、日报核心数） | 还能看数，只是不能追问 |
| 营销文案 | 给**填空模板**草稿（带〔待补〕占位），可手改可发布 | 仍能出稿 |
| 配图 | 按钮置灰，提示"额度恢复后再配图"，文案仍可生成 | 少一张图 |
| 评价回复 / 店内通知 | 给**常用语模板** | 仍能回 |
| 拍商品识图 | 退回手工填商品表单 | 多填几个字段 |

- 页面**明确写出额度和恢复时间**（A 第 7 条），不弹充值。

## 八、边界场景（都要有测试）

| # | 场景 | 期望 |
|---|---|---|
| 1 | 同一按钮连点 3 次 | 只扣 1 次（幂等键/缓存） |
| 2 | 模型 502 | 全额释放，商户看到"暂时不能用" |
| 3 | 模型超时（60 秒） | 释放，不留 pending |
| 4 | hold 挂 10 分钟未确认 | 定时任务自动释放 |
| 5 | 余额刚好等于单价 | 允许扣，扣完为 0 |
| 6 | 并发两句话，余额只够一句 | 一句成功、一句 402，不出现负余额 |
| 7 | 跨月最后一秒调用 | 用当月的月赠批次，不串月 |
| 8 | 月赠过期当天调用 | 先用快到期的批次（FIFO） |
| 9 | 店员共用商户池 | 扣商户池，`account_owner_id` 记店员 |
| 10 | 商户被停用 | 不能再消耗；余额保留，可退（运营手动） |
| 11 | 重复提交同 brief（60 秒内） | 返回缓存，不扣分 |
| 12 | 配图自动重试 2 次后成功 | **只扣 30 分**（不是 60） |
| 13 | 配图成功后手动「再生成」 | 再扣 30，且按钮上事先写明 |
| 14 | **跨月退款：原批次已过期** | 退到新开的一批（当月有效），并记 `note='原批次已过期，退到新批'`（8.3） |
| 15 | 释放后迟到的成功回调 | 忽略并记日志，不重复扣（8.3） |

### 8.3 跨月退款怎么算（A 指出的第二处）

- 退款**回到原批次**，恢复它的 `remaining`。
- 若原批次已过期：**不复活过期批次**，新开一批等额（有效期到当月末），并在流水写清「原批次 #12 已于 11-30 过期」。
- 这样不会出现"过期的积分因为退款又活了"，也不会让商户白丢。

## 九、前端交互

- 「我的 → 积分」：余额、本月已用/赠送进度条、明细（分页）、**按批次显示到期时间**。
- 每个 AI 按钮右上角小徽标 `5 积分`（价从 `GET /credits/price` 取，不写死）。
- 余额 < 单价：按钮可点，点了走降级（第七节），**不弹"充值"打断**。
- 首页 AI 店长输入框上方：余额 < 5 时一条黄条"本月 AI 额度剩 3 次"。
- 402 时弹层：所需/现有/下次恢复时间 + 会降级成什么，**没有购买入口**。

## 十、运营端

| # | 位置 | 要改什么 | 状态 |
|---|---|---|---|
| 1 | `rules.ACCOUNT_KINDS` | 加 `merchant: "商户"` | ✅ 已完成（PR #238） |
| 2 | `rules.TOKEN_TIER` | 加商户系数 1.0 | ✅ 已完成（PR #238） |
| 3 | `/api/internal/ai/usage` | 带商户、业务动作，支持 `merchant_id` 筛选，返回有花费的商户列表 | ✅ 已完成（PR #238） |
| 4 | `agent/llm.complete` | 落 `AiCall`（token/耗时/成败/费用/商户/操作者/关联号） | ✅ 已完成（PR #238） |
| 5 | 运营端页面 | 用量页加**商户下拉**（接口已就绪） | 待做 |
| 6 | 单商户额度/频率/总预算 | 短信、外呼的三重限制 | 待做（P2） |
| 7 | 定时任务 | ①月赠发放 ②过期清零 ③hold 超时释放 ④停机补发 | 挂 A4-25 的 `jobs`，B 注册、A review |
| 8 | 账单 | 商户积分账单**单独出**，不与物业套餐混（A 第 9 条） | 待做（P2） |

## 十一、A 已确认的 12 条（原话摘要）

| # | 结论 |
|---|---|
| 1 | 一期只做月度赠送、运营赠送、故障补偿，**暂不开购买**；先跑通计量、扣分、退款、降级 |
| 2 | 试点统一 **500/月**，同一商户店员共用，不按员工重复发；当月有效不累计；先观察一个月再决定是否分档 |
| 3 | 1 积分 = 0.01 元可作内部核算基准；**取消事后按 token 超支补扣** |
| 4 | 配图 **30 分/张成功交付**；自动重试、校验失败重生成**不追加扣分**；手动「再生成」才收，且提前提示；重试要有成本上限 |
| 5 | **单稿 3 分、三稿 8 分**，单稿独立动作编码；单稿不叠加对话费；普通问答仍 5 分 |
| 6 | 短信/外呼一期不扣积分，计入平台成本，但要有单商户额度、频率、平台总预算 |
| 7 | 同意降级；**删掉充值弹层和 `buy` 字段** |
| 8 | 可以加 merchant/1.0，但运营端要有商户分支、商户关联和权限过滤 |
| 9 | 账单**独立**；赠送消耗不计现金收入 |
| 10 | **P0 由 B 提独立 PR、A review**（已完成，见 PR #238） |
| 11 | 复用 A4-25 的 `jobs`，B 注册、A review；超时退款要幂等，**调度锁不能代替账务并发控制** |
| 12 | 按效果返积分一期不做；先记录发布、浏览、核销数据 |

## 十二、验收测试（每个动作一组）

| 用例 | 期望 |
|---|---|
| 各动作成功一次 | 扣对应单价，批次 `remaining` 正确，`AiCall` 有记录（含 merchant_id/action） |
| 各动作失败一次 | hold → released，批次余额回到原值 |
| 余额 0 时各动作 | 402 + `needed` + `fallback`，且**业务功能照常可用** |
| 月赠发放 | 每月 1 号发 500，重复跑不重复发；停机后补发 |
| 过期清零 | 只清到期批次的 `remaining`，别的批次不动 |
| 连点 3 次 | 只 1 条 consume |
| 跨月边界 | 不串月、不重复发 |
| 配图重试 | 自动重试只扣 1 次；手动再生成再扣 1 次 |
| 跨月退款 | 原批次过期则退到新批，不复活过期批次 |
| 迟到回调 | 释放后到达的成功回调被忽略，不重复扣 |

## 十三、分期

| 期 | 内容 | 工作量 | 前置 |
|---|---|---|---|
| **P0** | `llm.complete` 落 `AiCall` + 运营端商户筛选 | 0.5 天 | ✅ 已完成（PR #238） |
| P1 | 账户/批次/预扣/释放/402/前端余额 | 4–5 天 | A 第 1、8 条已确认 |
| P2 | 月赠/过期/降级/账单/短信外呼限额 | 3–4 天 | A 第 2、6、7、9 条已确认 |
| P3 | 效果返积分 | 3 天 | 一期不做 |

**P0 已完成**：现在能回答"一个商户一个月烧多少钱"，P1 的单价有了校准依据。
