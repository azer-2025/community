# 短信、语音外呼的真发通道（D-236）

> 代码已就绪，缺的是服务商资质和报备。这份文件是给运营方（A）看的采购与报备清单：**照着办完，代码不用改就能真发**。
> 规则见 `docs/rules/notify.md`，代码在 `backend/app/services/notify.py`、`notify_providers.py`。

## 1. 现在是什么状态

| 渠道 | 状态 | 说明 |
|---|---|---|
| 站内信 `app` | ✅ 一直在用 | 写库即发出，居民端「消息」能看到 |
| 短信 `sms` | ⚠️ 只记录 | 代码已实现阿里云 dysmsapi 的 `SendSms`（含 POP 签名、错误码回填），缺 AccessKey、签名、模板 |
| 语音外呼 `voice` | ⚠️ 只记录 | 同一套 AccessKey，`SingleCallByTts`，缺 TTS 模板和主叫号码 |
| 公众号模板消息 `wechat` | ❌ 发不出去 | **前置条件不满足**：`Resident` 表还没有 openid，居民公众号授权（A3-03）没做 |

「只记录」的行不会丢：`notify_message` 里 `result=logged`，`reason` 写明缺哪一项（如「短信通道没配（缺 SMS_PROVIDER / …）」）。补齐配置后同样的调用会自动开始真发。

## 2. 哪些业务真的会发短信

按代码里的渠道配置（`backend/app/rules/*.py`）统计，只有这五处会走短信或外呼：

| 业务 | `biz` | 渠道 | 场景 | 紧急度 |
|---|---|---|---|---|
| 银发守护 · 呼救 | `eldercare` | `app`+`sms`+`voice` | 老人按了呼救键，第一联系人 30 秒内没确认 | 🔴 最高，命相关 |
| 银发守护 · 报平安 | `eldercare` | `app`+`voice` | 每天没报平安，打电话提醒 | 🟠 高 |
| 用药提醒 | `medication` | `sms` / `voice` | 家属没绑定公众号时、电话提醒吃药 | 🟠 高 |
| 慢病随访、健康预约 | `chronic`、`health` | `sms` | 家属未绑定时通知 | 🟡 中 |
| 商户端 | `shop` | `sms` | 每天 8 点经营日报、店长发给店员的通知 | 🟡 中 |

> 注意：目前 `chronic`、`health`、`medication` 的家属通知主渠道是 `wechat`，在 openid 打通前**实际只有站内信**。所以短信是这批功能的唯一外部触达，优先级不低。

**外呼只有两处**：呼救、报平安。这两个是「必须叫醒人」的场景，建议优先做。

## 3. 要你提供的外部条件

按顺序，前 4 步是同一件事的四个环节：

### ① 阿里云短信服务开通（约 1 个工作日）

- 用 A 的阿里云账号（和百炼同一个），控制台 → 短信服务 → 开通。
- 需要**已完成企业实名认证**。个人实名只能发验证码，不能发通知类短信。
- 充值：按量付费，通知短信约 0.045 元/条。试点期充 200 元足够（按 5 家商户 + 10 位老人估算，一个月不到 50 元）。

### ② 短信签名报备（1～2 个工作日）

- 签名＝短信开头的【】里的名字，如【汉阳澍数字社区】。
- 需要提供：**营业执照**、签名用途说明（社区服务通知）。
- 一个账号最多几个签名，够用，报一个通用的就行。
- 审核通过后把签名原文告诉我，配到 `SMS_SIGN_NAME`。

### ③ 短信模板报备（1～2 个工作日，逐条审）

模板不能用自由文本，必须先报备、审核通过，再按编号发。**每条模板只能是「固定文字 + 少量变量」**。

建议报这 6 条（模板正文里的 `${content}` 就是变量，变量名由 `SMS_TEMPLATE_PARAM` 配，默认 `content`）：

| # | 用途 | 建议模板正文 | 对应 `biz` |
|---|---|---|---|
| 1 | 商户经营提醒 | `${content}` 或「您经营的店铺有一条新提醒：${content}」 | `shop` |
| 2 | 呼救告警 | 「紧急：${content} 请立即查看或回拨。」 | `eldercare` |
| 3 | 报平安提醒 | 「${content} 如已安好请忽略。」 | `eldercare` |
| 4 | 用药提醒 | 「用药提醒：${content}」 | `medication` |
| 5 | 健康与随访 | 「${content}」 | `health`、`chronic` |
| 6 | 缴费与生活服务 | 「${content}」 | `bills`、`life` |
| 兜底 | 其他通知 | 「${content}」 | 配到 `SMS_DEFAULT_TEMPLATE` |

说明：

- 模板 1～6 的正文我按「单变量」设计，是为了让 33 个功能共用少数几条模板。阿里云审核有时会要求模板里带明确业务词，**如果被驳回，按审核意见改正文即可，代码不用动**——只是把 `content` 之外的固定文字写死在模板里。
- 变量值就是 `title：body`（截断到 350 字），例如「门店日报：昨天 38 单，营业额 437 元，比前一天多 12%」。
- 报备时把「变量示例值」填成真实业务话术（审核会看），别填「test」。

