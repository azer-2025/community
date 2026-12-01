# 【待 A 审核】商户端 AI 积分系统规格（v2 详版）

> 提给：A　｜　提出：B（2026-12-01）　｜　关联：D-216、D-236～D-239、运营端 `pricing.py`、A4-25（定时任务）
> 请 A 逐条确认 **第十一节 12 个问题**；标「需 A」的条目是 B 侧动不了的前置。

## 一、术语与三条原则

| 术语 | 含义 |
|---|---|
| 积分 | 只用来换 AI 动作的额度凭证，**不是钱**：不可提现、不可转让、不能抵扣订单金额 |
| 动作 | 一次可计量的 AI 调用单位（一句话、一稿、一张图…），见第三节 |
| 预扣 | 动作开始前先冻结、结束后按结果确认或退回 |

1. **只闸 AI，不闸业务**：没积分商户照样能接单、看报表、发券、排号，只是 AI 降级（第七节）。
2. **按动作定价，不按 token 定价**：同一动作 token 波动 5～10 倍，商户无法预期；而轮数/张数有硬上限（第三节），成本天然有界。
3. **失败不扣**：模型 502、超时、网关不可用一律退回（对齐 `rules/album.py`「生成失败不算次数」）。

## 二、账务模型

### 2.1 三张表

```sql
-- 账户：一个商户一个池，店员共用
merchant_credit_account(
  id            bigserial primary key,
  merchant_id   bigint not null unique references merchant(id),
  balance       int not null default 0 check (balance >= 0),
  month_grant   int not null default 0,      -- 本月赠送了多少（快照，便于审计）
  month_used    int not null default 0,      -- 本月用了多少（含赠送和购买，按自然月）
  granted_at    timestamptz not null,        -- 本月赠送发放时间（北京时间 1 号 00:05）
  expire_at     timestamptz not null,        -- 赠送部分过期时间（当月末 23:59:59）
  updated_at    timestamptz not null
)

-- 流水：append-only，唯一可信源；余额以它为准，账号表的 balance 只是缓存
credit_ledger(
  id               bigserial primary key,
  merchant_id      bigint not null references merchant(id),
  account_owner_id bigint null references merchant_user(id),  -- 谁触发的（店员也会触发对话）
  kind             varchar(16) not null,   -- grant_month/grant_promo/purchase/consume/refund/expire/adjust
  action           varchar(24) null,       -- 见第三节；非 consume/refund 为空
  delta            int not null,           -- 正数入账、负数出账
  balance_after    int not null,           -- 写这条后的余额（便于对账和排查）
  status           varchar(10) not null default 'confirmed',  -- pending/confirmed/refunded
  ref_type         varchar(16) null,       -- marketing_content/shop_chat/ai_call
  ref_id           bigint null,
  idempotency_key  varchar(64) null unique,
  tokens_in        int not null default 0,
  tokens_out       int not null default 0,
  cost_yuan        numeric(10,4) not null default 0,
  expires_at       timestamptz null,       -- 这条积分的有效期（购买/赠送不同）
  at               timestamptz not null,
  note             varchar(200) not null default ''
)
create index ix_ledger_merchant_at on credit_ledger(merchant_id, at desc);
create index ix_ledger_status on credit_ledger(status) where status = 'pending';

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

### 2.2 流水状态机

```
consume:  pending ──成功──> confirmed
             │
             └──失败/超时──> refunded（原额反向记一条 refund，不删原记录）

