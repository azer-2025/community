# 【A2-48】线上支付接真渠道：微信支付（商户端「钱袋子」现在全是演示）

> 提给：A　｜　提出：B（2026-11-30）　｜　关联：D-117、D-235、A2-45～A2-48、`docs/rules/shop.md`「线上支付」「对账」「结算」

## 一、为什么要做

商户端「钱袋子」按真钱设计：线上付的门店下单即建支付单、平台抽佣（默认 3%，上限 20%）、按天/周/月结算、按天出对账单、差 1 分标红。

但底层只有模拟支付：

```python
# backend/app/config.py:96
PAYMENT_CHANNEL = os.getenv("PAYMENT_CHANNEL", "mock")

# backend/app/services/payments.py:85
if impl is None or (name == "mock" and not DEV_MODE):
    raise HTTPException(503, f"「{CHANNELS[name]}」还没开通")
```

后果：`DEV_MODE=0` 的环境里**线上付的门店一张单都建不出来**（`create()` 第一句就 `channel_of()` 抛 503）。商户端这一整块（钱袋子、对账、结算、佣金）目前只能演示，不能对外承诺。

## 二、B 这边已经做好的（A 不用管）

支付底座的分层是干净的，业务侧一行不用改：

| 已有 | 位置 | 说明 |
|---|---|---|
| 支付单 | `models/payments.py` `PayOrder` | 业务单挂钩 `biz`+`biz_id`，金额服务端算 |
| 流水 | `PayTxn` | 按 `channel_txn_id` 去重 |
| 退款单 | `PayRefund` | 支持部分退款 |
| 渠道抽象 | `payments.py` L43-78 | 一个渠道一个类：`prepay` / `verify` / `refund` |
| 回调入口 | `POST /api/payments/notify/<渠道>` | 验签、幂等、金额校验、调业务 `on_paid` |
| 业务登记 | `@payments.on_paid("shop_order")` | 已登记：改订单 `pay_status=paid`、发居民站内信 |
| 超时关单 | `payments.expire()` | 30 分钟（`rules/payments.py` `PAY_WITHIN`） |
| 商户侧 | `services/shop_money.py` | 佣金、对账、结算单已实现，读 `PayOrder`/`PayTxn` |

**所以 A 只需要新增 `WechatChannel` 并注册进 `CHANNEL_IMPLS`**，接口形状照 `MockChannel` 抄。

## 三、需要 A 做的（按优先级）

### P0-1 `WechatChannel` 实现三个方法

```python
class WechatChannel:
    name = "wechat"

    def prepay(self, order: PayOrder) -> dict:
        """返回前端调起参数。JSAPI：{appId, timeStamp, nonceStr, package, signType, paySign}；
        H5：{h5_url}。二选一见第四节。"""

    def verify(self, body: bytes, headers: dict[str, str]) -> Notice:
        """API v3 回调：验 Wechatpay-Signature（用平台证书/公钥）、解密 resource（AES-256-GCM），
        取出 out_trade_no、transaction_id、amount.total，返回 Notice。验不过抛 BadNotice。"""

    def refund(self, order: PayOrder, refund: PayRefund) -> str:
        """调退款接口，返回微信退款单号。注意：微信退款是异步的，见 P0-3。"""
```

要点：

- API v3 必须验签 + 解密，**不能只信 body 里的金额**；金额还要和 `PayOrder.amount_fen` 再比一次（`notify()` 已经做了，`verify` 给对就行）。
- `Notice.txn_id` 用微信的 `transaction_id`，它才是幂等键。
- 需要「平台证书/微信支付公钥」的自动更新（v3 有 `GET /v3/certificates`），别把证书硬编码在代码里。

### P0-2 下单必须带 openid 或改 H5 —— **这是当前最大的阻塞**

微信支付 JSAPI 必须传付款人的 `openid`。而现在：

- `Resident` 表**没有 openid 字段**（`models/houses.py` 只有 `phone`）；
- `routers/resident.py` 的注释写着「公众号授权（A3-03）做好之前……授权接好后在这里补上 openid」。

两条路，建议选 B：

| 方案 | 前提 | 代价 |
|---|---|---|
| A. JSAPI（微信内） | 必须先做 A3-03 公众号授权拿 openid | 得先等授权链路；下完单跳转体验最好 |
| **B. H5 支付（推荐先做）** | 不需要 openid，需要 `spbill_create_ip`、`wap_url`、`wap_name` | 微信内打开 H5 支付会被限制，需要引导「在浏览器打开」，体验差一档 |

建议：**先接 H5 支付让链路通、真钱跑起来，A3-03 完成后补 JSAPI**。渠道类里按 `prepay` 返回不同结构，前端按返回的 key 判断调哪种。

### P0-3 超时关单必须调渠道关单接口 —— **资损风险**

现在 `payments.expire()` 只改本地状态，没通知渠道。真实环境会这样：

```
用户 10:00 下单，10:31 本地超时关闭、业务单取消
用户 10:32 在微信里点了「继续支付」，钱付成功了
→ 微信回调过来，本地单已 closed，notify() 会把 closed 改回 paid 并触发 on_paid
→ 但业务侧（商户端）已经按「取消」处理过，可能出现「收了钱、没这笔单」
```

必须做：