### ④ RAM 子账号 + AccessKey（10 分钟）

**不要用主账号 AccessKey**。新建一个 RAM 用户，只要两条权限：

```json
{
  "Version": "1",
  "Statement": [
    {"Effect": "Allow", "Action": ["dysmsapi:SendSms", "dysmsapi:SingleCallByTts"], "Resource": "*"}
  ]
}
```

拿到 `AccessKeyId` / `AccessKeySecret` 后，**当面或私聊**给我（不要贴 Issue、PR、聊天群，见 `docs/environments.md`「密钥管理」）。我配到服务器 `.env` 的本机用户环境变量。

### ⑤ 语音外呼（可选，但呼救建议做）

- 控制台 → 语音服务 → 开通「语音通知」。
- 报备 TTS 模板（语音播报的文字），建议 2 条：
  - 呼救：`${content}` → 如「您家老人按了呼救键，请马上联系」
  - 报平安：`${content}` → 如「今天还没有报平安，请回拨或让家属联系」
- 绑定主叫号码（控制台购买或绑定号码），把号码填进 `VOICE_CALLED_SHOW`。
- 外呼约 0.12 元/分钟，模板念完就挂，单次约 0.02～0.05 元。

### ⑥ 公众号模板消息（阻塞在 A3-03，先不做）

要发模板消息必须有居民的 `openid`，而现在：

- `Resident` 表只有 `phone`，**没有 openid 字段**；
- 公众号授权（A3-03）还没做（`routers/resident.py` 的注释写着「授权接好后在这里补上 openid」）。

所以这一步排在 A3-03 之后：需要认证服务号、`AppID`/`AppSecret`、模板消息模板 ID，以及**居民侧的一次授权动作**。代码侧我先留了渠道和 reason，等 openid 有了再补发送实现（约半天）。

## 4. 配好之后怎么验收

1. 在服务器 `.env` 里填（`SMS_TEST_WHITELIST` 先填你自己的手机号）：

   ```bash
   SMS_PROVIDER=aliyun
   ALIYUN_ACCESS_KEY_ID=...
   ALIYUN_ACCESS_KEY_SECRET=...
   SMS_SIGN_NAME=汉阳澍数字社区
   SMS_TEMPLATES=shop=SMS_xxxxxx,eldercare=SMS_xxxxxx,medication=SMS_xxxxxx
   SMS_DEFAULT_TEMPLATE=SMS_xxxxxx
   VOICE_TTS_CODE=TTS_xxxxxx
   VOICE_CALLED_SHOW=027xxxxxxxx
   SMS_TEST_WHITELIST=13800000000
   ```

2. 重启中台，跑一次真实调用（任一业务触发一次通知），然后查库：

   ```sql
   select id, channel, biz, result, reason, provider, provider_msg_id, template, cost_fen
   from notify_message order by id desc limit 5;
   ```

   期望：`result=sent`、`provider=aliyun`、`provider_msg_id` 有值、`cost_fen` 分别是 5（短信）/15（外呼）。

3. 非白名单号码再触发一次，期望 `result=logged`、`reason=测试环境只发白名单号码（SMS_TEST_WHITELIST）`。

4. 全量放开：清空 `SMS_TEST_WHITELIST`。

## 5. 常见错误码对照

真发之后 `reason` 里会原样保留服务商的 `Code`，照这张表处理：

| Code | 含义 | 处理 |
|---|---|---|
| `isv.SMS_SIGNATURE_ILLEGAL` | 签名没报备或填错 | 核对 `SMS_SIGN_NAME` 与审核通过的签名**完全一致**（含【】外的文字） |
| `isv.SMS_TEMPLATE_ILLEGAL` | 模板编号不存在或未通过 | 核对模板编号，确认审核状态是「通过」 |
| `isv.MOBILE_NUMBER_ILLEGAL` | 号码格式不对 | 查 `Resident.phone` 是否有脏数据（空格、+86、位数不对） |
| `isv.BUSINESS_LIMIT_CONTROL` | 触发流控 | 同一号码同一模板 1 分钟 1 条、1 小时 5 条、1 天 10 条。批量场景要排队 |
| `isv.AMOUNT_NOT_ENOUGH` | 余额不足 | 充值 |
| `isv.PARAM_LENGTH_LIMIT` | 变量太长 | 已按 350 字截断，仍报说明模板变量长度限制更小，改 `rules/notify.py` 的 `SMS_MAX_CHARS` |
| `SignatureDoesNotMatch` | AccessKey 或签名算法不对 | 核对 Secret；确认用的是 RAM 子账号而不是主账号 |

## 6. 成本

| 项 | 单价 | 试点期月用量估算 | 月成本 |
|---|---|---|---|
| 短信 | ≈0.045 元/条 | 商户日报 5 家×30 天 = 150 条；呼救/用药约 60 条 | ≈10 元 |
| 外呼 | ≈0.12 元/分钟 | 报平安 10 人×30 天，每次 15 秒 | ≈6 元 |
| **合计** | | | **≈16 元/月** |

成本极低，不是瓶颈；瓶颈是**报备周期**（签名 1～2 天、模板 1～2 天，被驳回要重报）。建议今天就提交签名和模板。
