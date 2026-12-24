# 居民网页微信支付

微信支付使用平台直连商户号，已从自营实物冲印扩展到居民端会员/积分等已接入的业务。居民在微信内打开使用 JSAPI，手机外部浏览器使用 H5（失败时给扫码），居民 App 使用 App 支付。

## 商户和域名

1. 在微信支付商户平台开通 JSAPI 和 H5 支付，并绑定用于居民网页授权的公众号 AppID。公众号需具备网页授权权限。参考 [JSAPI 接入指引](https://pay.wechatpay.cn/doc/v3/merchant/4012791870) 和 [H5 接入指引](https://pay.wechatpay.cn/doc/v3/merchant/4012791831)。
2. 使用已备案的正式 HTTPS 域名对外提供居民网页和支付回调。H5 域名须提交商户平台审核，备案主体要求见 [H5 支付域名配置](https://pay.wechatpay.cn/doc/v3/merchant/4013287193)。在公众号平台设置网页授权域名；在商户平台设置 JSAPI 支付授权目录，至少包含冲印页 `https://community.example.com/r/s/drawing/prints/` 和居民会员/积分页所在目录（如 `https://community.example.com/r/points/`，也可配置 `https://community.example.com/r/`），并设置 H5 支付域名。用实际域名替换示例域名。
3. 反向代理须保留 H5 跳转时的来源域名，并把真实客户端 IP 传给中台。按 [部署说明](deploy.md) 设置 `FORWARDED_ALLOW_IPS`，仅信任实际反向代理的地址。

## 服务器配置

按 [.env.example](../.env.example) 配置 `WECHAT_PAY_APPID`、公众号 `WECHAT_PAY_APP_SECRET`、`WECHAT_PAY_MCHID`、商户 API 证书序列号、商户私钥、微信支付公钥及其 ID、APIv3 密钥。Compose 将 `backend/data/wechat-pay/` 只读挂载到 `/run/secrets/wechat-pay/`。密钥和实际环境变量保存在服务器，使用受限文件权限。

`WECHAT_PAY_NOTIFY_URL` 指向 `https://实际域名/api/payments/notify/wechat`。应用数据库迁移后：只开冲印微信支付，在 `DEV_MODE=0` 的正式环境设置 `WECHAT_PAY_PRINT_ENABLED=1`；让居民会员/积分等其他已接入业务也走微信支付，设置 `PAYMENT_CHANNEL=wechat`（全局渠道）。两种配置可以并存；只设冲印开关时，会员/积分仍按原支付渠道走，不能真实购买。会员/积分页使用 `https://实际域名/r/points` 作为微信付款返回页。

配置完成后先运行自检，不需要真实下单：

```bash
docker compose exec -T app python -m app.payment_readiness
```

输出只列出变量名和缺失/格式结果，不打印 AppSecret、APIv3 密钥或私钥内容。全部为 `PASS` 后才进入真实小额支付验收；任一 `FAIL` 时命令以非零状态退出。

## 真机验收

1. 用测试居民账号在微信内和手机外部浏览器分别创建一笔 6 寸单张冲印订单，每笔 ¥3。分别调起对应收银台，核对商户名和金额后付款。微信内走 JSAPI，手机外部浏览器走 H5（或扫码）。
2. 在居民端「我的 → 积分与会员 → 会员与充值」选择月卡/年卡或充值，调起微信支付付款。核对会员到期日、月度额度或积分到账、支付流水；用居民 App 验证 App 支付入口。确认 H5/JSAPI 从微信返回后能恢复原支付单，而不是回到冲印页。
3. 支付后回到对应冲印单或会员页，核实状态；核对商户后台的交易号、金额和中台的支付流水。若返回时仍显示待支付，可点「查询支付结果」。
4. 另建一笔单验证取消收银台后仍待支付，超时后关闭。切换入口需要创建另一笔订单或回到原入口继续。对付款待核对的订单，运营人员到微信商户平台核对流水。
