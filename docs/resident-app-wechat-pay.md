# 居民 App 微信支付

首笔接平台自营的实物冲印订单，居民在 Android 或 iOS App 里确认付款。服务端按冲印尺寸和数量算金额。微信通知验签解密成功或服务端签名查单核对成功之后，订单才会显示已付款。超时先请求渠道关单，已关闭单收到迟到的成功通知时进入待核对状态。

## 正式环境配置

1. 在微信开放平台登记移动应用，核对 Android 包名及发布签名，同时登记 iOS Bundle ID 和 Universal Link。仓库工程当前使用 `cn.hys.community`，提交审核前须和正式登记一致。
2. 在平台自营商户号开通 APP 支付并绑定移动应用 AppID。准入材料和开通过程以 [微信支付接入准备](https://pay.wechatpay.cn/doc/v3/merchant/4015478291) 为准。
3. 给居民 API、支付回调和客户端直传存储配置手机可访问的 HTTPS 域名。iOS Universal Link 的域名须提供匹配签名团队与 Bundle ID 的 `apple-app-site-association`，路径和微信开放平台登记保持一致。
4. 正式服务使用 `DEV_MODE=0`，并配置居民的正式登录验证码通道。将商户证书私钥和微信支付公钥放到部署机的 `backend/data/wechat-pay/`，权限只授予部署服务，Compose 将它们只读挂载到 `/run/secrets/wechat-pay/`。
5. 按 `.env.example` 填商户号、移动应用 AppID（`WECHAT_PAY_APP_APPID`）、商户证书序列号、微信支付公钥 ID、文件路径、APIv3 密钥和 `https://<API 域名>/api/payments/notify/wechat`。网页公众号 AppID 使用独立的 `WECHAT_PAY_APPID`。设置 `RESIDENT_NATIVE_WEB_ENABLED=1` 允许 Capacitor App 的本地来源请求 API。开通后启用 `WECHAT_PAY_PRINT_ENABLED=1`。

应用包只包含可公开的微信 AppID 和 HTTPS 地址。商户私钥和 APIv3 密钥留在后端。普通网页会引导居民在 App 中付款。微信冲印的退款由有权限的人员在商户平台处理并人工核对，应用暂未接入异步退款回调或自动对账。

发布前在服务端运行 `python -m app.payment_readiness`，确认网页和移动应用两套 AppID、商户密钥、APIv3 密钥、回调地址及 Capacitor 跨域开关全部通过。命令不会输出任何密钥内容。

## 构建与验收

在 `web/resident` 安装依赖，设置 `VITE_NATIVE_API_ORIGIN` 为正式居民 API 的 HTTPS 来源（不带路径），然后运行 `npm run build:native`。产物随 App 打包。

- Android 使用 JDK 21 和 Android SDK 36，安装 Build Tools 35.0.0 和 36.0.0。将环境变量 `WECHAT_OPEN_APP_ID` 设为已绑定的移动应用 ID，运行 `npx cap sync android`，用 Android Studio 或 Gradle 生成与微信登记签名一致的测试包。正式签名配置保存在受控构建环境。
- iOS 在 macOS 安装 Xcode 和 CocoaPods，运行 `npx cap sync ios`，打开 `ios/App/App.xcworkspace`。设置 `WECHAT_OPEN_APP_ID`、`WECHAT_OPEN_LINK_HOST`、`WECHAT_OPEN_UNIVERSAL_LINK`，选择正式签名团队和匹配的描述文件。使用已配置 Associated Domains 的签名包做真机验证。

两端在安装了微信的手机上验证下单、取消付款、再次打开收银台、成功付款返回 App 与订单最终状态。小额实付使用运营方批准的正式测试订单，金额按后端商品规则计算。随后在微信账单、商户平台以及系统支付流水中核对商户、交易号与金额一致，再提交应用审核。

GitHub 的 `resident-native` 工作流验证两端能编译。它使用占位 API 地址，生成 Android 调试构建并编译未签名的 iOS 工程。
