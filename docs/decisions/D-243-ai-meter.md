# D-243 文本模型调用落 `ai_call`：记商户、业务动作和费用

- 日期：2026-12-01
- 决定：`complete()` 读响应里的 usage，成功失败都记一条 `ai_call`；新增 `meter` 上下文带商户、操作者和业务动作；
  `ai_call` 加 `merchant_id`/`staff_id`/`action`/`request_id` 四列（迁移 0074）；运营端按商户筛选用量
- 理由：商户端真正花钱的是文本模型，之前 `usage` 被直接丢掉，账漏了最大一块，而且表里没有商户归属，
  没法回答「一个商户一个月烧多少钱」——积分定价缺这个数就定不准
- 谁同意：A（#235 第 10 条回复：B 提独立 PR、A review）

## 日期

2026-12-01。相关：#235（积分规格评审）、A 的第 10 条回复。

## 决定

1. `agent/llm.py` 的 `complete()` 读 `usage.prompt_tokens` / `completion_tokens`，成功失败都记一条 `ai_call`（`capability="text"`）；
   失败也记，否则账对不上（运营端只看成功会低估成本）。
2. 新增 `app/ai/meter.py`：用上下文变量传「谁在花这笔钱」（`caller`、商户、操作者、业务动作），
   一次业务动作里的多次模型调用共用一个 `request_id`，按动作结算时看这一组。
3. `ai_call` 加四列：`merchant_id`（外键 merchant）、`staff_id`、`action`（业务动作编码，如 `marketing.generate`）、
   `request_id`；迁移 `0074`。
4. 费用按 `pricing.TEXT_PRICE`（输入 2 元、输出 8 元 / 百万 Token）估算，以账单为准，改价改这一处。
5. 运营端 `/api/internal/ai/usage` 带上商户和动作，支持 `merchant_id` 筛选，并返回这段时间有花费的商户列表；
   运营端 `hub-usage` 原样透传。`rules.ACCOUNT_KINDS` / `TOKEN_TIER` 加 `merchant`（系数 1.0，仅内部核算）。

## 理由

`ai_call` 之前只记多模态（看图、生图、语音）的账，`complete()` 把响应里的 `usage` 直接丢掉了。
商户端真正花钱的是文本模型（AI 店长、营销文案），所以运营端看到的 Token 账漏了最大的一块；
而且表里没有商户归属，没法回答「一个商户一个月烧多少钱」——积分定价缺这个数就定不准。

不改 `complete()` 的签名：24 处调用都写 `complete(http, messages, tools)`，加必填参数要动 24 个文件，
且大部分（居民侧、评测脚本）不需要记账。用上下文变量：套了 `meter(...)` 就记，没套就只发请求，改动面最小。

## 后果

- 商户端能看到「这次生成扣多少分」的依据；运营端能按商户看真实成本。
- 记账失败只写日志、不回滚业务（`meter.record` 里兜住），宁可少记一笔账，不能让商户的文案生不出来。
- 还没接的地方：居民侧、AI 店长的问答工具（下一步）、评测脚本（本来就不该记）。

## 替代方案

- 在 `AiCall` 上只加 `merchant_id`、把动作编码塞进 `caller`：`caller` 已经是「谁调的」语义，混在一起筛选要拆字符串，不采用。
- 用中间件在每个请求上自动开 meter：FastAPI 中间件拿不到商户（要等依赖解析完），而且会把居民侧也记成商户，不采用。

## 谁同意

A 在 #235 第 10 条回复里定：B 提独立 PR、A review，作为 P0 优先完成。
