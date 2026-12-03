# 积分规则（D-248）

规格全文见 `docs/issues/B-credits-spec-for-A.md`（v3）。这里只列代码要用的部分，改这里必须同时改 `backend/app/rules/credit.py`。

## 预扣状态

| 状态 | 含义 |
|---|---|
| `pending` | 动作开始，积分已冻结，未扣 |
| `confirmed` | 动作成功，冻结的积分正式扣掉 |
| `released` | 动作失败或超时（${HOLD_TIMEOUT_MINUTES} 分钟），冻结解除 |

## 批次来源

| 值 | 含义 | 有效期 |
|---|---|---|
| `grant_month` | 月度赠送 | 当月末 23:59:59 |
| `grant_promo` | 运营赠送 | 12 个月 |
| `adjust` | 投诉/故障补偿 | 随原单 |

## 流水种类

`grant_month`、`grant_promo`、`consume`、`refund`、`expire`、`adjust`。

## 收费动作与单价（1 积分 = 0.01 元，仅内部核算）

| 动作 | 积分 | 说明 |
|---|---|---|
| `ai_chat` | 5 | AI 店长 1 句 |
| `ai_marketing` | 8 | 营销文案 3 稿 |
| `ai_marketing_single` | 3 | 营销文案 1 稿，不叠加对话费 |
| `ai_marketing_revise` | 2 | 营销改稿 |
| `ai_review_reply` | 2 | 评价回复草稿 |
| `ai_notice` | 2 | 店内通知草稿 |
| `ai_image` | 30 | AI 配图 1 张，自动重试不追加 |
| `ai_vision` | 2 | 拍商品识图 |
| `ai_asr` | 2 | 语音 1 分钟 |

## 其它

- 预扣超时：10 分钟没确认自动释放，迟到回调忽略（不重复扣）。
- 月赠：500 分，同一商户同一月份只发一次，店员共用。

## 月赠发放

- 每月 1 号 00:10（北京时间）自动发 ${MONTH_GRANT} 分，同一商户同一月份只发一次（`period` 唯一约束兜底，任务重跑也不会重复发）。
- 月赠当月有效：到期时间是当月最后一秒，过期由 `expire` 清掉，不累加到下月。
- 只发给审核通过的商户（`merchant.status = approved`）。

## 过期清理

- 每天 00:20（北京时间）跑一次：到期批次的 `remaining` 清零，写一条 `expire` 流水。
- 只清到期那一批，别的批次不动；余额是按未过期批次算的，清完账面立刻一致。