1. `expire()` 关单时调微信 `closeorder`；
2. `notify()` 收到「已关闭单」的支付成功回调时，**不能静默接受**：要么自动退款，要么进「异常单」人工处理队列，并告警。`
   `payments.notify()` 现在 L201-208 把 closed 直接改成 paid，A 需要在这里加分支。

### P0-4 退款是异步的

`refund()` 现在是同步返回 `channel_refund_id` 就完事。微信退款是**异步结果**（成功/失败都有回调，或轮询查询）。需要：

- 退款回调 `POST /api/payments/refund-notify/wechat`，或定时查询 `refund/query`；
- 退款失败要能回滚 `PayRefund` 状态并告警（现在 `refunded_fen` 一加就回不去了）。

### P1-1 对账单给 B 用

`shop_recon`（商户端对账）要一列「支付渠道到账流水合计」，现在只能拿 `PayTxn` 汇总，缺少渠道侧的独立数据源，等于自己和自己对账。

需要 A 提供其一：

- 每天下载微信对账单（`GET /v3/bill/tradebill`）并落一张 `pay_channel_bill(day, channel, trade_no, amount_fen, ...)`；
- 或提供 `payments.recon_sum(db, day)` 内部接口，用交易查询接口按天汇总。

落表更好：对账要能看见「渠道有、我们没有」和「我们有、渠道没有」两个方向。

### P1-2 配置与部署

新增 `.env`：`WECHAT_PAY_MCHID`、`WECHAT_PAY_APIV3_KEY`、`WECHAT_PAY_CERT_SERIAL`、`WECHAT_PAY_PRIVATE_KEY`（路径或内容）、网页公众号 `WECHAT_PAY_APPID`、移动应用 `WECHAT_PAY_APP_APPID`、`WECHAT_PAY_NOTIFY_URL`。按 `docs/environments.md` 补进密钥表和 `.env.example`（只写变量名）。

## 四、三个外部前置条件（不全则做不了，需要用户/运营方去办）

这三条不是写代码能绕过的，**建议先确认能不能拿到，再排开发**：

| # | 前置条件 | 为什么必须 | 现状 |
|---|---|---|---|
| 1 | **公网域名 + HTTPS + ICP 备案** | 微信支付回调必须是 https 公网地址，不能是 IP、不能自签证书 | D-011 决定「测试服务器不买域名」，所以**现在没有** |
| 2 | **微信支付商户号，且模式能「代收」** | 平台替几十家小店收钱，普通商户号不允许给第三方代收。要么开「电商收付通」（二级商户进件），要么走「服务商 + 特约商户」模式 | 未申请 |
| 3 | **公众号授权拿 openid**（仅 JSAPI 需要） | 见 P0-2 | A3-03 未做 |

**第 2 条要特别提醒**：如果只申请普通商户号，技术上能收钱，但资金进了平台账户再转给商户，属于「二清」，有合规风险。正确做法是电商收付通（每个商户是二级商户，钱直接结算到商户自己的账户）。这会改变 B 侧的结算模型（见下）。

## 五、对 B 侧的影响（A 需要知道，好在 PR 里一起确认）

如果走**电商收付通**，`shop_settlement` 的「平台打款给商户」就变成「微信自动结算给二级商户」，B 侧要改：

- 结算单从「运营端打款」变成「微信结算单对账」；
- 佣金从「平台留存」变成「收付通分账」；
- `docs/rules/shop.md`「手续费与结算设置」「对账」要重写。

如果走**普通商户号 + 线下打款**，B 侧不变，但平台承担二清风险，需要法务确认。**这个选择必须在动手前定，建议 A 和用户先拍板，我按结论改 B 侧。**

## 六、验收标准

- [ ] `PAYMENT_CHANNEL=wechat`、`DEV_MODE=0` 时，商户端线上付门店能下单并拿到付款参数
- [ ] 真付 1 分钱，`PayOrder.status=paid`、`PayTxn` 有 `transaction_id`、商户端订单 `pay_status=paid`
- [ ] 同一回调重放 3 次，`PayTxn` 只有 1 条、`on_paid` 只执行 1 次
- [ ] 改金额的回调被拒（`BadNotice`，HTTP 400，不记账）
- [ ] 验签失败的回调被拒，且**不**触发业务处理
- [ ] 超时关单后调渠道关单，微信侧该单不可再支付；若仍收到支付成功回调，走自动退款或异常队列（不静默接受）
- [ ] 全额退款 + 部分退款各一笔，`refunded_fen`、`PayRefund.channel_refund_id` 正确；退款失败能回滚并告警
- [ ] 对账接口能给出某天某渠道的到账合计，且与 `PayTxn` 合计可比
- [ ] CI 里有 MockTransport 的假微信回调测试（不连真网、不需要真证书）
- [ ] `docs/rules/payments.md`、`docs/environments.md`、`.env.example` 同 PR 更新

## 七、建议拆成三个 PR

1. **PR-1（1～2 天）**：`WechatChannel` + H5 支付 + 回调验签解密 + MockTransport 测试。不碰业务。
2. **PR-2（1 天）**：关单调渠道、已关闭单收到支付成功的处理、退款回调/查询。
3. **PR-3（1～2 天）**：对账单落表 + `recon_sum`，B 接进来改对账页。

前两个 PR 做完，商户端线上支付就可以真用；PR-3 做完对账才是真的。
