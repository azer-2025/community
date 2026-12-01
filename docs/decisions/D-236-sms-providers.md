# D-236 短信和语音外呼改成真发：通道、模板、白名单、失败不回滚业务

- 日期：2026-11-30
- 决定：
  - **补上真发通道**（A3-28、A3-29）：新增 `backend/app/services/notify_providers.py`，用阿里云短信 dysmsapi 的 POP RPC 接口直接发 `SendSms`（短信）和 `SingleCallByTts`（语音外呼），不引阿里云 SDK（多一个依赖、且它的签名实现也不透明，自己写 60 行能测）。
  - **`services/notify.send` 的签名和语义不变**：33 个业务模块 65 处调用一行不改。原来 `result="sent" if app else "logged"` 改成按渠道分派：`app` 写库即发出；`sms`、`voice` 真发；`wechat` 仍记没发出（等 A3-03）。
  - **没配通道不假装发出**：结果 `logged`，`reason` 写明缺哪一项（`SMS_PROVIDER`/AccessKey/签名/模板/`VOICE_TTS_CODE`/openid），不再是笼统的「服务商还没接」。运营方照 `docs/notify-providers.md` 补齐配置就开始真发。
  - **模板按功能配**：阿里云要求模板报备，不能发自由文本。`SMS_TEMPLATES=shop=SMS_100,medication=SMS_200`，没单独配的用 `SMS_DEFAULT_TEMPLATE`，都没有就记没发出（原因「没有这个功能对应的短信模板」）。变量名由 `SMS_TEMPLATE_PARAM` 配，默认 `content`。
  - **发送失败不拦业务**：工单已经派了、药提醒已经到点了，短信发不出去不能让整件事失败，否则居民看到的是「操作失败」而实际上业务已经发生。所以服务商报错（钥匙错、签名未过审、号码非法、欠费、流控）一律记 `failed` + 原因 + 错误码，不抛异常；只有站内信的参数错误仍然抛（那是代码写错了）。
  - **不重试**：短信按条计费，重试可能给居民发两条。只有「肯定没发出去」的 `ConnectError`/`ConnectTimeout` 才重试一次。
  - **测试环境白名单**（A3-25）：`SMS_TEST_WHITELIST` 填了号码就只有这些真发，其余仍只记录。
  - **记回执**：`notify_message` 加 `provider`、`provider_msg_id`（短信 `BizId`、外呼 `CallId`）、`template` 三列，出问题能拿回执去服务商后台查（迁移 0058）。
- 理由：
  - 用户要求（2026-11-30）：把「所有短信只记录没发出」这件事解决。这是商户端日报、银发守护呼救、用药提醒三条链路的外部触达，缺了它这些功能只是端内功能。
  - 不引 SDK：POP 签名是 20 行 HMAC-SHA1，自己写能用 `httpx.MockTransport` 测全部分支（成功、业务错误码、连不上），CI 不需要任何真密钥。
  - 失败不回滚：通知是业务的**副作用**，不是业务的前提。和仓库「出错就让错误暴露」不冲突——失败被写进 `reason` 和运营端计量，没有假装成功。
  - 模板必须按 biz 分开：一条「${content}」的通用模板在呼救场景会被审核驳回（紧急类要求明确业务词），分开报备才能过审。
  - 没选：接第三方聚合短信平台（多一层中间商、回执更难查）；把短信内容做成可自由编辑（违反模板报备制）。
- 谁同意：用户（2026-11-30）、B；`docs/notify-providers.md`、`docs/rules/notify.md`、`docs/environments.md` 同 PR 一起改
- 关联：D-119、D-121、D-108、`docs/rules/notify.md`、`backend/app/services/notify.py`、`notify_providers.py`、`backend/app/rules/notify.py`、`backend/app/models/notify.py`、`backend/migrations/versions/20261130_0058_notify_provider.py`、`backend/tests/test_notify_sms.py`
