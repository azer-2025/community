# 手机号验证码规则

> 来源 D-114。代码里对应 `backend/app/rules/phone_code.py`，谁改规则谁在同一个 PR 里两边一起改；`backend/tests/test_rules_phone_code.py` 比对两边。

## 用途

| 用途 | 代码 |
|---|---|
| 企业端登录 | enterprise_login |
| 退出儿童模式 | kids_exit |
| 儿童模式家长设置 | kids_settings |
| 商户端登录 | merchant_login |
| 商户申请入驻 | merchant_apply |
| 居民绑定房屋 | resident_bind |
| 居民登录 | resident_login |
| 家庭证件箱重置 | vault_box_reset |

- 验证码按「手机号 + 用途」分开发、分开校验：企业端登录收到的验证码不能拿去绑定房屋。
- 居民绑定（A3，D-128）、商户端登录（D-201）用同一套，加用途即可。

## 发送与校验

| 项目 | 规定 |
|---|---|
| 验证码位数 | 6 位 |
| 有效期 | 5 分钟 |
| 重新获取间隔 | 60 秒 |
| 每天最多获取 | 10 次 |
| 最多输错 | 5 次 |

- 每天按北京时间算，同一手机号、同一用途累计。
- 重新获取后，之前发的验证码作废，只认最新的一条。
- 输错到次数，这条验证码作废，要重新获取。
- 用过一次就作废。
- 库里只存验证码的摘要，不存明文。

## 怎么发出去

- 开发模式（`DEV_MODE=1`，本机和测试服务器）不发验证码短信，接口把验证码直接返回给页面。
- 已绑定居民的模拟登录只开放给 `RESIDENT_LOGIN_DEMO_PHONES` 配置的虚构号码。
- 正式短信开放 `resident_bind`、`resident_login` 和 `vault_box_reset`。须配置阿里云短信通道和独立报备模板 `RESIDENT_CODE_SMS_TEMPLATE`，模板变量名为 `code`。验证码正文不写通知或日志，接口不返回验证码。
- 证件箱重置验证码绑定当前户主账号、证件箱和口令配置。开发模式下只向 `RESIDENT_LOGIN_DEMO_PHONES` 里的虚构手机号返回模拟验证码。
- 未配置通道返回 503。发送失败或超时返回 502，本次计入限频且验证码作废。