grant/purchase/expire/adjust: 直接 confirmed
```

- **只有 pending 会挂账**：超过 10 分钟未确认的，由定时任务 A4-25 扫成 refunded 并记 `note='超时自动退回'`。
- 每次余额变动都写一条，**不做原地更新**；账号表的 `balance` 是流水求和的缓存，出账时以流水为准。

## 三、价格表（含成本测算）

### 3.1 收费动作

| 动作 code | 商户看到的名字 | 积分 | 计入上限 | 成本（元） | 毛利 |
|---|---|---|---|---|---|
| `ai_chat` | AI 店长 1 句 | **5** | 6 次模型调用 / 60 秒 | 0.013（最坏 0.03） | 74% |
| `ai_marketing` | 营销文案 3 稿 | **8** | 3 稿 + 1 次自查修稿 | 0.013 | 84% |
| `ai_marketing_revise` | 营销改稿 | **2** | 1 次 | 0.004 | 80% |
| `ai_review_reply` | 评价回复草稿 | **2** | 1 次 | 0.004 | 80% |
| `ai_notice` | 店内通知草稿 | **2** | 1 次 | 0.004 | 80% |
| `ai_image` | AI 配图 1 张 | **25** | 每条内容 3 张 | 0.14（+校验 0.0044） | 44% |
| `ai_vision` | 拍商品识图 | **2** | 1 次 | 0.005 | 75% |
| `ai_asr` | 语音 1 分钟 | **2** | 按分钟向上取整 | 0.005/分钟 | 75% |

> 1 积分 = 0.01 元（**内部结算价，不对商户宣传汇率**）。
> 成本依据：DeepSeek 非高峰 1/4 元每百万 token（D-009）、万相 0.14 元/张、千问 VL 实测 0.0044 元/次、paraformer 0.00008 元/秒（`docs/ai-models.md`）。

### 3.2 免费动作（永久，0 积分）

| 类 | 具体 | 为什么免费 |
|---|---|---|
| 规则算的 | 日报/周报/月报、爆品滞销、补货建议、排班建议 | 不调模型（D-216 明确"建议按规则写"） |
| 纯查询 | 接单管理、接单分析、今日订单、商品、库存、门店店员、操作日志 | 数据库查询 |
| 纯 CRUD | 优惠券、预约排号、点评浏览与回复、社区发帖 | 无模型调用 |
| 前端 | 海报设计 | canvas |
| 解析 | 销售数据导入、手工录销售 | 文件解析 |
| 通知 | 站内信、订单状态 | 站内信不花钱 |
| 外部成本 | 短信、外呼 | 按条计费但不收商户积分，算平台运营成本（5 分/条、15 分/次） |

### 3.3 超支补扣（内部核算公式）

```
应计积分 = ceil((tokens_in × 1 + tokens_out × 4) / 10000)      # 最低 1
实际扣分 = max(标价, ceil(应计积分 × 1.2))                       # 超支按实际补，封顶见 3.1
```

- 高峰时段（工作日 9-12、14-18）单价翻倍，系数改 2。
- 毛利低于 30% 触发调价预警（对齐运营端 `MODEL_MARGIN_WARN`）。

## 四、扣费时序（四个动作逐一）

### 4.1 AI 店长对话（`ai_chat`）

```
1. 路由层查 account.balance >= 5，否则 402
2. 写 ledger(status=pending, delta=-5, action=ai_chat, ref=shop_chat.id)
3. 跑 run_turn（最多 6 轮、60 秒）
4. 成功：ledger.status=confirmed，回填 tokens_in/out、cost
   失败（HTTPError/TurnLimitError/TimeoutError）：ledger.status=refunded，另记 +5 的 refund 行
