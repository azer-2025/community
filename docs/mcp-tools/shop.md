# hys-shop AI 店长（W4，AI 店长 · B）

商户端首页「AI 店长」对话里的店长智能体（`agents/shop-manager/`，B4-49）用它查经营数据（B4-50，D-216）、查评价和商品，写评价回复、营销文案、店内通知的草稿（D-217）。写类工具只写草稿：商户在商户端点确认才发给居民、发给店员，智能体没有能直接发出去的工具。

身份：商户端调对话接口时带商户令牌，网关从商户令牌解析出商户账号，放进上下文的 `merchant_user_id`（D-216）。工具只按上下文里的商户账号查：店长看全部门店，店员只看自己门店；店员只能用 `sales_summary`、`today_orders`、`my_stores`、`product_info`、`list_reviews`、`list_coupons`、`booking_today`（自己门店的），其余的返回 `forbidden`（B4-51）。社区运营在运营端「服务分发」里给商户端停发的服务，对应的工具也返回 `forbidden`，原因是「这个功能社区还没开通」；运营端连不上返回 `unavailable`，不当成全开（D-139，`docs/rules/merchant.md`「服务开关」）：`sales_summary` 看经营报告 `biz_report`，`today_orders` 看接单管理 `orders`，`booking_today` 看预约排号 `booking`，`product_ranking` 看接单分析 `analysis`，`staffing_advice` 看排班 `staffing`，`restock_advice` 看补货建议 `restock`，`list_reviews`、`draft_review_reply` 看评价回复 `reviews`，`draft_marketing`、`revise_marketing` 看 AI 营销 `marketing`，`list_coupons` 看优惠券 `coupons`。没有商户账号（居民对话、没带商户令牌）一律返回 `no_merchant`。参数里的 `merchant_user_id`、`merchant_id` 网关一律丢掉。

| 工具 | 参数 | 返回 | 风险 |
|---|---|---|---|
| my_stores | — | 今天的日期（北京时间）、商户名、经营类别、账号角色、能看的门店（编号、名称、营业时间、是否营业） | 读 |
| sales_summary | `kind?`、`day?`、`store_id?` | 一份经营报告：营业额、单数、客单价、周边好店和收银各多少、环比同比、爆品前 5、按天趋势、各门店的数、建议 | 读 |
| today_orders | `store_id?` | 今天的单数、营业额、接单用时、高峰时段、卖得最好的，进行中的订单 | 读 |
| product_ranking | `store_id?` | 最近 7 天的爆品（销量、和上周比）和滞销商品 | 读 |
| restock_advice | `store_id?` | 每家门店有库存数据的商品：估计还剩多少、够卖几天、建议补多少；没有库存数据的门店 `has_stock=false` | 读 |
| staffing_advice | `store_id?` | 每家门店工作日、周末每个时段建议几个人 | 读 |
| list_reviews | `stars_max?`、`unreplied?`、`store_id?` | 最近 30 天居民的评价（线上下单、到店买单两处）：来源、编号、门店、几星、写的话、买了什么、什么时候、回复了没有、回复和草稿；平均分 | 读 |
| product_info | `keyword?`、`store_id?` | 商品：编号、门店、名称、分类、价格、在不在售、最近的库存、最近 7 天卖了多少 | 读 |
| list_coupons | — | 本店发的满减券：满多少减多少、哪家门店能用、起止日期、发了几张、领了几张、用了几张、状态（D-225） | 读 |
| booking_today | `store_id?` | 今天每家门店的排号和预约：设置（开没开）、排队的号和状态、今天约的时段和谁到了（D-225） | 读 |
| draft_review_reply | `review_id`、`source?`、`text`、`idempotency_key` | 存成这条评价的回复草稿（再写一次覆盖），返回评价和草稿，商户点「确认回复」才发出去 | 写 |
| draft_marketing | `channel`、`promo`、`products[]?`、`store_id?`、`idempotency_key` | 按营销文案智能体写一稿，存成营销内容的草稿：编号、渠道、正文、违禁词、给商户的提示 | 写 |
| revise_marketing | `content_id`、`text`、`idempotency_key` | 改一条营销草稿的正文（只有草稿能改），重新查违禁词 | 写 |
| draft_staff_notice | `text`、`store_id?`、`notice_id?`、`idempotency_key` | 写一条给店员的店内通知草稿（带 `notice_id` 是改那一条），返回草稿和会发给谁，商户点「发送」才发 | 写 |

- `kind`：`day` 日报（默认）/ `week` 周报 / `month` 月报；`day`：`2026-11-10` 这样的日期，看这一天所在的那一天、那一周、那个月，不填看昨天、上周、上个月。
- `store_id`：门店编号（`my_stores` 里有），不填是这个账号能看的全部门店；不在范围里的返回 `not_found`。
- 金额一律是分（`*_fen`），智能体说给商户听时换成元。
- `stars_max`：只看几星及以下（如 `3` 是差评）；`unreplied`：`true` 只看还没回复的。
- `source`：评价从哪来（D-224）：`shop` 周边好店线上下单（默认）/ `nearby` 附近店铺页到店买单。两处的评价编号各自从 1 起，`list_reviews` 每条都有 `source`，拟回复时照着填。
- `keyword`：商品名里有这几个字的；不填列全部（最多 50 样）。
- `channel`：`moments` 朋友圈 / `xhs` 小红书 / `douyin` 抖音脚本；`promo`：这次推什么（新品、活动、到货、价格、时间），照商户说的写，不编；`products`：商品名（`product_info` 里有的），不在本店的返回 `not_found`。
- 写类工具每次写新内容换一个新的 `idempotency_key`；同一个键网关直接返回第一次的结果。
- 写类工具的返回里有 `kind`（`review_reply` / `nearby_review_reply` / `marketing` / `notice`）和 `id`，对话接口据此把草稿画成确认卡片。