5. 若一轮实际 token 折算 > 5：再补一条 consume（差额），note 写「超支补扣」
```

- **不重复扣**：同一 `chat_id` 连点时，前端按钮 loading + 后端 5 秒内相同 `(merchant, chat_id, text)` 指纹直接返回缓存答复，不新建流水。
- **并发**：同一商户并发两句话，两条 pending 独立，互不影响；余额扣到负数由 `check (balance >= 0)` 兜底。

### 4.2 营销文案（`ai_marketing`）

```
1. 查余额 >= 8
2. pending(-8)
3. generate 3 稿 → 有问题触发 fix_draft（1 轮）→ ensure_tags
4. 任何一稿成功存库即 confirmed（三稿是一次调用，不按稿收费）
5. 上游 502 / 无 key 503 → refunded
```

- **缓存**：同商户 + 同 brief 指纹（channel/tone/promo/points/product_ids）在 60 秒内重复提交，返回上次结果并 `note='重复提交未扣分'`。
- 只生成 1 稿（AI 店长里调用）时仍按 `ai_marketing` 记 8 分？**不**——按 `ai_marketing` 的 1/3 记 3 分（见第十二节问题 5，待 A 确认）。

### 4.3 评价回复 / 店内通知（`ai_review_reply`、`ai_notice`）

- 单次调用，pending → confirmed；失败退回。
- 同一评价反复"再改一版"每次都扣（这是真实成本），但**同一条草稿的覆盖保存不扣**。

### 4.4 配图（`ai_image`）与识图（`ai_vision`）

- 配图：`IMAGE_ATTEMPTS=2` + 可能退场景图，**最坏 3 张图**。按次扣 25，但若发生重试，第二张起按 25 再扣（真实成本）——**这条请 A 确认**（问题 4）。
- 识图：单次，pending → confirmed。

## 五、402 契约（前端据此弹层）

```json
HTTP/1.1 402 Payment Required
{
  "code": "insufficient_credits",
  "message": "本月 AI 额度用完了",
  "needed": 8,
  "balance": 3,
  "next_reset": "2026-12-01",
  "buy": {"500": 5, "1500": 13, "3000": 25}
}
```

- 前端不自己算余额，一律以接口返回的 `balance` 为准。
- 额度不足时**不隐藏按钮**，点了给降级结果（第七节），避免"功能消失"的挫败感。

## 六、积分从哪来

| 来源 | kind | 规则 | 有效期 | 到期处理 |
|---|---|---|---|---|
| 月度赠送 | `grant_month` | 每商户 500，每月 1 号 00:05 发 | **当月末 23:59:59** | 过期记 `expire` 负数 |
| 购买加量包 | `purchase` | 500/¥5、1500/¥13、3000/¥25 | 12 个月 | 同上 |
| 运营赠送 | `grant_promo` | 按商户发，运营端操作 | 12 个月 | 同上 |
| 入驻奖励 | `grant_promo` | 审核通过 +200 | 12 个月 | 同上 |
| 补偿 | `adjust` | 投诉/故障补偿，运营端填原因 | 随原单 | — |

- **先扣快到期的**（FIFO by `expires_at`），赠送先于购买消耗。
- 跨月：`expire_at` 到点由定时任务清零赠送余额并记 `expire`；购买部分不动。
- 月赠发放幂等：按 `(merchant_id, 月份)` 唯一，重复跑不重复发。

### 6.1 500 够不够（试点小店估算）

| 动作 | 月次数 | 积分 |
|---|---|---|
| AI 店长 | 20 | 100 |
| 营销文案 | 8 | 64 |
| 配图 | 4 | 100 |
| 评价回复 | 10 | 20 |
| 拍商品 | 10 | 20 |
| 语音 | 10 分钟 | 20 |
| **合计** | | **324 / 500（65%）** |

平台月成本 ≈ **1.3 元/商户**；若商户用满 500，成本上限 ≈ 2.1 元。

## 七、额度用完了：降级矩阵

| 动作 | 余额不足时的行为 | 商户感知 |
|---|---|---|
| 报表/补货/排班/接单/商品/券/排号/社区 | **不扣分，无影响** | 一切正常 |
| AI 店长 | 回「本月 AI 额度用完了，12 月 1 日恢复」，并附规则版数据卡片（今日单数、日报核心数） | 还能看数，只是不能追问 |
| 营销文案 | 给**填空模板**草稿（带〔待补〕占位），可手改可发布 | 仍能出稿 |
| 配图 | 按钮置灰，提示"额度恢复后再配图"，文案仍可生成 | 少一张图 |
| 评价回复 / 店内通知 | 给**常用语模板** | 仍能回 |
| 拍商品识图 | 退回手工填商品表单 | 多填几个字段 |

> 这条是"大部分免费"成立的关键：额度用完，**业务不中断**，只是 AI 变笨。

## 八、边界场景（都要有测试）

| # | 场景 | 期望 |
|---|---|---|
| 1 | 同一按钮连点 3 次 | 只扣 1 次（幂等/缓存） |
| 2 | 模型 502 | 全额退回，商户看到"暂时不能用" |
| 3 | 模型超时（60 秒） | 退回，不留 pending |
| 4 | pending 挂 10 分钟未确认 | 定时任务自动退回 |
| 5 | 余额刚好等于单价 | 允许扣，扣完为 0 |
| 6 | 并发两句话，余额只够一句 | 一句成功、一句 402，不出现负余额 |
| 7 | 跨月最后一秒调用 | 用当月的赠送额度，不串月 |
| 8 | 赠送过期当天调用 | 先用过期积分（FIFO） |
| 9 | 店员共用商户池 | 扣商户池，`account_owner_id` 记店员 |
| 10 | 商户被停用 | 不能再消耗；余额保留，可退（运营手动） |
| 11 | 重复提交同 brief（60 秒内） | 返回缓存，不扣分 |
| 12 | 配图重试（2 张） | 每张各扣 25（问题 4 待确认） |

## 九、前端交互

- 「我的 → 积分」：余额、本月已用/赠送进度条、明细（分页）、到期时间。
- 每个 AI 按钮右上角小徽标 `5 积分`（价从 `GET /credits/price` 取，不写死）。
- 余额 < 单价：按钮可点，点了走降级（第七节），**不弹"充值"打断**。
- 首页 AI 店长输入框上方：余额 < 5 时一条黄条"本月 AI 额度剩 3 次"。
- 402 时弹层：所需/现有/下次恢复时间 + 加量包选项。

## 十、运营端（需 A）

| # | 位置 | 要改什么 | 备注 |
|---|---|---|---|
| 1 | `rules.ACCOUNT_KINDS` | 加 `merchant: "商户"` | 现在只有 property/developer |
| 2 | `rules.TOKEN_TIER` | 加商户系数 1.0 | 建议与物业同档 |
| 3 | `rules.PRICE_KINDS` | 加 `credit: "积分包"` | 500/1500/3000 |
| 4 | `rules.BILL_LINE_KINDS` | 加 `credit`（积分包、超额收入） | |
| 5 | `MENU_SERVICES` 商户端 key | 每个入口加 `points` 元数据 | 可按小区调价/停发 |
| 6 | `pricing.py` 出账 | 复用月额度+加量包+月底出账，主体换商户 | A 主导 |
| 7 | `agent/llm.complete` | 统一写 `AiCall(capability="text", elapsed_ms)` | **计量的前提**，目前只有多模态和居民写作落库 |
| 8 | 定时任务 | ①月赠发放 ②过期清零 ③pending 超时退回 | 可挂 A4-25 现有 `jobs` |

## 十一、请 A 确认的 12 个问题

1. 积分**是否可购买**？一期只做赠送也行（那 P2 砍掉一半）。
2. 月赠 **500** 是否符合试点预期？还是按经营类别分档（餐饮/生鲜高、理发/洗衣低）？
3. **1 积分 = 0.01 元**的内部汇率可以吗？（只影响核算，不影响对外话术）
4. 配图 **25 分**（毛利 44%）是否调到 30（53%）？**重试的第二张要不要再扣**？
5. **AI 店长里只生成 1 稿**，按 8 分还是按 1/3 记 3 分？
6. 短信/外呼**不收积分**、算平台运营成本，确认？
7. **额度耗尽降级而不是报错**，确认？
8. `ACCOUNT_KINDS` 加 `merchant`、`TOKEN_TIER` 取 1.0，可以吗？
9. 积分账单和物业套餐账单**合并出还是单独出**？（建议单独，商户看不懂物业套餐）
10. `llm.complete` 统一落 `AiCall` 谁来改（A 做 / B 提 PR 你 review）？**这是所有定价的前提**
11. 定时任务（月赠、过期、pending 退回）挂你的 `jobs` 还是 B 自己写一个？
12. 「按效果返积分」（发布 7 天内浏览/核销达标返分）一期**不做**，确认？

## 十二、验收测试（每个动作一组）

| 用例 | 期望 |
|---|---|
| 各动作成功一次 | 扣对应单价，`balance_after` 正确，`AiCall` 有记录 |
| 各动作失败一次 | status=refunded，余额回到原值 |
| 余额 0 时各动作 | 402 + `needed`，且**业务功能照常可用** |
| 月赠发放 | 每月 1 号发 500，重复跑不重复发 |
| 过期清零 | 赠送余额清零，购买余额保留 |
| 连点 3 次 | 只 1 条 consume |
| 跨月边界 | 不串月、不重复发 |

## 十三、分期（给 A 排期参考）

| 期 | 内容 | 工作量 | 前置 |
|---|---|---|---|
| P0 | `llm.complete` 落 `AiCall` + 运营端商户筛选 | 0.5 天 | 问题 10 |
| P1 | 账户/流水/预扣退款/402/前端余额 | 3–4 天 | 问题 1、8 |
| P2 | 月赠/加量包/降级/调价 | 3–4 天 | 问题 2–7 |
| P3 | 效果返积分 | 3 天 | 问题 12 |

**P0 不能跳**：现在没人知道"一个商户一个月烧多少钱"，而上面每个单价都建立在这个数上。
